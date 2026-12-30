"""Local release-evidence checkpoint. Never executes evidence or authorizes deployment."""
from __future__ import annotations
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from datetime import datetime, timezone

GATES=("baseline","regression","build","security","review","rollback")
STATES={"pass","fail","blocked"}
FILE="checkpoint.json"
MAX_BYTES=16*1024*1024
def valid_head(head):
    if not isinstance(head,str) or not re.fullmatch(r"[0-9a-f]{40}",head):
        raise ValueError("expected exact 40-character Git commit SHA")
def now(): return datetime.now(timezone.utc).isoformat()
def load(root):
    p=root/FILE
    if p.is_symlink(): raise ValueError("checkpoint symlink rejected")
    if p.stat().st_size>MAX_BYTES: raise ValueError("checkpoint too large")
    d=json.loads(p.read_bytes())
    if not isinstance(d,dict) or d.get("schema")!=1 or not isinstance(d.get("records"),dict):
        raise ValueError("invalid checkpoint schema")
    valid_head(d["head"])
    if set(d["records"])-set(GATES): raise ValueError("unexpected gate")
    return d
@contextmanager
def locked(root,create_dir=True):
    if root.is_symlink(): raise ValueError("checkpoint directory symlink rejected")
    if create_dir: root.mkdir(parents=True,exist_ok=True)
    if not root.is_dir() or root.is_symlink(): raise ValueError("checkpoint directory missing or symlinked")
    p=root/".checkpoint.lock"
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    try:
        os.write(fd,str(os.getpid()).encode())
        os.close(fd); fd=None
        yield
    finally:
        if fd is not None: os.close(fd)
        p.unlink()
def atomic_save(root,data):
    raw=(json.dumps(data,indent=2,sort_keys=True)+"\n").encode()
    if len(raw)>MAX_BYTES: raise ValueError("checkpoint too large")
    fd,tmp=tempfile.mkstemp(prefix=".checkpoint-",dir=root)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(raw); f.flush(); os.fsync(f.fileno())
        os.replace(tmp,root/FILE)
        if os.name=="posix":
            dirfd=os.open(root,os.O_RDONLY)
            try: os.fsync(dirfd)
            finally: os.close(dirfd)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
def evidence_hash(root,name):
    if not isinstance(name,str) or not name or "\\" in name:
        raise ValueError("use a relative POSIX path inside the checkpoint directory")
    rel=Path(name)
    if rel.is_absolute() or ".." in rel.parts or "."==name or rel.name==FILE or rel.name.startswith(".checkpoint"):
        raise ValueError("invalid evidence path")
    p=root
    for part in rel.parts:
        p=p/part
        if p.is_symlink(): raise ValueError("evidence symlink rejected")
    if not p.is_file(): raise ValueError("evidence must be a regular file")
    if not 0<p.stat().st_size<=MAX_BYTES: raise ValueError("empty or oversized evidence")
    with p.open("rb") as f:
        data=f.read(MAX_BYTES+1)
    if not 0<len(data)<=MAX_BYTES: raise ValueError("empty or oversized evidence")
    return hashlib.sha256(data).hexdigest()
def create(root,task,head):
    root=Path(root); valid_head(head)
    if not isinstance(task,str) or not task.strip(): raise ValueError("task required")
    with locked(root):
        if (root/FILE).exists() or (root/FILE).is_symlink(): raise FileExistsError(root/FILE)
        data={"schema":1,"task":task,"head":head,"created":now(),"records":{},"history":[]}
        atomic_save(root,data)
    return data
def record(root,gate,outcome,head,evidence,exit_code):
    root=Path(root); valid_head(head)
    if gate not in GATES or outcome not in STATES: raise ValueError("unknown gate or status")
    if type(exit_code) is not int or (outcome=="pass" and exit_code!=0):
        raise ValueError("pass requires exit code zero")
    with locked(root):
        data=load(root)
        if data["head"]!=head: raise ValueError("stale head")
        digest=evidence_hash(root,evidence)
        if gate in data["records"]:
            data["history"].append({"gate":gate,**data["records"][gate]})
        data["records"][gate]={"head":head,"outcome":outcome,"evidence":evidence,
                                "sha256":digest,"exit_code":exit_code,"recorded":now()}
        atomic_save(root,data)
    return data
def verify(root,head):
    root=Path(root); result={"decision":"HOLD","gates":{g:"missing" for g in GATES},"issues":[]}
    try:
        valid_head(head)
        with locked(root,create_dir=False):
            d=load(root)
            if d["head"]!=head: raise ValueError("checkpoint belongs to another commit")
            for gate in GATES:
                if gate not in d["records"]: continue
                r=d["records"][gate]
                try:
                    if r["head"]!=head or r["outcome"] not in STATES or type(r["exit_code"]) is not int:
                        raise ValueError("invalid or stale record")
                    if r["outcome"]=="pass" and r["exit_code"]!=0: raise ValueError("inconsistent exit code")
                    if evidence_hash(root,r["evidence"])!=r["sha256"]: raise ValueError("evidence digest mismatch")
                    result["gates"][gate]=r["outcome"]
                except (OSError,ValueError,KeyError,TypeError) as e:
                    result["gates"][gate]="invalid"; result["issues"].append(f"{gate}: {e}")
            if all(v=="pass" for v in result["gates"].values()):
                result["decision"]="REVIEWABLE"
    except (OSError,ValueError,KeyError,TypeError) as e: result["issues"].append(str(e))
    return result
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("directory",type=Path)
    sub=p.add_subparsers(dest="operation",required=True)
    a=sub.add_parser("init"); a.add_argument("--task",required=True); a.add_argument("--head",required=True)
    a=sub.add_parser("record"); a.add_argument("--head",required=True); a.add_argument("--gate",choices=GATES,required=True)
    a.add_argument("--outcome",choices=sorted(STATES),required=True); a.add_argument("--evidence",required=True); a.add_argument("--exit-code",type=int,required=True)
    a=sub.add_parser("verify"); a.add_argument("--head",required=True)
    args=p.parse_args()
    try:
        if args.operation=="init": create(args.directory,args.task,args.head)
        elif args.operation=="record": record(args.directory,args.gate,args.outcome,args.head,args.evidence,args.exit_code)
        else:
            result=verify(args.directory,args.head); print(json.dumps(result,indent=2))
            return 0 if result["decision"]=="REVIEWABLE" else 2
    except (OSError,ValueError,KeyError,TypeError) as e:
        p.exit(2,f"checkpoint refused: {e}\n")
    return 0
if __name__=="__main__": raise SystemExit(main())

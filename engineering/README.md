# Already Here Engineering evidence checkpoint

Original, dependency-free Python utility for the three engineering practices
we evaluated: persistent work state, test-first changes and bounded security
review. Public inspiration (not imported or executed):
[Planning with Files](https://github.com/OthmanAdi/planning-with-files),
[Superpowers](https://github.com/obra/superpowers), and
[Cloudflare Security Audit](https://github.com/cloudflare/security-audit-skill).
No external account, runtime hook, PII, credential, API call, or package is required.

## Start a task
Use a **private, trusted local directory** outside a public repository for raw
evidence. Record the exact candidate Git SHA, scope, known-good base, acceptance
criteria, authorization constraints, and the next action in a separate task
plan. Do not include customer records or secrets in logs or commits. A fresh
commit requires a fresh checkpoint; never relabel old evidence as fresh.

```sh
python3 engineering/checkpoint.py /path/to/private/task init --task "Short task name" --head <40-hex-commit-sha>
python3 engineering/checkpoint.py /path/to/private/task record --head <same-sha> --gate baseline --outcome pass --evidence baseline.txt --exit-code 0
python3 engineering/checkpoint.py /path/to/private/task verify --head <same-sha>
```

The evidence is a relative file within the task directory. Every update is
locked, fsynced and atomically replaced; previous record metadata is retained.
Verification also acquires the same exclusive lock and refuses an active/stale
writer or symlinked root; an interrupted update cannot look reviewable.
A crash during a write can leave a .checkpoint.lock; confirm the writer is dead
and inspect the checkpoint and its hashes before manually removing the stale
lock. Do not run multiple writers on a shared/network filesystem. The program
makes no authenticity or adversarial filesystem claims: hashes detect changes
to recorded evidence, not that the evidence itself is truthful.

## Evidence gates
| Gate | Required proof |
| --- | --- |
| baseline | Known failure reproduced with a controlled test or design baseline; verify the test failed for the expected reason, not setup error. |
| regression | Exact candidate passes original failure and relevant regression tests; record skips and why. |
| build | Fresh successful build/CI from the exact candidate (or verified merge ref with unchanged base). |
| security | Threat model and scoped security checks; list high-impact risks and independent verification gaps. |
| review | Independent reviewer examined the same head, no blocking findings, required owner approval recorded separately. |
| rollback | Scoped backup/restore or rollback rehearsal appropriate to the actual release; production verification stays separate. |

Record the actual verification procedure's exit code. An intentionally failing
baseline is a pass only when a separate test harness confirms the expected
failure; preserve its raw output and status. Missing, stale, invalid,
failed or blocked evidence causes HOLD (exit 2). All six valid passes produce
REVIEWABLE (exit 0), **not permission to merge or deploy**. Follow existing
branch protection, approvals, no-spend and live-service safety constraints.
After changes, rerun the affected tests. Verify deployed user journeys with
real production evidence before labeling them live. Never authorize a payment,
call, external post or real transaction through this script.

## Local tests
```sh
cd engineering
python3 -m unittest -v test_checkpoint.py
```

Regression evidence covers failed/stale/missing gates, tampering, interrupted
continuity (separate process reads), path traversal, symlink evidence and
duplicate init. Evidence history is not a tamper-proof audit trail or backup;
keep a verified private snapshot on the existing approved storage.

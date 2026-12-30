import json, tempfile, unittest
from unittest.mock import patch
from pathlib import Path
import checkpoint as c

SHA="a"*40
class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.plan=c.create(self.root, "fixture", SHA)
    def evidence(self, gate, outcome="pass", head=SHA, code=0):
        p=self.root/f"{gate}.txt"
        p.write_text("synthetic evidence only\n")
        return c.record(self.root, gate, outcome, head, p.name, code)
    def complete(self):
        for gate in c.GATES: self.evidence(gate)
    def test_initial_blocks(self):
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_reopen_persists(self):
        self.evidence("baseline")
        self.assertEqual(c.verify(self.root,SHA)["gates"]["baseline"],"pass")
    def test_all_pass_is_reviewable_not_deployed(self):
        self.complete()
        self.assertEqual(c.verify(self.root,SHA)["decision"],"REVIEWABLE")
    def test_wrong_head(self):
        with self.assertRaises(ValueError): self.evidence("baseline",head="b"*40)
    def test_verify_stale_head(self):
        self.complete()
        self.assertEqual(c.verify(self.root,"b"*40)["decision"],"HOLD")
    def test_nonzero_cannot_pass(self):
        with self.assertRaises(ValueError): self.evidence("baseline",code=1)
    def test_failure_holds(self):
        self.complete()
        self.evidence("security","fail",code=1)
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_unknown_gate(self):
        with self.assertRaises(ValueError): self.evidence("bogus")
    def test_tamper_holds(self):
        self.complete()
        (self.root/"security.txt").write_text("changed")
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_missing_file(self):
        self.complete()
        (self.root/"review.txt").unlink()
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_traversal(self):
        with self.assertRaises(ValueError): c.record(self.root,"baseline","pass",SHA,"../file",0)
    def test_symlink_rejected(self):
        real=self.root/"target.txt"
        real.write_text("safe")
        (self.root/"link.txt").symlink_to(real)
        with self.assertRaises(ValueError): c.record(self.root,"baseline","pass",SHA,"link.txt",0)
    def test_no_overwrite(self):
        with self.assertRaises(FileExistsError): c.create(self.root,"different",SHA)
    def test_corrupt_manifest_fails_closed(self):
        (self.root/"checkpoint.json").write_text("{")
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_no_missing_gate_bypass(self):
        self.complete()
        doc=json.loads((self.root/"checkpoint.json").read_text())
        del doc["records"]["review"]
        (self.root/"checkpoint.json").write_text(json.dumps(doc))
        self.assertEqual(c.verify(self.root,SHA)["decision"],"HOLD")
    def test_empty_evidence_rejected(self):
        (self.root/"blank.txt").touch()
        with self.assertRaises(ValueError): c.record(self.root,"review","pass",SHA,"blank.txt",0)
    def test_existing_writer_lock_refuses_update(self):
        lock=self.root/".checkpoint.lock"
        lock.write_text("synthetic active writer")
        with self.assertRaises(FileExistsError): self.evidence("baseline")
        self.assertEqual(c.verify(self.root,SHA)["gates"]["baseline"],"missing")
        lock.unlink()
        self.evidence("baseline")
    def test_previous_pass_with_active_or_stale_writer_holds(self):
        self.complete()
        (self.root/".checkpoint.lock").write_text("simulated interrupted writer")
        result=c.verify(self.root,SHA)
        self.assertEqual(result["decision"],"HOLD")
        self.assertTrue(result["issues"])
    def test_verify_symlinked_root_holds(self):
        self.complete()
        with tempfile.TemporaryDirectory() as parent:
            alias=Path(parent)/"alias"
            alias.symlink_to(self.root,target_is_directory=True)
            self.assertEqual(c.verify(alias,SHA)["decision"],"HOLD")
    def test_lock_cleanup_error_holds(self):
        self.complete()
        original=Path.unlink
        def fail_lock(path,*args,**kwargs):
            if path.name==".checkpoint.lock": raise PermissionError("synthetic lock cleanup failure")
            return original(path,*args,**kwargs)
        with patch.object(Path,"unlink",fail_lock):
            result=c.verify(self.root,SHA)
        self.assertEqual(result["decision"],"HOLD")
        self.assertTrue(result["issues"])
        self.assertTrue((self.root/".checkpoint.lock").exists())
    def test_verify_missing_directory_does_not_create_it(self):
        missing=self.root/"not-created"
        self.assertEqual(c.verify(missing,SHA)["decision"],"HOLD")
        self.assertFalse(missing.exists())
    def test_parent_symlink_rejected(self):
        target=self.root/"sub"; target.mkdir()
        (target/"log.txt").write_text("evidence")
        (self.root/"alias").symlink_to(target,target_is_directory=True)
        with self.assertRaises(ValueError): c.record(self.root,"baseline","pass",SHA,"alias/log.txt",0)
    def test_nonzero_record_in_manifest_rejected(self):
        self.complete()
        doc=json.loads((self.root/"checkpoint.json").read_text())
        doc["records"]["build"]["exit_code"]=9
        (self.root/"checkpoint.json").write_text(json.dumps(doc))
        self.assertEqual(c.verify(self.root,SHA)["gates"]["build"],"invalid")
    def test_false_status_rejected(self):
        with self.assertRaises(ValueError): self.evidence("security","skip")
if __name__=="__main__": unittest.main()

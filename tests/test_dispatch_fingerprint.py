"""Focused Python canonical backend parity proof; no network or provider."""
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from runtime.canonical_graph import CanonicalGraphStore


class DispatchFingerprintTest(unittest.TestCase):
    def test_changed_claim_is_held_across_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "canonical.sqlite")
            first = CanonicalGraphStore(path)
            self.assertEqual(first.claim_event("dispatch_submission", "key", {"promotion_fingerprint":"one"}, -1), "claimed")
            second = CanonicalGraphStore(path)
            self.assertEqual(second.claim_event("dispatch_submission", "key", {"promotion_fingerprint":"other"}, -1), "in_progress")
            self.assertEqual(second.claim_event("dispatch_submission", "key", {"promotion_fingerprint":"one"}, -1), "claimed")
            self.assertEqual(second.claim_event("dispatch_submission", "legacy", {"source":"test"}, -1), "claimed")
            self.assertEqual(second.claim_event("dispatch_submission", "legacy", {"promotion_fingerprint":"one"}, -1), "in_progress")
            second._conn.close()
            first._conn.close()

    def test_concurrent_different_content_only_one_claim(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "canonical.sqlite")
            left=CanonicalGraphStore(path)
            right=CanonicalGraphStore(path)
            try:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    a = pool.submit(left.claim_event, "dispatch_submission", "race", {"promotion_fingerprint":"one"}, 60_000)
                    b = pool.submit(right.claim_event, "dispatch_submission", "race", {"promotion_fingerprint":"two"}, 60_000)
                    self.assertEqual(sorted([a.result(),b.result()]),["claimed","in_progress"])
            finally:
                left._conn.close()
                right._conn.close()


if __name__ == "__main__":
    unittest.main()

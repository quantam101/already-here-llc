import tempfile
import unittest
from pathlib import Path
from runtime.canonical_graph import CanonicalGraphStore

class ReviewPageTest(unittest.TestCase):
    def test_oldest_visible(self):
        with tempfile.TemporaryDirectory() as d:
            store=CanonicalGraphStore(str(Path(d)/"test.db"))
            for i in range(225):
                store.write("reviews",f"record-{i:03d}",{"created_at":"2025-01-01T00:00:00Z","decision":"queued"},source="fixture")
            first=store.query_page("reviews",0,21)
            second=store.query_page("reviews",21,21)
            self.assertEqual(len({r["id"] for r in first+second}),42)
            self.assertEqual(store.query_page("reviews",220,21)[-1]["id"],"record-000")
            with self.assertRaises(ValueError): store.query_page("reviews",-1,21)
            with self.assertRaises(ValueError): store.query_page("reviews",0,101)
            store.close()

if __name__ == "__main__":
    unittest.main()

# Atomic booking candidate release gate (PR 333 independent safety corrections)

Starting commit: a8bea83d37974a78ab6190e5a7fcca34d5ae9ac0. No production writes,
deployment or GitHub changes were performed by this work.

- SQLite uses BEGIN IMMEDIATE for bounded multi-record expected-state checks
  and patches. Upstash uses a single Lua EVAL with expected scalar fields,
  missing-field checks and existence checks; table/all indexes are type
  checked before any mutation. Guarded phase preparation creates only absent
  rows; authority and final projection both use current-state fences. The
  dedicated booking path must never fall back to read-then-unconditional-upsert.
- Existing durable stores without guardedWrites (including the legacy
  RemoteCanonicalStore OCI API) fail CLOSED before a booking claim, not
  midway through booking. To support a remote production canonical backend,
  add a versioned authenticated guarded-write endpoint with server-side
  transaction, compatibility/health proof and two-client tests, deploy only
  after authoritative data and backup/restore reconciliation, then test from
  the actual production adapter. This candidate intentionally does not
  modify or assume the legacy server contract.
- Upstash preserves submitted_at via HSETNX for new claims and lease recovery.
  The generic intake handler reads back the immutable timestamp before graph
  writes; interrupted legacy claims missing an original timestamp are held,
  not assigned invented lifecycle dates. SQLite and memory claim paths also
  preserve already recorded submitted_at.
- Actual isolated SQLite regression covers authenticated booking, duplicate
  prevention, injected pre/post-confirmation failure, restart, and an
  independent SQLite connection advancing dispatch immediately before
  guarded projection; the attempted stale transition returns 503 and does
  not partially promote job or opportunity.
- Actual generic intake handler regression covers partial write, reopen
  SQLite, expire lease, exact first timestamp across lead/opportunity and
  intake_captured analytics event, idempotent replay, and missing-time hold.
- Existing sandbox payment and Upstash adapter regression and targeted
  TypeScript pass. The supplemental Lua interpreter/Redis shim smoke verifies
  script syntax and logic, not a real Redis server. Run the new actual local
  Redis integration test with REQUIRE_LOCAL_REDIS=1 where redis-server and
  redis-cli are installed; it was not run on the current computer because
  those executables are absent. Hosted preview actual guarded claim
  functionality, all-adapter deployment and concurrency verification remain
  release gates. An earlier sandbox webhook proof on the prior commit does
  not verify the corrected commit.

No real service booking, live settlement/revenue, automatic external payment,
or release is authorized by these local tests.

# Validated intake and durable owner review — candidate release gate

## Scope
- The existing public service dropdown provides authoritative allow-listed service selections. The keyword classifier on automatic or unknown requests is a suggestion, not authority to route work. Uncertain text creates one canonical review and no dispatch, vehicle, hauling, product or procurement module work.
- Any explicit non-IT selection remains in its validated lane and is saved for review without dispatch delivery. Existing IT intake retains its normal path, but a permanent provider intent prevents blind retries following an ambiguous network response. Resend success needs a nonempty provider ID; Formspree success needs its documented nonempty next field without errors. Only definitive primary rejection permits fallback. An accepted primary and failed requester receipt do not cause a second primary email. Legacy receipts without the new proof are held for reconciliation.
- The original submission identity is bound to a hash of its normalized fields (including attachment bytes). Matching retries return the original receipt; mismatched or legacy-unverifiable keys are held for reconciliation. Browser-held conflicts are retained and excluded from both automatic and manual retry. No missing attachments are silently discarded.
- The protected Command Center Approvals view shows enterprise approvals and a paginated, separate canonical intake-review list (20 raw records per page; continue past empty pending pages). Suggested lanes and reviewer statuses do not authorize dispatch, spending or publication.
- The legacy paid-SMS route deliberately returns a refusal even to an authenticated operator. No provider call is permitted until a separate exact recipient/message one-time owner authorization model is implemented. Generic queue approval is insufficient.

## Storage
The enterprise queue now supports the existing Upstash Redis connection, using an isolated hash under the existing canonical prefix. Lua preserves an immutable item, atomically applies a terminal status and its event in a single multi-field write, and does not let replays restore a terminal decision to new. SQLite remains a persistent option on a non-serverless host with a stable local file; decision and event use an immediate transaction. Memory is allowed only for development/testing, never a serverless or production fallback.

The durable path is selected automatically only when canonical Redis is available and not explicitly disabled or superseded by remote canonical configuration. A remote-canonical deployment requires explicit, authorized use of the existing Redis connection for enterprise approvals (or a separately implemented compatible durable backend). Missing configuration, failed reads, malformed rows, and failed writes are errors, not successful empty queues. Do not create a new provider or subscription solely for this feature.

The legacy SQLite schema is retained. Raw legacy approval rows are not overwritten; identical prior normalized items are reused where the old ID and immutable evidence match. Existing process-local memory cannot be reconstructed after process exit. Before any production activation, inventory and reconcile existing pending rows, verify the actual selected store and free-tier capacity, configure no new secret unless explicitly authorized, and preserve a recoverable backup.

## Additional review corrections
- Public backend health reports only liveness, without reading the database or providers. Authenticated readiness performs a bounded probe and fails with 503 if the store cannot be confirmed.
- Production JSON intake requires existing operator credentials and an idempotency key. Same-key replay checks durable receipt and canonical rows, different payload conflicts, and uncertain/non-IT requests create no follow-up.
- Canonical review pagination is supported by memory (dev only), SQLite and Redis; the remote mode requires a separately released and verified versioned page endpoint. A legacy remote cannot produce a misleading empty queue.

## Verification commands
- `npm run qa:gate` (lint, types, production build, full regression suite, SEO and content gates)
- `npm run test:dispatch` (actual review-only POST, receipt and restart, 15 reported + 32 additional uncertainty fixtures, 11 invalid values, seven valid explicit selections, cross-lane/changed payload conflicts)
- `npm run test:enterprise` (20 durable rows across fresh SQLite processes, conflicting concurrent decisions, exact replay, failure reporting, mocked Redis adapter)
- Optional true local Redis-compatible persistence proof: `LOCAL_REDIS_SERVER=/path/to/valkey-server LOCAL_REDIS_CLI=/path/to/valkey-cli node --experimental-strip-types --import ./tests/register-next-alias.mjs tests/enterprise-real-redis.test.mjs` — uses an authenticated loopback-only disposable server, never a production provider. Tests AOF with always-fsync, process termination/restart, 20 records, winner-only decision event and conflict.
- Existing Python remote canonical runtime has the matching fingerprint guard; run its focused test and deploy/verify the backend separately if remote canonical mode is actually used.

## Release boundary
This candidate is not a production release. Remote GitHub CI, review of the entire exact candidate tree (including the underlying unmerged enterprise-hardening work), actual configured data-store verification and hosted/mobile acceptance are separate gates. No customer dispatch, paid provider call, subscription, credentials, or production phone path may be changed by testing. If any gate remains unresolved, leave the original PR and candidate unmerged.


## Isolated hosted preview release gate

Vercel Preview (including an unknown hosted deployment environment) automatically disables outbound delivery. The preview proxy allows only the reviewed dispatch, JSON intake, enterprise orchestration and approval routes, plus explicitly read-only campaign/guide status. Other API calls and server-action methods fail closed; protected operator pages other than the approvals view are blocked. Client analytics/network destinations are removed from the preview CSP.

The isolated preview requires explicit Upstash modes and a dedicated ah-preview-* canonical namespace. Preview ignores any inherited OCI endpoint rather than using the production graph. Synthetic dispatch requests require example.invalid addresses (or another .invalid domain) and no attachments; the server returns preview_canonical_only with a durable row/readback and explicitly no provider receipt. Both known services and unresolved review records may be tested, but neither can create a live dispatch, email or nurture event. A preview receipt is explicitly labeled in the thank-you page; marketing analytics do not run for preview submissions. Other unreviewed external actions remain blocked.

Production remains unchanged when Vercel identifies the deployment as production. A trusted AH_PREVIEW_ISOLATION=1 environment flag can explicitly fence delivery for another isolated test deployment. Do not turn this off to test a live provider and never use production customer data. Before merge verify the preview's exact deployed tree, protected and public route semantics, isolated store readback and no outbound attempts. Tests exercise inherited provider/OCI credentials, preview tenant rejection, duplicate receipt handling, and production routing behavior under mocks. The free restored Redis database continues to require owner-approved production cutover and review of the incomplete historical backup evidence.

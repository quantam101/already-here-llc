# HOLD: service booking and payment verification
December 30, 2026. This stacked candidate preserves the exact protected-intake
PR #330 head 677f308b5ffacb310ecaf33a848074c45ccafad2 and integrates the
campaign work from PR #332 head 42784d9d05da3a65854ccd5e6f96c1ff7ad80c94.
No production release or payment is authorized by this change.

- Preserve validated service selection, unknown-to-review, protected authorization,
  provider receipt confirmation, no blind retries, and preview isolation.
- First-party campaign hints remain unverified until corroborated. Reusing a
  submission key with altered campaign inputs is a conflict, not a second lead.
- An operator may record an accepted service booking only for a confirmed
  eligible request, with quote and customer acceptance evidence references, scope,
  explicit time zone and approved amount. References are operator-recorded;
  the code does not independently authenticate customer acceptance or send/assign.
- Claims reserve one booking per request. Derived records are initially pending;
  confirmed projection repair only on same-payload retry. Partial pre-confirmation
  writes are held for reconciliation, not replayed blindly. No external dispatch.
- Dedicated test-payment adapter: test-only restricted or secret key, explicit
  enable flag, isolated durable store and preview mode. Never use live Stripe
  credentials. Checkout uses the stored accepted quote. A matching paid sandbox
  session can be reconciled from an actual Stripe event fetched server-side by
  an authenticated operator, or from a separately verified signed webhook.
  Both use the same idempotent receipt path and separate service_test_payments
  records. No production revenue_events or real paid state.
- Only the two exact operator POST routes for test checkout and test event
  reconciliation are allowed in preview with the dedicated test key and
  isolated store configured. A separate exact sandbox webhook POST requires
  a dedicated Stripe webhook signing secret and verified signature, test event,
  exact booking and amount. General checkout, general webhook and external
  dispatch remain blocked. API event reconciliation is not proof of actual
  webhook delivery. Keep the candidate draft until hosted browser intake,
  protected booking, real Stripe sandbox checkout and event reconciliation,
  independently reviewed production data and release gates are verified.
  A production settlement/refund design and real signed webhook test are
  separate prerequisites for live payment.
- Local evidence: 11 focused suites passed including dispatch API/queue/restart,
  four validated service/receipt checks, existing Stripe webhook, protected
  booking and test-payment join; 20/20 restart recovery with no duplicates;
  partial pre-confirmation and projection failures tested; pinned targeted TS
  typecheck passed. External Stripe creation was stubbed and test webhook signed
  synthetically. No actual provider transaction, hosted booking, isolated
  hosted test-mode payment, full build, full CI or independent review here.

Integration checkpoint: the main branch 9bf52a5d2de61ad332767f0bb574879af47e2531
has been incorporated without modifying its four disjoint engineering evidence
files. The consolidated candidate is targeted at main as a draft for CI only,
not authorization to merge. Restore exact production data and test-mode account
access first; no protected route or provider should be considered verified from
unit tests alone.

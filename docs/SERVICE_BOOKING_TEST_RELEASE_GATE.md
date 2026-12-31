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
- Dedicated test-payment adapter only: explicit test-only secret, webhook
  secret, service-test enable flag, isolated store and mode. Never use live
  Stripe keys. It uses the stored accepted quote, not arbitrary browser price or
  dispatch metadata. Only a signed paid sandbox session matching exact server
  attempt, booking, quote and amount may write the separate service_test_payments
  record. No production revenue_events or real paid state.
- Existing preview middleware intentionally blocks checkout and webhook.
  Do not disable the guard or reuse production secrets. A separate reviewed
  isolated test deployment must carefully permit just these two dedicated test
  routes when test account, store prefix, protection, no live credentials,
  webhook routing and no email/real payment effects are independently verified.
  The live app remains unchanged. This PR is stacked on #330 and must also
  reconcile latest main and #332 before any merge. Do not enable live service
  checkout until a separate reviewed production settlement/refund design exists.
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

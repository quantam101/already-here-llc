# Programmatic SEO growth loop

Each problem the business solves can have its own page that answers the exact
query a searcher types, then routes them into dispatch, RFQ, or emergency
intake. This document is the operating procedure for adding those pages.

## The loop

1. **Mine query candidates.** Ask the AI (or brainstorm) how people would
   search for what a service does: problems, not brand terms. Append them to
   `seo/keyword-seeds.json` with `"plannerStatus": "candidate"`. Candidates do
   not generate pages.

2. **Validate before building.** Open **Google Keyword Planner** inside Google
   Ads — it is free and does not require running any ads. Enter the candidate
   queries, filter to the relevant geography (Phoenix metro for field-service
   queries), and check monthly search estimates. Promote a seed only when the
   query shows real demand: set `"plannerStatus": "planner-verified"` and record
   `plannerVerifiedBy` and `plannerVerifiedOn`. Queries with no measurable
   volume stay candidates or get dropped.

3. **Write the seed fields as the answer.** `pains` are the mistakes the
   searcher is trying to avoid; `steps` are the correct sequence. The page
   must stand alone as useful — the CTA is earned, not the content.

4. **Generate.** `npm run seo:solve` regenerates `app/solve/<slug>/page.tsx`
   for every verified seed. Commit the generated files; the production build
   never runs the generator.

5. **Verify.** CI (`scripts/quality-gate.mjs`, step `solve-pages`) fails when
   generated output drifts from seeds + template, when a `/solve` directory
   has no verified seed, or when a verified seed lacks its validation record.

## Rules

- Never publish a page for an unvalidated query. The Keyword Planner check is
  the entire point: build pages for searches people actually make.
- One query, one page. Do not target multiple distinct queries from one seed.
- Pages are educational and specific. No keyword stuffing, no thin duplicate
  pages that differ only by city name unless each page carries real,
  distinct, accurate local detail.
- Editing generated `page.tsx` files by hand is reverted by the next
  generation run. Change the seed or `scripts/generate-solve-pages.mjs`.
- Retiring a page: delete or demote the seed to `candidate` and regenerate;
  the generator removes the stale directory.

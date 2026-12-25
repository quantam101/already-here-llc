# Field operations forms: branded, editable and offline

The five customer-facing forms now have a professional HTML edition in `public/templates/field-operations`. The original CSV and Markdown files remain unchanged and available as explicit import formats.

Open the editable form, expand **Customize logo, company information & theme**, replace the sample logo/contact details, select a preset theme or customize primary and accent colors, enter the job record, and choose **Save editable copy** or **Print / Save PDF**. Saved HTML copies retain the data, logo, and theme and work offline. Form entries are not submitted to a server or automatically persisted; the saved file contains whatever information the operator entered and should be handled privately. The public samples contain no actual customer/technician records.

Logo input supports PNG, JPEG and WebP (up to 5 MB). Nothing is uploaded to the company website when changing a logo. The printed output contains the actual entered fields, visible mark state and current branding.

The product page and field-operations download page link directly to the editable forms. Existing pricing, support terms, Stripe product IDs and original raw formats are unchanged. Access to the existing download URL is not evidence of payment; the Stripe receipt confirms a purchase.

## Build and regression

- Regenerate from source: `python3 scripts/build-field-operations-forms.py` (Pillow required).
- `npm run test:field-operations` verifies the existing field-operations logic and all five generated forms, syntax, source column/checklist coverage, and page links.
- `python3 scripts/test-field-operations-forms.py` (Python Playwright and Chromium required; use `CHROMIUM_BIN` if installed separately) checks 360/390/1366 px viewport widths, company/logo/theme replacement, form edits, checked-state preservation, saved-file reopening, no network requests, redacted print text excluded from saved files, and injection inputs rendered as text. Synthetic records only. A print PDF and screenshot are generated in a temporary folder for review.
- Independently verify the deployed website's template page and download page plus opening a representative form, restoring a locally saved copy, and printing. Do not make a paid transaction during testing.

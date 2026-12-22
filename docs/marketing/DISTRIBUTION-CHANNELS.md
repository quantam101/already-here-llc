# Distribution channels: directory and comparison listings

Owner: Already Here LLC
Campaign code: directory_listings_2026q4
Tracker: [distribution-tracker.csv](./distribution-tracker.csv)
Rules: "Distribution for releases and new creations" in [AGENTS.md](../../AGENTS.md)

## Why these channels

Search engines and AI assistants answer "who does X near me" and "what is an alternative to Y" from established directories. A listing on a directory the buyer or the assistant already trusts puts the business next to names it already knows. Two channel families apply:

1. Local and B2B service directories, for the service business. Qualified by Phoenix-area commercial buyer intent.
2. Software comparison sites and app bundles (AlternativeTo, SaaSHub, Setapp, GetApps), for software products.

Candidates came from the [distribution shortlist tool](https://github.com/quantam101/unified-publisher-operator/blob/main/tools/distribution/shortlist.py) run against the awesome-submitlist catalog synced 2026-12-21, then checked on each publisher's own site on 2026-12-22.

## Status vocabulary

| Status | Meaning |
|---|---|
| `terms_unverified` | Catalog entry only; publisher terms not yet read on the publisher's site |
| `not_eligible` | The offering does not meet the publisher's rules today |
| `draft_prepared` | Terms read, copy written below, nothing submitted |
| `submitted` | Owner submitted the listing; `submitted_on` is filled |
| `accepted` | Listing is live; `accepted_on` is filled |
| `converted` | At least one paid conversion is attributed |

Leave `referral_visits`, `conversions` and `attributable_revenue_usd` blank until measured. A blank is "not measured", not zero.

## Service business listings (draft prepared)

Use the same name, address and phone on every listing. Mismatched details weaken local ranking.

| Field | Value |
|---|---|
| Business name | Already Here LLC |
| Address | 429 N 18th Dr, Phoenix, AZ 85007 |
| Service area | Phoenix Valley, Arizona |
| Phone | (602) 882-2920 |
| Email | dispatch@alreadyherellc.com |
| Website | https://www.alreadyherellc.com |
| Primary category | Computer support and services / IT services |
| Secondary categories | Network cabling contractor, Telecommunications contractor |

Landing URL pattern, where the directory allows a tracked link:
`https://www.alreadyherellc.com/rfq?utm_source=<channel>&utm_medium=directory&utm_campaign=directory_listings_2026q4`
Where it allows only a bare domain, use `https://www.alreadyherellc.com`.

Short description (under 250 characters):

> Phoenix onsite IT field services for MSPs, vendors, retail and infrastructure teams: smart hands, network troubleshooting, rollout support and documented closeout. Request a quote online.

Long description:

> Already Here LLC provides onsite IT field execution from Phoenix for MSPs, vendors, retail operators and infrastructure teams that need a technician on site. Work includes smart hands support, router, SD-WAN and Wi-Fi troubleshooting, rack and server hardware replacement, POS and endpoint swaps, RFID and asset-tracking support, store decommissioning and rollout recovery. Each visit ends with a documented closeout for the remote team. Request a quote at alreadyherellc.com/rfq or call (602) 882-2920.

Benefit, evidence and action for each listing:

| Element | Content |
|---|---|
| Benefit | A Phoenix-based technician on site, with documented closeout for the remote team |
| Evidence | Service list and closeout process published on the website |
| Landing page | /rfq |
| Action | Request a quote |

Per-channel notes are in the tracker `notes` column. Google Business Profile comes first: Bing Places can import a verified Google profile, which avoids retyping.

## Software listings (not eligible today)

No build has a released version on its own domain with a public install or demo URL, so none is listed.

| Channel | What it requires | What is missing |
|---|---|---|
| AlternativeTo | Software with a public website; free account | A released product |
| SaaSHub | Released product in English on its own domain; no agencies, waiting lists or free subdomains; competitors listed | A released product on a custom domain with a product-domain email |
| Setapp | macOS, web, or iOS with a Mac app; passes quality and technical review; Setapp SDK integration | A polished app that fills a gap in their catalog |
| GetApps | Curated Mac or Windows desktop app | A desktop app; developer terms are not public |

When a product reaches the release bar, add a tracker row per channel, write an "alternative to <known product>" line with one supported difference, and list at least three real competitors on SaaSHub.

## Submission

Every listing needs an account in the owner's name and an ownership check (postcard, phone or domain email). These are owner actions. Record the date in `submitted_on` when done.

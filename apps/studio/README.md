# Sanity Studio — Hasiru Shanti Groups

One dataset, three entity-scoped desks plus a shared desk.

## Roles

- **Entity publisher** — may create and publish `page`, `notice`, `product` and `document` records scoped to their own entity only.
- **Site administrator** — may edit shared pages, `siteSettings`, `entity` records and `person` records.
- No shared accounts. Assign roles in Sanity project settings, not in code.

## Environment

- `SANITY_PROJECT_ID` — required to run the studio and for the site to fetch content.
- `SANITY_DATASET` — defaults to `production`.

Without `SANITY_PROJECT_ID`, the public site builds with an empty content corpus so CI and local development work offline.

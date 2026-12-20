# Wardrobely R2 API

Deploy src/index.js as an ES module with the existing WARDROBE_BUCKET binding to wardrobely. Configure distinct random secrets WARDROBE_ADMIN_TOKEN and LOOK_PUBLISH_TOKEN (32 random bytes each, hex encoded). Never commit secrets or place them in a URL or task prompt. Keep direct bucket access disabled. Public reads include the profile photo.

## Routes

GET /health reports version, state presence and secret configuration. GET /wardrobe/catalog.json, /profile/full-body.jpg, /archive/index.json, /today.json and catalog/archive images are public. Read today.json via the Worker only. The old R2 object with that name is ignored.

Use Authorization Bearer with the admin key for management.

- POST /api/items accepts multipart category (shirts, sweaters, coats, pants, shorts or shoes), image (JPEG, max 12 MiB), optional description.
- PATCH /api/items/{id} accepts JSON with available (boolean) and/or description. DELETE removes item and photo.
- POST /api/looks accepts the assigned batch (optional with a ticket), one to three image fields (JPEG) and one label per image, in order. PATCH /api/looks/{batch} accepts a JSON labels array inside an object. DELETE removes the batch and its photos.
- POST /api/grants accepts JSON {"requestId":"daily-2026-12-20"} with the publisher key. Use a stable opaque ID per logical request (8-100 ASCII letters, numbers, underscores, colons or hyphens). The Worker allocates the batch for the Israel date. A retry with the same ID reuses the number on the same day. Numbers may have gaps after abandoned grants. Explicit admin batch numbers are only for importing earlier dates. Use the returned token as Bearer on POST /api/looks within ten minutes for that batch only. Keep the publisher key in a trusted broker. Never expose the admin key to a scheduled task.

Archive visibility changes with one conditional index write. A 409 requires a refresh. Retry identical batches safely. Interrupted writes can leave unreferenced objects. Deletion removes the reference first. Review orphan objects separately. Do not run historical import after intentional deletions.

## Personal data

POST /api/initialize with the admin credential or issue the first authenticated grant to populate missing R2 objects from the defaults. GET /selections.json and /ratings.json return arrays. GET /preferences.json returns an object. These paths are public. Do not store secrets, private messages or calendar data. The initial documents have no editing endpoints yet.

## Cutover

Before enabling the new publisher, compare GitHub and R2 archives. Import any intervening GitHub batches from earlier days and avoid switching on a day with a GitHub-only batch until reconciled. Keep the site bridge until verified.

The daily job uses built-in image generation only. The Make on-demand broker Wardrobely-Publish-Grant should take requestId only, POST it as JSON to https://wardrobely-worker.hagayo.workers.dev/api/grants with a fixed restricted HTTP connection and return only batch, expires, token. Never accept a destination URL from the caller. The publisher secret stays in Make. Avoid storing grant tokens in logs.

Telegram should use a stable request ID per update, enforce owner-only access and handle rating and selection separately. A laundry note only excludes items from the current request. Never PATCH availability for this. Additional API generation is for explicit on-demand requests only. Do not run paid tests.


Use Node 24 and npm install in worker/. npm test exercises isolated R2. npm run backfill previews missing batches from GitHub main. Before switching, check for concurrent GitHub writes and reconcile catalog changes separately. For a one-time import in Git Bash run:

```bash
read -rs -p 'Admin key: ' WARDROBE_ADMIN_TOKEN
WARDROBE_ADMIN_TOKEN="$WARDROBE_ADMIN_TOKEN" node backfill.mjs --apply
unset WARDROBE_ADMIN_TOKEN
```

The importer checks labels and SHA-256 on readback. Recheck the archive before switching the website and scheduler. Keep GitHub history intact. Test authorization delivery from a real scheduled run before cutover.

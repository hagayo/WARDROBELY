# Wardrobely R2 API

Deploy src/index.js as an ES module with the existing WARDROBE_BUCKET binding to wardrobely. Configure distinct random secrets WARDROBE_ADMIN_TOKEN and LOOK_PUBLISH_TOKEN (32 random bytes each, hex encoded). Never commit secrets or place them in a URL or task prompt. Keep direct bucket access disabled. Public reads include the profile photo.

## Routes

GET /health reports version, state presence and secret configuration. GET /wardrobe/catalog.json, /profile/full-body.jpg, /archive/index.json, /today.json and catalog/archive images are public. Read today.json via the Worker only. The old R2 object with that name is ignored.

Use Authorization Bearer with the admin key for management.

- POST /api/items accepts multipart category (shirts, sweaters, coats, pants, shorts or shoes), image (JPEG, max 12 MiB), optional description.
- PATCH /api/items/{id} accepts JSON with available (boolean) and/or description. DELETE removes item and photo.
- POST /api/looks accepts multipart batch (YYYY-MM-DD-NN), one to three image fields (JPEG) and one label per image, in order. PATCH /api/looks/{batch} accepts a JSON labels array inside an object. DELETE removes the batch and its photos.
- POST /api/grants accepts JSON {"batch":"YYYY-MM-DD-NN"} with the publisher key for today's Israel date or admin for backfill. Use the returned token as Bearer on POST /api/looks within ten minutes for that batch only. Keep the publisher key in a trusted broker. Never expose the admin key to a scheduled task.

Archive visibility changes with one conditional index write. A 409 requires a refresh. Retry identical batches safely. Interrupted writes can leave unreferenced objects. Deletion removes the reference first. Review orphan objects separately. Do not run historical import after intentional deletions.

## Cutover

Use Node 24 and npm install in worker/. npm test exercises isolated R2. npm run backfill previews missing batches from GitHub main. Before switching, check for concurrent GitHub writes and reconcile catalog changes separately. For a one-time import in Git Bash run:

```bash
read -rs -p 'Admin key: ' WARDROBE_ADMIN_TOKEN
WARDROBE_ADMIN_TOKEN="$WARDROBE_ADMIN_TOKEN" node backfill.mjs --apply
unset WARDROBE_ADMIN_TOKEN
```

The importer checks labels and SHA-256 on readback. Recheck the archive before switching the website and scheduler. Keep GitHub history intact. Test authorization delivery from a real scheduled run before cutover.

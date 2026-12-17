# WARDROBELY

## Daily personal wardrobe site

Daily target at 07:00 Israel time: three outfits based on the weather and the day's activities.

Use profile/full-body.webp as the reference. Add individual garment photos to wardrobe/shirts, wardrobe/coats, wardrobe/pants and wardrobe/shoes. All photos in this repository are public.

## Publishing looks

Use a new batch ID YYYY-MM-DD-NN (Israel date, sequence starting at 01) on each publication, including same-day retries with different images. Store each PNG once under archive/<batch>/outfit-<id>.png. Copy the new today.json object into the archive/index.json array, preserving every prior entry and image. Commit both manifests and images together. Never reuse a batch ID. A look is uniquely identified by batch and numeric outfit ID. Do not publish calendar details or feedback.

Example: {"date":"2026-12-17","batch":"2026-12-17-01","format":"png","outfits":[1,2,3]}

Include labels in every batch: one Hebrew garment, color and brand description per outfit in outfits order. The gallery reads archive/index.json for all views.

# WARDROBELY

## 6.6 - Selfie style review

In the private owner chat choose **הארון שלי** then **איך אני נראה?**. Send one outfit photo, optionally describe the occasion, and confirm one paid review. **✨ המלצה לשדרוג הלוק** authorizes up to two additional requests to select a single available replacement and preview the change. The comparison places the original on the right and the edit on the left. [Acceptance checks and privacy](worker/README.md#66---selfie-style-review).

## 6.5.1 - המלצות סטייל

The new site tab opens the last successful private analysis, including the recommended shades, styles and comparison image when available. Use the Telegram button to get a fresh ten-minute link or begin your first analysis. Reopening a report uses no model calls. [Checks and rollout](worker/README.md#651---style-report-and-diagnostics).

## 6.5 - Personal color and style analysis

In **הארון שלי** choose **אבחון צבעים וסטייל**. Confirm before any paid work. The private report includes five ranked shades, their HEX values, up to three styles and a single six-way comparison with white. Reopen the saved report through the same button at no additional model cost. [Setup, privacy and acceptance checks](worker/README.md#65---personal-style).

## 6.4 - Import items from a selfie

In the private Telegram chat choose **הארון שלי** and **הוספת פריטים מסלפי**. Review potential matches, choose garments, then check the isolated product photos before approving public closet entries. Identification and image creation require separate paid confirmations. [Setup, limits and acceptance checks](worker/README.md#64---selfie-import).

## 6.3 - Telegram favorites

Choose **כדאי לקנות?** and send a garment photo. **שמירה** saves just the original and returns a gallery link. **כדאי לי?** requests one paid assessment and try-on. Only **אהבתי** publishes that assessment in the 30 most recently saved favorites. **קניתי** adds the garment to the closet independently. Use **הארון שלי** for adding closet items and **השראה** for outfit references. See [the 6.3 checks](worker/README.md#63---explicit-favorites).

## 6.2 - purchases and item photos

Use קניתי from a review in Telegram or the owner gallery to add the original item to the closet. Telegram albums include visible photo numbers. Add the WARDROBE_IMAGES binding before deployment. See [setup and checks](worker/README.md#62---purchases-item-backgrounds-and-telegram-numbers).

## 6.1 - shopping and try-on (historical)

Send a garment to @WardrobelyBot and choose כדאי לי לקנות?. The public gallery at ?view=liked shows the most recent 30 completed reviews, including negative recommendations. The heart records the owner's own choice. See [deployment and access](worker/README.md#61---purchase-checks).

## 6.0 - suitcase and modular Worker

Enter country, city and days per stop, then prepare the suitcase. Ambiguous matches prompt a selection inline. Run `node --test tests/*.test.*` with Playwright and Chromium installed. Run `npm test` in worker/ to rebuild the single-file Dashboard bundle and test with simulated external services. Edit instructions in `worker/src/prompts/`.

## Version 5.9 - suitcase planner

The site has a personal trip planner at `?view=suitcase` (country, city, start date, ordered stays and a shared packing recommendation). It reads the current R2 wardrobe via the Worker and queries Open-Meteo directly in the browser. See [feature design and constraints](docs/suitcase-5.9.md). No additional secrets or paid generation. The Telegram shortcut requires Worker 5.9.

Test from repository root: `node --test tests/trip-planner.test.mjs`. For browser tests install Playwright locally (`npm install --no-save --package-lock=false playwright`, `npx playwright install chromium`), then run `node --test tests/suitcase.browser.test.cjs`. Set CHROMIUM_PATH if using an existing Chromium binary. Existing Worker tests: `cd worker`, `npm install`, `npm test`.

The notes below describe the original GitHub-storage prototype; current dynamic data lives in R2.

## Daily personal wardrobe site

Daily target at 07:00 Israel time: three outfits based on the weather and the day's activities.

Use profile/full-body.webp as the reference. Add individual garment photos to wardrobe/shirts, wardrobe/coats, wardrobe/pants and wardrobe/shoes. All photos in this repository are public.

## Publishing looks

Use a new batch ID YYYY-MM-DD-NN (Israel date, sequence starting at 01) on each publication, including same-day retries with different images. Store each PNG once under archive/<batch>/outfit-<id>.png. Copy the new today.json object into the archive/index.json array, preserving every prior entry and image. Commit both manifests and images together. Never reuse a batch ID. A look is uniquely identified by batch and numeric outfit ID. Do not publish calendar details or feedback.

Example: {"date":"2026-12-17","batch":"2026-12-17-01","format":"png","outfits":[1,2,3]}

Include labels in every batch: one Hebrew garment, color and brand description per outfit in outfits order. The gallery reads archive/index.json for all views.

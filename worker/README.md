# Wardrobely R2 API

For Dashboard deployment paste dist/worker.js as an ES module with the existing WARDROBE_BUCKET binding to wardrobely. Configure distinct random secrets WARDROBE_ADMIN_TOKEN and LOOK_PUBLISH_TOKEN (32 random bytes each, hex encoded). Never commit secrets or place them in a URL or task prompt. Keep direct bucket access disabled. Public reads include the profile photo.

## 6.7.1 - Shared workflows

Run `npm test` to build the Worker and check the shared workflows. The Dashboard bundle reports `wardrobely-6.7.1`. Existing bindings, storage formats and Make routes stay in place.

- Use `services/vision.js` for structured requests, wardrobe references and image edits. Each feature owns its prompt, input order and result checks.
- Use `bot/state.js` for atomic upload transitions and `bot/messages.js` for message edits. Select the fallback appropriate to the current keyboard.
- Pass generated or uploaded outfits to `publishOutfits`. Only the archive commit is retried on conflict. The public route keeps its single publication attempt.
- Use `updateLedger` for private read-modify-write operations. Its callback can run again on contention. Returning a result without a value skips the write. Keep side effects outside the callback.
- Treat the bytes returned by `jpeg` as read-only. Repeated checks share a single read and digest per File object.

## 6.7.0 - Worker architecture

The deployment entry remains `src/index.js`. Run `npm test` to rebuild the Dashboard bundle and run the local tests. The health endpoint now reports `wardrobely-6.7.0`. This release requires no migration, binding changes or changes to Make.

- `api/` handles HTTP requests. `bot/` handles Telegram updates, keyboards and delivery. Both use the same purchase checkout. The publication adapter in `bot/publish.js` wires delivery into the shared look publisher.
- `features/` coordinates purchase, inspiration, look, selfie, critique and personal style workflows. Pass channel-specific operations into these workflows at the adapter boundary.
- `integrations/` contains OpenAI and Telegram clients. `services/` provides shared operations such as garment isolation, JPEG processing, grants and quota reservations.
- `repositories/` contains catalog, review, inspiration, archive and personal style persistence. Keep conditional writes and cleanup ordering together.
- `domain/` defines wardrobe and batch conventions. `shared/` supplies validation, HTTP responses and common utilities.
- `config/` holds model settings, media URLs and shared limits. Model instructions remain in `prompts/`.

The architecture tests use the esbuild dependency graph to detect cycles and dependencies on adapters from feature or storage code. Existing product behavior, including how failed extraction attempts and partial look generation are handled, is unchanged.

## 6.6.10 - Purchased garment photos

The existing written review classifies whether a person wears the product in the original upload. A positive result makes קניתי in Telegram or the authenticated gallery run one paid garment extraction using the original upload and one monthly slot. Product-only photos and older or unanalyzed uploads still use foreground removal. No extraction runs on a heart or during the try-on. A failed extraction leaves the catalog unchanged.

For an existing purchase with a visible person, open the original Telegram message and tap ✓ קניתי. Confirm כן, חלץ את הבגד בתשלום only when a person is present. The correction needs the item's purchase receipt and active catalog entry. It swaps the closet photo while keeping the item ID, purchase date, availability and original gallery image. Completed operations are not charged again. A manually initiated retry after a failed provider request may cost another slot.

Deploy the rebuilt Worker and check /health for wardrobely-6.6.10. Existing bindings and credentials suffice. Verify the isolated product visually on the closet page.

## 6.6.9 - Purchase photo before advice

The first model call creates one try-on from the wearer and original product. It receives up to 14 optional available closet images, rotating through shirts, pants, shoes, sweaters and accessories. Closet coats are excluded from these options so they cannot replace the main garment. No predicted name, palette, verdict or suggested color enters this call.

The bot sends the JPEG immediately. Only after Telegram returns a message ID does the second call produce written advice, using the full available catalog, product, wearer, try-on and saved style hints. The bot adds the verdict and buttons to the original photo caption. Caption edit failure falls back to a text reply. There is no comparison gate or automatic retry. The image input count can affect provider costs.

Verify /health reports wardrobely-6.6.9. Test a light jacket and confirm the photo appears before the caption. Visual fidelity needs a live check.

## 6.6.8 - Direct inspiration delivery

The closet flow checks availability before generation, then saves and sends the generated image without any post-generation model call. The exact flow uses one edit, the closet flow uses one selection and one edit, and both together use three calls. Check /health for wardrobely-6.6.8 after deployment.

## 6.6.7 - Direct purchase try-on (historical)

The purchase flow uses one Responses call for selection and advice, then one image edit with the wearer, the uploaded product and chosen closet pieces. The generated JPEG goes directly to Telegram without model review or automatic regeneration. If the gallery write fails, Telegram still gets the image without save or buy buttons. If image generation fails, the owner receives the available recommendation and a failure notice. Only an explicit heart publishes the result.

Check /health for wardrobely-6.6.7 after deployment. Existing reports are unchanged.

## 6.6.6 - Purchase verification (historical)

The final check separately assesses the product identification, the rendered garment and the supporting wardrobe items. Minor changes to supporting details can pass. An unverified rendering is withheld without saving a partial review. When the original product and assessment are verified, Telegram can still return advice based on the source images. Incomplete provider results and identification conflicts stop the review with distinct messages. Logs contain fixed reason codes. No extra model calls or retries.

After deployment check /health for wardrobely-6.6.6. With a product photo featuring multiple layers, check that the dominant garment, visible color and personalized advice agree. The automated tests simulate provider classifications and do not measure visual accuracy.

## 6.6.5 - Inspiration matching (historical)

The closet branch selects the nearest available outer layer separately from the rest of the outfit. A reference jacket with no suitable match should return no match. Before publication, a separate vision call compares the render against the inspiration and selected wardrobe pieces. A failed check leaves the source and any successful exact fitting intact. This adds one provider call per rendered closet version within the existing upload quota. Existing comparisons remain unchanged.

After deployment check /health for wardrobely-6.6.5. Test a dark open jacket over a light shirt with a dark windbreaker available. Confirm the closet version shows the selected outer layer, or reports no match. Automated tests simulate model responses.

## 6.6.4 - Public style report and upper-body color assessment

Deploy the Worker bundle and verify /health returns wardrobely-6.6.4. GET /api/style returns the current public report without a token. GET /api/style/photo?version=VERSION serves the matching comparison when available. The original upload, internal objects and write operations remain restricted. Open **המלצות סטייל** directly to check the latest saved report. No new analysis is needed.

The existing final purchase evaluation checks shirts, sweaters and coats against the wearer and saved palette when available. Only a clear improvement warrants a specific alternative shade. Check the caption and saved advice for a flattering shirt, a less suitable jacket and trousers.

## 6.6.3 - Closet-based purchase verdict (historical)

New checks compare the product with available wardrobe photos. Only the owner, product and selected complementary items go to the fitting model. The final vision call sees the proposed outfit, selected pieces and optional closest alternative before choosing buy or skip. The caption includes a personal reason, closet pairing and similarity finding. An unclear product gets no verdict. Existing reviews are unchanged.

Up to three model calls per purchase slot as before. Image input volume increases with the available catalog. After deployment verify /health reports wardrobely-6.6.3. Check a catalog jacket against the actual product, selected shirt, trousers and shoes. Compare the similarity finding to the closet. Mock tests exercise request routing and delivery, not visual quality.

## 6.6.2 - Purchase photo consistency (historical)

The Telegram check uses the uploaded product and owner portrait as the only visual references. Wardrobe suggestions use catalog descriptions. A separate vision request compares the recommendation and any rendered try-on with the original before saving or delivering them. A mismatch or unavailable verification stops delivery. If rendering fails, only verified advice can be returned privately.

One monthly purchase slot now covers up to three provider calls (analysis, fitting and verification). Verification adds latency and provider cost. There are no automatic retries. Existing reviews remain unchanged.

After deployment check /health for wardrobely-6.6.2. Test with a light blazer over a white shirt. Confirm both the Hebrew recommendation and the rendered outer layer match the product, with the owner's face retained. A simulated verification response in npm test checks delivery logic only.

## 6.6 - Selfie style review

Use the existing owner chat, Make mapping, bucket, Images binding and OpenAI credentials. The six main buttons, website and scheduled task are unchanged. Run `npm test` locally. After approval, back up the current Worker and settings, deploy the rebuilt `dist/worker.js` and check for `wardrobely-6.6` in `/health`.

1. Open **הארון שלי** and **איך אני נראה?**. Send a Telegram photo or JPEG up to 12 MiB within ten minutes. Write a short occasion in a separate message or choose **דלג על האירוע**. Cancel before confirming to verify no photo download or model call.
2. Only with permission to spend one request, choose **ביקורת בתשלום**. Check the Hebrew score out of ten, strengths, colors, clothing proportions, event fit if supplied and one practical observation. A photo without enough visible clothing should prompt a new photo and stop. An existing style report supplies just shade names, HEX values and style names.
3. With a nonempty available closet and Images configured, the single **✨ המלצה לשדרוג הלוק** button lasts ten minutes. Only press it with permission for up to two further requests. The first compares the selfie and review with current available pieces. If there is no better choice it stops. Otherwise expect an explanation of one replacement before the second request edits the selfie using the selected item. If the last slot was used for selection, the text remains and no image is requested.
4. Inspect one horizontal 2048×1536 JPEG. The right panel is the original fitted without cropping, the left is a generated edit. Verify identity, lighting, posture, unchanged garments, and fidelity to the selected piece visually. Offline tests check placement using synthetic images and simulated services. They cannot judge the model's visual accuracy.

The shared monthly limit counts each attempted call separately. Duplicate confirmations cannot spend twice. The photo and comparison stay out of R2 and public pages. The private upload ledger holds the Telegram file reference, optional occasion and critique temporarily. Confirmation and upgrade stages each expire after ten minutes, with expired entries pruned on later ledger writes. Cancellation or claiming an upgrade removes the sensitive data from that entry. Telegram retains chat messages.

## 6.5.1 - Style report and diagnostics

Run `npm test` in `worker` for simulated Hebrew punctuation, formatting, field errors and provider failures. The bot identifies the affected stage and field when known. Logs contain only a stage, fixed error code and optional HTTP status. An unsuccessful analysis leaves the saved report untouched. A failed comparison still saves a valid analysis. No automatic paid retries.

## 6.5 - Personal style

Keep the current bucket, Images binding, secrets, private Make bridge and six-button menu. The static site adds `style.html`. No owner data is built into the page. Before an approved deployment back up the current Worker source and settings. Confirm Pages serves the report shell, deploy the rebuilt `dist/worker.js` and check `/health` for `wardrobely-6.5`, ready status, 100 monthly slots and the existing bindings. Health does not exercise the model.

1. In the owner's private Telegram chat choose **הארון שלי** then **אבחון צבעים וסטייל**. When a report exists this reopens it for free. Choose **אבחון חדש** to replace it. Send one face photo in even daylight within ten minutes, as a Telegram photo or JPEG up to 12 MiB. Choosing **ביטול** should stop here without a download or model call.
2. With explicit permission only, choose **אבחון והדמיה בתשלום**. It authorizes up to two calls against the shared 100 monthly slots, one for the portrait analysis and one for the comparison. Only the metadata-filtered photo and fixed instructions go to the analysis model. The comparison gets that photo and the five HEX values. No previous analysis, catalog, caption, conversation or body reference is supplied. Each attempt counts, without automatic paid retries.
3. Check the Hebrew report for specific observations, five distinct shades with comparisons to nearby alternatives and one to three clothing styles. Inspect the single 2304×768 JPEG from left to right for five shirts in rank order and white at the right, with the same face, framing and lighting throughout. The HEX values are targets. Check likeness, count and color fidelity visually. An unusable portrait or invalid analysis preserves the old report. A failed image or a single remaining slot saves the new text alone.
4. Check the current public report on mobile and desktop, including the legacy style.html redirect.
5. Private R2 state is the latest `internal/personal-style.json` and its optional `internal/style/{id}.jpg`. Replacement is conditional, followed by cleanup of the prior image. Check orphaned private images separately after an interrupted save. Only shade names, HEX values and style names inform subsequent on-demand looks, similar inspirations and purchase reviews. Explicit outfit requests still take precedence. Public preferences and the separate 07:00 scheduled task are unchanged.

Run `npm test` from worker/ and `node --test tests/*.test.* worker/inspirations.test.cjs` from the repository root. These use local fixtures and mocked external services. The prompts live in `src/prompts/personal-style.js`.

## 6.4 - Selfie import

Use the existing Worker, Telegram owner chat, Make form mapping, private bucket, catalog and OpenAI key. No migration or new public route. Deploy only after approval and a backup of the current Worker and bindings. Use the rebuilt dist/worker.js. Check /health for wardrobely-6.4 with telegramConfigured, makeConfigured and onDemandConfigured true. Keep WARDROBE_IMAGES for the single-item and purchase flows. A health response alone does not test an import.

1. Open הארון שלי and choose הוספת פריטים מסלפי. The next photo or JPEG document within ten minutes opens a cost confirmation. Cancel here to smoke-test the bridge without a model call.
2. זיהוי בתשלום reserves one monthly request. It sends the metadata-filtered source to OpenAI with catalog references, including unavailable garments. The model can return up to 12 pieces. New items start checked. Tap a row to toggle it. Possible matches start unchecked with a comparison link. Known or unclear items are skipped. Visual matching is probabilistic.
3. יצירת תמונות בתשלום reserves one more monthly request **per selected image**. The button and text specify the next batch of up to four items, fewer on large files. Confirm any further batch separately. A scan and four images use five of the shared 100 monthly requests. A batch exceeding the remaining quota is rejected in full. Deselect items to reduce it. Failed or uncertain attempts count. No automatic paid retries.
4. Inspect each JPEG document and description in the private chat. Deselect errors, inaccurate reconstructions and images showing a person. פרסום בארון publishes only selected, ready items and closes the session on success. Check each new catalog entry and open its image. A partial save can retry the remaining approved files without another generation. If the catalog changes externally, inspect it before starting a new import.
5. The original selfie stays out of public storage and the look archive. Telegram holds the uploaded photo and previews. The private upload ledger stores file references and comparison state. Decisions expire after 24 hours and expired records are pruned on subsequent ledger writes. Completion or cancellation drops these references. No automatic removal of messages from Telegram is implied.

Run npm test in worker/ for local simulation, including replay, partial failure, quota and concurrent imports. Live paid checks and public test writes each require approval.

## 6.3 - explicit favorites

The existing Telegram bridge keeps the same owner checks, text, photo, document and callback fields. No new secrets, Make scenarios or scheduled tasks are needed. The menu changes take effect with the updated Worker and a fresh /start. Publish the matching website before enabling photo-only saves. Keep the current R2 binding and secrets. The existing WARDROBE_IMAGES binding is needed for adding a garment to the closet, including קניתי. Saving the original and marking a favorite work without it.

- כדאי לקנות? prompts for the next photo. The prompt expires after 10 minutes or on cancellation or replacement. Sending a photo first also works. A legacy purchase button opens the choices without running a paid check.
- שמירה stores the original JPEG after camera metadata filtering. It returns a private, short-lived gallery link. The saved photo itself is public. The gallery asks for a category if the owner later buys an unclassified item.
- כדאי לי? uses the existing paid quota only after the explicit choice. The result has two actions. אהבתי publishes the favorite with the recommendation and fitting. קניתי uses the original for the existing idempotent closet operation. It does not change favorite status.
- GET /purchases/index.json and purchase image routes expose only explicitly liked rows. The website supports rows without a tryon or advice. Removing a heart hides the row and its images from the public gallery. Previously liked 6.2 rows stay visible in their existing order.
- Keep the R2 bucket private. Its purchases/index.json is an internal ledger, distinct from the filtered GET response. A single conditional write keeps 30 favorites in save order and up to 30 non-public entries so Telegram actions on earlier results can still work. A paid check never removes a favorite. On the 31st save the oldest favorite leaves the list. Cleanup targets only its purchase images, never an independent closet copy.
- Before deployment back up the existing Worker configuration and purchase index and objects. On the first change the Worker writes a version 2 object with favorites and pending arrays. The 6.2 Worker rejects this format, preventing it from publishing private checks after rollback. Restore compatible data and code together.

For offline checks run npm test in worker/ and node --test tests/*.test.* worker/inspirations.test.cjs at the repository root with Playwright and Chromium installed. The tests mock provider calls and use local storage. After an approved release verify /health reports wardrobely-6.3 and backgroundRemovalConfigured is true. With permission to publish a test photo, check שמירה opens the gallery through its button. Test a paid review only with explicit approval.

## Routes

GET /health reports version, state presence and secret configuration. GET /wardrobe/catalog.json, /profile/full-body.jpg, /archive/index.json, /today.json and catalog/archive images are public. Read today.json via the Worker only. The old R2 object with that name is ignored.

Use Authorization Bearer with the admin key for management.

- POST /api/items accepts multipart category (shirts, sweaters, coats, pants, shorts, shoes or accessories), image (JPEG, max 12 MiB), optional description.
- PATCH /api/items/{id} accepts JSON with available (boolean) and/or description. DELETE removes item and photo.
- POST /api/looks accepts the assigned batch (optional with a ticket), one to three image fields (JPEG) and one label per image, in order. PATCH /api/looks/{batch} accepts a JSON labels array inside an object. DELETE removes the batch and its photos.
- POST /api/grants accepts JSON {"requestId":"daily-2026-12-20"} with the publisher key. Use a stable opaque ID per logical request (8-100 ASCII letters, numbers, underscores, colons or hyphens). The Worker allocates the batch for the Israel date. A retry with the same ID reuses the number on the same day. Numbers may have gaps after abandoned grants. Explicit admin batch numbers are only for importing earlier dates. Use the returned token as Bearer on POST /api/looks within ten minutes for that batch only. Keep the publisher key in a trusted broker. Never expose the admin key to a scheduled task.

Archive visibility changes with one conditional index write. A 409 requires a refresh. Retry identical batches safely. Interrupted writes can leave unreferenced objects. Deletion removes the reference first. Review orphan objects separately. Do not run historical import after intentional deletions.

## Inspiration views (wardrobely-5.5)

Open [השראות](https://hagayo.github.io/WARDROBELY/?view=inspirations) to see the two public libraries and the comparison view. Legacy search links open the date picker. GET /inspirations/originals/index.json and GET /inspirations/tryons/index.json return arrays, newest first, capped independently at 30. Missing indexes return an empty array. Each row has inspirationId, createdAt and image (a relative .jpg key in that directory). Only indexed images are public. A matching archive batch contains one outfit, source inspiration_closet and the same inspirationId. The comparison view joins the three sources by ID and displays groups with at least two photos.

Run the optional browser regression with Playwright and Chromium installed in the worker development environment using `node inspirations.test.cjs`. Set CHROMIUM_PATH for a local browser binary. It uses local fixtures for all HTTP requests.

## Telegram inspiration uploads (wardrobely-5.6)

After an upload choose תמונה שלי for the existing free item and personal-look actions, or תמונת השראה to choose a paid generation. The menu warns that the original and results become public. A final action reserves one monthly slot per upload. Exact uses the profile and the reference photo for one image edit. Similar requests one wardrobe plan, validates the IDs and availability, then renders the profile with the chosen items and publishes one archive look. Both runs the two branches concurrently. A failed branch leaves any successful result available. The ordinary three-look command is unchanged.

The two R2 indexes initialize lazily on first use. Each keeps its newest 30 entries, independent of age and of the other index. The Worker removes evicted images after the index write. Like personal uploads, a source JPEG retains its original compression after metadata cleanup. Generated edits use compression 90. Public images must be reachable through the Worker for the model to fetch them. No new credentials, mappings, scheduled jobs or migration are required. Test only with images you intend to publish. Selecting a generation makes paid API calls.

## Telegram deployment (wardrobely-5.8)

Start from the v3 protocol. No Cloudflare schedule or direct Worker webhook registration is required. GitHub Pages hosts only static application code. Do not run the historical importer to populate the live archive.

1. Open @wardrobely_bot in a private chat and press Start. If Make is inactive, send /start again after step 5.
2. Generate 32 random bytes for TELEGRAM_MAKE_TOKEN. In Windows CMD with Node installed, run the command below. Paste the same value into Cloudflare and the dedicated Make credential. Keep it out of source, URLs and logs.

```cmd
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" | clip
```

3. Preserve the bucket and both existing secrets. Set TELEGRAM_BOT_TOKEN to the BotFather token, TELEGRAM_CHAT_ID to the owner's numeric private chat ID, and TELEGRAM_MAKE_TOKEN to the new secret without a prefix. Set OPENAI_API_KEY only to enable paid look requests.
4. Replace the Worker module with dist/worker.js, deploy and inspect /health. Check version, ready status, adminConfigured, publisherConfigured, makeConfigured, telegramConfigured and optionally onDemandConfigured. These flags check configuration locally and do not exercise external services.
5. In WARDROBELY-TELEGRAM-AGENT, keep Telegram Watch Updates as the only trigger. Configure the HTTP module with its own API key connection. Header name Authorization, value Bearer followed by a space and TELEGRAM_MAKE_TOKEN. Restrict the allowed origin to https://wardrobely-worker.hagayo.workers.dev with no path. Keep redirects off, POST /api/telegram, URL encoded body and 300 second timeout. Save and activate. Never put the secret in a mapped field or reuse the publication credential.
6. Send /start and היום. Verify each multi-look batch appears as one native Telegram album with a single numbered heart row below it. Choose an outfit. Refresh the website to see the selection. A Telegram message beginning with לוק: and non-empty instructions starts a paid request. Do not use it as a connectivity test.

## Item numbering

The website and Telegram use the same item sequence per category. IDs and JPEG names match (for example, sweater-005 and wardrobe/sweaters/sweater-005.jpg). Shorts share the pants sequence. The Worker starts from existing numeric IDs and leaves old UUID and hash names unchanged. No manual catalog migration is required.

Preserve the catalog's retiredThrough counters when editing R2 manually. Deleting an item keeps its number retired so old buttons cannot target a replacement. A conditional image write skips occupied filenames. The catalog can contain an opaque uploadRef for retry detection, separate from the public item ID. No new bindings, Make mappings or secrets are needed.

## Data and recovery

- The Worker sends a native Telegram photo album for each multi-look batch immediately after an archive commit, followed by one numbered heart selector. Single looks and batches with photos above Telegram’s photo size limit retain the previous individual message path. A Telegram delivery error is not retried as individual photos because the album might already have been sent. A fresh POST /api/looks includes the X-Telegram-Delivery response header. The body and grant contract remain unchanged. Replays and historical imports do not push. After a partial delivery, use היום to retrieve all of today's published batches without generating images again.
- Watch Updates forwards only mapped fields. The Worker checks the dedicated bearer secret, private chat, sender, and callback bot. Keep the Make webhook URL private. Never forward arbitrary untrusted requests to it.
- R2 stores ratings by outfit and the latest selection per Israel date. As in v3, profile, catalog, images, ratings, preferences and selections have public read routes. Store no secrets there. Website-only choices remain local previews. Durable choices for retention must be made in Telegram.
- Send a complete outfit as a photo or JPG and choose הוספת לוק to publish it as one look for the Israel date when the Worker received the upload. This includes the public archive and the daily view on that date. The upload uses the existing publication path and retention rules. It does not call OpenAI or create wardrobe items. To preserve resolution send a JPG document. Captions are private and the image keeps its original JPEG content and orientation after metadata cleanup.
- One numbered heart per album image selects the outfit worn on that date. The selected heart is filled, the other hearts are outlined. Each album uses one row without rating buttons. Previously delivered individual messages and single-look messages keep their 1 through 5 rating buttons and heart, and saved ratings are preserved. Resending today's looks loads the saved selection from R2. Telegram controls actual button size. The Worker keeps up to four recent selector message IDs per batch and individual message IDs per look in private internal/telegram-look-messages.json for 90 days to refresh buttons and clear a previous heart. Older, removed or uneditable copies can be stale. Send היום for the latest saved state. No new Make mapping or secret is required.
- Send one garment photo or JPEG document per message to the private bot. The add-item menu button is optional. Choose a category to publish the image on the public site or cancel. Captions are ignored. The bot accepts the widest Telegram photo variant or a JPEG file up to 12 MiB and 32 megapixels. Sending as a file avoids Telegram photo resizing. The bot removes camera metadata and processes new garments as described in 6.2. No OpenAI calls or paid request slots are used.
- Make passes photoId, documentId, documentMime, documentSize and sourceMessage in the existing form alongside the original fields. Never send admin credentials in chat. The Worker alone downloads the image using Telegram getFile after the owner confirms. Pending file IDs are kept in private internal/telegram-uploads.json. Choosing or cancelling clears the reference after completion. Choices expire after 24 hours and stale records are pruned on subsequent upload writes. No periodic jobs are needed.
- The separate browser uploader still uses local background removal and its admin key. Remove an item through the closet, review its photo and confirm deletion.
- Paid requests use the wardrobe, profile, preferences, recent ratings and choices, and the weather or event details provided in the request. Explicit request constraints take priority over preferences, including subjective cold and temporary exclusions. The stylist receives all labels from the current day’s archive, so it can avoid recycling earlier combinations. No calendar credentials are shared with the Worker. One request can make one style call and three image edits. Images are stored at the generated 1024 by 1536 resolution, JPEG compression parameter 90. The monthly cap counts up to 100 reserved requests per Israel calendar month, including failed attempts. Daily publications do not count. The limit is reported as monthlyRequestLimit in /health. Replaying the same Telegram update cannot cause a second paid attempt. If Make times out, check the archive before issuing a new request. Cloudflare CPU limits still apply.
- Each successful current publication prunes alternatives older than three calendar months, keeping the chosen outfit until eighteen months. The index is updated before deletion. Ratings and preferences are retained. Check Worker logs for incomplete cleanup, and inspect unreferenced objects separately.
- Run npm install and npm test in worker with Node 24. Tests use local R2 and outbound mocks. The simulated failure intentionally logs unsent photos. They do not verify live credentials, production timing or image quality.

## Importing individual products from chat (5.7)

The private source photograph stays in ChatGPT. Only inspected, isolated product JPEGs and concise Hebrew descriptions belong in the public catalog. Compare visually against all entries, even unavailable ones. Skip existing items, ask about ambiguous matches and avoid reconstructing hidden details. Use accessories for hats, scarves, glasses and similar items. No separate Make scenario or new secret is needed.

1. Check GET /health for itemGrants equal to item-v1 before requesting any grant. Older versions allocate a look batch for any request ID.
2. For one clean JPEG, compute its lowercase SHA-256 hex digest. Join the category, exact description and digest with LF, with no trailing LF. Set requestId to item- followed by the lowercase SHA-256 hex digest of that UTF-8 string.
3. Pass requestId through Wardrobely-Publish-Grant, just as for looks. The returned batch must equal requestId. The ten-minute bearer ticket is scoped to the exact content and POST /api/items. It cannot edit or delete records or publish looks.
4. Send multipart fields category, description and image exactly once. Use HTTPS without redirects. Never log the bearer. A new record returns 201 and created=true. A byte-identical chat retry returns 200 and created=false. Verify the returned id, catalog entry and JPEG digest. Never create a second rendering solely to retry an upload.
5. Any catalog deletion invalidates outstanding item grants. Re-read the catalog before renewing. Report partial success per item. Visual duplicate detection belongs to the chat workflow, while the Worker deduplicates byte-identical chat imports.

### 5.8 release notes

No new secrets, cron jobs, Make mapping, or public data schema changes. Existing ratings and selection callbacks continue to work. For the subscription-based task, use the updated `daily-task.he.md` prompt separately; changing this file does not update the live ChatGPT task.

### 5.9 suitcase planner

The new menu button 🧳 מזוודה and text מזוודה return an inline URL button to
the static SPA's ?view=suitcase. Deploy the 5.9 website before or at the same
time as the Worker; otherwise the old website opens its default tab. No
Make changes or new credentials are needed. Weather/geocoding and packing
are done in the browser; only the existing public catalog read uses the Worker.
No trip details are stored by Wardrobely and no paid request slot is used.
See [the feature design](../docs/suitcase-5.9.md).

## 6.0
Edit the ES modules under src/. Model instructions for wardrobe looks and inspirations live in src/prompts/. The scheduled ChatGPT prompt is still managed separately in daily-task.he.md. Telegram transport, upload flow, delivery, catalog, archive, grants, quota and model requests are separate modules. Wrangler starts at src/index.js. For a manual dashboard deployment run npm install and npm test in worker/ and copy the entire generated dist/worker.js as one file. Don't edit the bundle by hand.

## 6.1 - purchase checks (historical)

Paste **worker/dist/worker.js** into the existing Cloudflare Worker and deploy. Keep all existing bindings and secrets. Check /health for wardrobely-6.1. The existing Make bridge forwards the same photo and callback fields. No migration or daily task change is needed. Send /start to refresh a cached Telegram keyboard.

In the owner's private chat, send a photo or JPEG and select כדאי לי לקנות?. A valid candidate uses one slot from the existing 100-request monthly quota (one analysis and one image edit). An unclear image stops before editing. Failed paid attempts still count. An upload ID can be claimed only once. Telegram and API failures do not trigger a second paid call. A failure after publication leaves the review available in the gallery.

GET /purchases/index.json returns at most 30 completed reviews, newest first, independent of verdict and like state. Each has id, createdAt, garment, verdict, summary, advice, original, tryon and liked. JPEGs are public only when indexed. A conditional index update publishes the pair and retires the oldest pair. Source images use the existing JPEG metadata filter. Eviction cleanup is best-effort. Creating a review leaves the catalog, daily archive and inspiration library unchanged.

The heart can be set directly in Telegram. The verified private bot also issues a gallery link with a scoped bearer grant for 10 minutes in its fragment. Do not forward it. The gallery clears the fragment, holds the grant in memory only, and can PATCH /api/purchases/{id}/like with a boolean liked. A fresh public visit has read access only and links to the private bot for editing. The signing key never leaves the Worker. A heart grant cannot publish a look or change the catalog. For the current purchase action, see 6.2.

## 6.2 - purchases, item backgrounds and Telegram numbers

1. In the Worker dashboard add an **Images** binding named `WARDROBE_IMAGES`. Keep the existing R2 binding, secrets, Make mappings and daily task. The Wrangler configuration includes both bindings.
2. Deploy `worker/dist/worker.js` as the module Worker. Ensure GitHub Pages serves the matching site. Check `/health` for `wardrobely-6.2` and `backgroundRemovalConfigured: true`. This verifies the binding's presence only.
3. Send היום to see numbers on newly delivered album copies. Check that the number over each image matches its heart. If rendering fails before sending, the bot uses individual captions with controls per photo. Already sent messages and archive JPEGs stay unchanged.
4. Try a single garment on its own. Single-item Telegram uploads and purchases without a positive worn-product classification use Cloudflare Images foreground segmentation on the original, white background and JPEG quality 90. A person holding or wearing a garment may remain in the foreground. Failures keep the item out of the catalog and allow retry. Site uploads already produce a white preview locally and declare background=white as admin. Signed clean imports retain their exact approved bytes.
5. Select קניתי on a review, then check הפריטים שלי. The bot's gallery link issues a 10-minute `reviews` grant for hearts and purchases. Keep it private. Earlier `hearts` links still only set hearts. For old messages use a new link from בגדים שאהבתי in the bot. Unknown legacy names require a category once.

POST /api/purchases/{id}/buy accepts an empty JSON object, or category only for an unclassified older review. As of 6.6.10, a worn product triggers the extraction described above. Reviews and hearts remain independent. A conditional catalog write saves the item and its receipt together. The review API projects itemId and purchasedAt from that receipt even after manual closet deletion. A replay returns the receipt. Review eviction cannot delete the separate closet photo. Receipts are pruned on the next purchase to the 30 visible review IDs.

Cloudflare Images transformations count against the account's Images allowance. See [Images binding](https://developers.cloudflare.com/images/optimization/binding/) and [segment](https://developers.cloudflare.com/images/optimization/features/#segment). Local tests simulate external calls with a deterministic mask and composite real numbered JPEGs. Check segmentation on a real garment after deployment. Rebuild embedded number graphics with `node create-album-marks.mjs` in worker/ if the artwork changes.

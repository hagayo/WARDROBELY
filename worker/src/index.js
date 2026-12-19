/**
 * Wardrobely: read API and content-pinned, create-only migration.
 *
 * Cloudflare Workers:
 * - Run "npm run dev" in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run "npm run deploy" to publish your worker
 *
 */

const siteOrigin = 'https://hagayo.github.io';
const responseHeaders = {
  'Access-Control-Allow-Origin': siteOrigin,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
};
function respond(status, data) {
  return Response.json(data, {status, headers: responseHeaders});
}
async function importFile(request, bucket, key, type) {
  const [size, expectedHash] = migrationFiles[key];
  if (request.headers.get('Content-Type') !== type) return respond(415, {error:'type'});
  if (request.headers.get('Content-Length') !== String(size)) return respond(400, {error:'size'});
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength !== size) return respond(400, {error:'size'});
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
  if (hash !== expectedHash) return respond(403, {error:'content'});
  const saved = await bucket.put(key, bytes, {
    onlyIf: {etagDoesNotMatch:'*'},
    httpMetadata: {contentType:type},
    customMetadata: {sha256:hash}
  });
  return respond(saved ? 201 : 412, {key, created:!!saved});
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const bucket = env.WARDROBE_BUCKET;
    if (!bucket) return respond(503, {error:'WARDROBE_BUCKET'});
    if (path === '/health' && request.method === 'GET') {
      await bucket.head('wardrobe/catalog.json');
      return respond(200, {status:'ready', version:'wardrobely-import-1', files:Object.keys(migrationFiles).length});
    }
    const importing = path.startsWith('/import/');
    const key = importing ? path.slice(8) : path.slice(1);
    if (!Object.hasOwn(migrationFiles,key)) return respond(404, {error:'unknown path'});
    const type = key.endsWith('.jpg') ? 'image/jpeg' : 'application/json';
    if (importing && request.method === 'PUT') return importFile(request, bucket, key, type);
    if (importing || request.method !== 'GET') return respond(405, {error:'method'});
    const file = await bucket.get(key);
    if (!file) return respond(404, {error:'missing'});
    return new Response(file.body, {headers:{...responseHeaders,'Content-Type':type,ETag:file.httpEtag}});
  }
};

const migrationFiles = {
  "archive/2026-12-16-01/outfit-1.jpg": [
    521875,
    "6c4ed22c5753183ff367d9c4b87fe4bd8cf5539c691461be30c436f144890679"
  ],
  "archive/2026-12-16-01/outfit-2.jpg": [
    603932,
    "ba3b94a97a0004062b14a65bfe60829094d4f1168ae038f04a7f196a7d20899b"
  ],
  "archive/2026-12-16-01/outfit-3.jpg": [
    448969,
    "cfab47730aeaed93d5bd27662a3dd671bbb4ec50852ee257c56dcdcf126a50be"
  ],
  "archive/2026-12-17-01/outfit-1.jpg": [
    293932,
    "4d07593b40ba37b01cc94c5d062271074c3f265cbf22d927271eb64dce1c745f"
  ],
  "archive/2026-12-17-02/outfit-1.jpg": [
    227200,
    "a71e7063689e62c67ecd282a5689e59e81d69d261f5943cde95ab3a808384720"
  ],
  "archive/2026-12-17-02/outfit-2.jpg": [
    243206,
    "7066bc1e1097c6933a83ec0dad88afcac5d22732de6b86de166f16d7fdb8a335"
  ],
  "archive/2026-12-17-02/outfit-3.jpg": [
    230798,
    "2ba0b06a9cab435832ae8a210e2699ec18ba5424bce248d8e9ce86216da5d0a6"
  ],
  "archive/2026-12-17-03/outfit-1.jpg": [
    427661,
    "76c66f25917874bf6bfc173cf408d35a81419754b396f2e5c61fd0201e9534c1"
  ],
  "archive/2026-12-17-03/outfit-2.jpg": [
    393329,
    "ff864586cda8854975bb09e26a9768713d2d6bc0cc5d218743cf08d64bffb83b"
  ],
  "archive/2026-12-17-03/outfit-3.jpg": [
    371600,
    "216b78b2df31bfe5ba15d632b032d56da88f8dd7a07acef1e56e63504ff31b84"
  ],
  "archive/2026-12-18-01/outfit-1.jpg": [
    195669,
    "67538d70ab43f7159480e259f814c97de73b242ae594cf9891f994c690817903"
  ],
  "archive/2026-12-18-01/outfit-2.jpg": [
    209022,
    "2236f3a3cf60c8f6b3319fa36c1fbe6cb5a730c6623f928b7ff3fab966e216fe"
  ],
  "archive/2026-12-18-01/outfit-3.jpg": [
    223107,
    "70ba87588c78a12a67a9a115559e70be8bc9ca69ef0f7d05e7901827ef6c351c"
  ],
  "archive/index.json": [
    2665,
    "95cbfb3c601fa5da6f5665cf1749571fb588271b28b21aff6559c7acd0695950"
  ],
  "profile/full-body.jpg": [
    254982,
    "6a8e1e97c65813bee9f7c6cdf648937ca50b753b5df09d0aa1e89b38a11580ea"
  ],
  "today.json": [
    638,
    "4160745bc25c26d347f5fa8d5b6ca93aba68b8df888790149f52ba228a1c4aa5"
  ],
  "wardrobe/catalog.json": [
    5543,
    "42487f2b6857c981f9e03b122400d3f88a9fd031e43557e511404c42846ca27b"
  ],
  "wardrobe/coats/coat-001.jpg": [
    83540,
    "0c5f688b8b5f2903cea2fb9b01b9f9cd7a47670bb710679f9c7582b34c0226b4"
  ],
  "wardrobe/coats/coat-002.jpg": [
    392699,
    "eb5b1395c728215fbc69e8c00cab80af3a1c48e7dd55104a499717f9a0c1bbec"
  ],
  "wardrobe/coats/coat-003.jpg": [
    189228,
    "b23259be8ac7f8f2d6280dc40b2d83cc76626d38645df8c7b1c28c4d8801850a"
  ],
  "wardrobe/pants/pants-001.jpg": [
    81429,
    "eccd7e127d8e1adab04558fc027d04815850e375c1210d9c14299bff6d01aa82"
  ],
  "wardrobe/pants/pants-002.jpg": [
    62332,
    "aaf90e5f0835999d97927b0917946dee8cd690d7cf3ccafba981868e86a65a07"
  ],
  "wardrobe/pants/pants-003.jpg": [
    70920,
    "c4b7839f158e2d69c759185426816b4a674da2df2fed01aa11ade8ace192d707"
  ],
  "wardrobe/pants/pants-004.jpg": [
    56358,
    "5c22a459bec7158b0cbc3035a748ee93282affcc1ea874eb6d9a684165f0fe46"
  ],
  "wardrobe/pants/pants-005.jpg": [
    486068,
    "f3184b58bcd039480eaef8e46c6005fdc95ad17b0fb895e184783f712ce09d63"
  ],
  "wardrobe/pants/pants-006.jpg": [
    41613,
    "83bf856ff268dd9e7cccdea7cbaad1c81a81b8687694e0945770c91229235ff4"
  ],
  "wardrobe/pants/pants-007.jpg": [
    36878,
    "657b8ce910cdb5cef6071e12c352624ab4a923ababe7d3d1cf1aef3632d898e1"
  ],
  "wardrobe/pants/pants-008.jpg": [
    23966,
    "083543411e7e719bf79ac3b3cd9dd8e1f5a3b8a2c591063d9003deb511fec931"
  ],
  "wardrobe/pants/pants-009.jpg": [
    53624,
    "518f7e023ab32a801d17a5d5d32fbf2e132bf4c5a76be7be51856442662a89d5"
  ],
  "wardrobe/pants/pants-010.jpg": [
    77255,
    "75cf4f4fc86f45e4bbbd3d3bb3f2fd9ef6f03797a7d37780d374d49e159f493c"
  ],
  "wardrobe/shirts/shirt-001.jpg": [
    76659,
    "fa0aee6c81adc541537d2673d01fa2cbf900da8d33a9689222dd39a28990cd91"
  ],
  "wardrobe/shirts/shirt-002.jpg": [
    60838,
    "401bf9b8166ca23c5d066f8b1bbabe8e79e6d06ba427c45cc6a754cf7ee1e574"
  ],
  "wardrobe/shirts/shirt-003.jpg": [
    67258,
    "cad63b8874f64d09db90a71605f78e440f793d05bc15e6d3f4cfee28d088a4e6"
  ],
  "wardrobe/shirts/shirt-004.jpg": [
    92070,
    "13afd83452dc58a5f408ab8726343b2d97f69562a30220ab8a56522b81934910"
  ],
  "wardrobe/shirts/shirt-005.jpg": [
    40400,
    "d92d177de9302fb4d500cc64dba9c52e14afa790c66901c81f65d057d727443b"
  ],
  "wardrobe/shoes/shoes-001.jpg": [
    85044,
    "f7af02d416ddd5408103e535b9f10f31bafac18713143840c00559a53f3c7c3e"
  ],
  "wardrobe/shoes/shoes-002.jpg": [
    84393,
    "b1525080e50d506855a366a305c58c7594e61c667199e613260b13891f25e981"
  ],
  "wardrobe/shoes/shoes-003.jpg": [
    76042,
    "96f2d9caa331df890ac1f3902ffc75a8b0f233aea31b4c080753f6bcdc9a643b"
  ],
  "wardrobe/shoes/shoes-004.jpg": [
    81007,
    "e61e96a9e611715c0286dc77af66784e4f529d08542b67de8f2662de769417c5"
  ],
  "wardrobe/sweaters/sweater-001.jpg": [
    71625,
    "aba5897ca3ce5718af494149cbdeff7ea415c62fe2ab6ffca8fc0f0d8005b1b8"
  ]
};

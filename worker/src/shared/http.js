const headers = {
  'Access-Control-Allow-Origin': 'https://hagayo.github.io',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};
const json = (value, status = 200) => Response.json(value, { headers, status });
function requireValid(condition, status = 400, message = 'Invalid request') {
  if (!condition) throw json({ error: message }, status);
}

export { headers, json, requireValid };

// Call only after the route has checked access to this specific key.
export async function serveObject(bucket, key, includeEtag = true) {
  const object = await bucket.get(key);
  requireValid(object, 404);
  return new Response(object.body, {
    headers: {
      ...headers,
      'Content-Type': key.endsWith('.jpg') ? 'image/jpeg' : 'application/json',
      ...(includeEtag && { ETag: object.httpEtag }),
    },
  });
}

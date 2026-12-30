function matches(header, secret) {
  if (!secret || secret.length < 32) return false;
  const encode = (s) => new TextEncoder().encode(s);
  const a = encode(header || ''),
    b = encode('Bearer ' + secret);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

export { matches };

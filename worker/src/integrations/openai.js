export class ModelRequestError extends Error {
  constructor(code, httpStatus) {
    super('Generation unavailable');
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
async function openai(env, path, body, ms) {
  const signal = AbortSignal.timeout(ms);
  try {
    const response = await fetch('https://api.openai.com/v1/' + path, {
      method: 'POST',
      redirect: 'manual',
      signal,
      headers: {
        Authorization: 'Bearer ' + env.OPENAI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...body, store: false }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const code = error?.error?.code;
      const known = [
        'insufficient_quota',
        'rate_limit_exceeded',
        'invalid_image',
        'invalid_json_schema',
        'model_not_found',
      ];
      throw new ModelRequestError(
        known.includes(code) ? code : 'http',
        response.status,
      );
    }
    return await response.json();
  } catch (error) {
    if (error instanceof ModelRequestError) throw error;
    if (
      signal.aborted ||
      error?.name === 'TimeoutError' ||
      error?.name === 'AbortError'
    )
      throw new ModelRequestError('timeout');
    throw new ModelRequestError(
      error instanceof SyntaxError ? 'response_json' : 'network',
    );
  }
}

export { openai };

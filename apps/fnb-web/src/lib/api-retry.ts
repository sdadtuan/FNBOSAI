export function hasIdempotencyKey(body: unknown): boolean {
  if (!body) return false;
  if (typeof body === 'string') {
    try {
      return hasIdempotencyKey(JSON.parse(body));
    } catch {
      return false;
    }
  }
  if (typeof body === 'object' && body !== null && 'idempotencyKey' in body) {
    const key = (body as { idempotencyKey?: unknown }).idempotencyKey;
    return typeof key === 'string' && key.trim().length > 0;
  }
  return false;
}

export function shouldRetryRequest(method: string | undefined, body: unknown): boolean {
  const verb = (method || 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  return hasIdempotencyKey(body);
}

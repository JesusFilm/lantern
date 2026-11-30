export class GitHubRequestError extends Error {
  constructor(readonly status: number) { super('GitHub request unavailable'); }
}

async function cooldownEnd(response: Response) {
  const headers = response.headers;
  const exhausted = headers.get('x-ratelimit-remaining') === '0';
  const reset = exhausted ? Number(headers.get('x-ratelimit-reset')) * 1000 : 0;
  const after = headers.get('retry-after');
  const retry = after === null ? 0 : Date.now() + Number(after) * 1000;
  if (response.status !== 429 && response.status !== 403) return exhausted ? reset || Date.now() + 60000 : 0;
  if (!exhausted && after === null && response.status === 403) {
    const body = await response.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('message' in body)
      || typeof body.message !== 'string' || !/rate limit|abuse detection/i.test(body.message)) return 0;
  }
  return Math.max(reset || 0, retry || 0) || Date.now() + 60000;
}

/** One request budget per installation, shared by discovery and verification. */
export function installationRequests(transport: typeof fetch) {
  let active = 0, resumeAt = 0;
  const waiting = new Set<() => void>();
  function checkCooldown() {
    if (Date.now() < resumeAt) throw new GitHubRequestError(429);
  }
  return async function request<T>(path: string, bearer: string, signal: AbortSignal, body?: unknown): Promise<T> {
    signal.throwIfAborted();
    checkCooldown();
    if (active < 4) active++;
    else {
      await new Promise<void>((resolve, reject) => {
        function start() {
          signal.removeEventListener('abort', cancel);
          resolve();
        }
        function cancel() {
          waiting.delete(start);
          reject(signal.reason);
        }
        waiting.add(start);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }
    try {
      signal.throwIfAborted();
      checkCooldown();
      const response = await transport('https://api.github.com' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal,
        headers: {
          Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + bearer,
          'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const until = await cooldownEnd(response);
      resumeAt = Math.max(resumeAt, until);
      if (!response.ok) {
        if (!response.bodyUsed) await response.body?.cancel();
        throw new GitHubRequestError(response.status);
      }
      return await response.json() as T;
    } finally {
      const next = waiting.values().next().value;
      if (next) { waiting.delete(next); next(); }
      else active--;
    }
  };
}

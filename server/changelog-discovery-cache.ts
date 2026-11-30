/** Each installation reader owns its caches. Concurrent misses share one request.
 * Failed and incomplete pages remain retryable while previously read pages stay useful. */
export function discoveryCache<T>(capacity: number, complete: (value: T) => boolean = () => true) {
  const ready = new Map<string, { value: T; expires: number }>();
  const pending = new Map<string, Promise<T>>();
  return function read(key: string, load: () => Promise<T>): Promise<T> {
    const cached = ready.get(key);
    if (cached && cached.expires > Date.now()) return Promise.resolve(cached.value);
    const loading = pending.get(key);
    if (loading) return loading;
    const result = load().then(value => {
      if (complete(value)) {
        ready.delete(key);
        ready.set(key, { value, expires: Date.now() + 3 * 60000 });
        for (const [oldest, entry] of ready) {
          if (ready.size <= capacity && entry.expires > Date.now()) break;
          ready.delete(oldest);
        }
      }
      return value;
    }).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}

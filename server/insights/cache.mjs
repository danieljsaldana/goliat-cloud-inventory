// Inventory runs are immutable. Recheck the live catalogue before looking up
// derived values and keep each database pool (including test schemas) separate.
const pools = new WeakMap();
const maxBytes = 16 * 1024 * 1024;
const maxEntries = 512;

export function analysisCache(pool) {
  if (!pools.has(pool)) pools.set(pool, { entries: new Map(), pending: new Map(), bytes: 0 });
  const state = pools.get(pool);
  const { entries } = state;
  function remove(key) {
    const entry = entries.get(key);
    if (entry) {
      state.bytes -= entry.bytes;
      entries.delete(key);
    }
  }
  return {
    pending: state.pending,
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return JSON.parse(entry.json);
    },
    set(key, value) {
      // Avoid serializing large result sets twice. Scores are cached separately
      // so even an oversized list of findings can reuse the historical trend.
      if (Array.isArray(value) && value.length > 32768) return;
      const json = JSON.stringify(value);
      const bytes = Buffer.byteLength(key) + Buffer.byteLength(json);
      if (bytes > maxBytes / 2) return;
      remove(key);
      while (entries.size >= maxEntries || state.bytes + bytes > maxBytes)
        remove(entries.keys().next().value);
      entries.set(key, { json, bytes });
      state.bytes += bytes;
    },
  };
}

// Reserve all the missing keys synchronously before the first resource query.
// Each request computes only its own keys inside its read-only transaction.
// Call wait() *after* releasing the client, even when two views overlap partly.
export function analysisBatch(pool, signal) {
  const cache = analysisCache(pool);
  const owned = new Map();
  const joined = [];

  function schedule(key, compute, receive) {
    const cached = cache.get(key);
    if (cached !== undefined) {
      receive(cached);
      return;
    }
    const pending = cache.pending.get(key);
    if (pending) {
      pending.followers.push(signal);
      joined.push({ promise: pending.promise, receive });
      return;
    }
    const { promise, resolve } = Promise.withResolvers();
    const job = { promise, resolve, followers: [] };
    cache.pending.set(key, job);
    owned.set(key, { job, compute, receive });
  }

  function checkCancellation() {
    if (!signal?.aborted) return;
    // Disconnecting the first reader must not cancel another reader's work.
    for (const { job } of owned.values()) {
      if (job.followers.some((other) => !other?.aborted)) return;
    }
    signal.throwIfAborted();
  }

  async function run() {
    try {
      for (const [key, { job, compute, receive }] of owned) {
        checkCancellation();
        const value = await compute();
        checkCancellation();
        cache.set(key, value);
        receive(value);
        job.resolve({ value });
        cache.pending.delete(key);
        owned.delete(key);
      }
    } catch (error) {
      // Another transaction may still be busy with its own keys. Deliver
      // failures as data so its eventual wait cannot cause an unhandled rejection.
      for (const [key, { job }] of owned) {
        cache.pending.delete(key);
        job.resolve({ error });
      }
      throw error;
    }
  }

  async function wait() {
    signal?.throwIfAborted();
    if (!joined.length) return;
    const results = Promise.all(joined.map(({ promise }) => promise));
    const canceled = Promise.withResolvers();
    const abort = () => canceled.reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const values = await Promise.race([results, canceled.promise]);
      for (const [index, result] of values.entries()) {
        if ('error' in result) throw result.error;
        joined[index].receive(structuredClone(result.value));
      }
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
  return { schedule, checkCancellation, run, wait };
}

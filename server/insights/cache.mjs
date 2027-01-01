// Inventory runs are immutable. Recheck the live catalogue before looking up
// derived values and keep each database pool (including test schemas) separate.
const pools = new WeakMap();
const maxBytes = 16 * 1024 * 1024;
const maxEntries = 512;

export function analysisCache(pool) {
  if (!pools.has(pool)) pools.set(pool, { entries: new Map(), bytes: 0 });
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

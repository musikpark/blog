// Bound both native image work and retained buffers. Only queue file reads,
// never decoded images. Requests for the same file version share one job.
export function imageCache(maxBytes = 16 * 1024 * 1024, maxEntries = 2048) {
  const cached = new Map();
  const pending = new Map();
  const queue = [];
  let active = 0;
  let bytes = 0;

  async function run(key, load) {
    if (active < 2) active++;
    else await new Promise(resolve => queue.push(resolve));
    try {
      const value = await load();
      const size = Buffer.isBuffer(value) ? value.byteLength : Buffer.byteLength(value);
      if (size <= maxBytes) {
        while (cached.size >= maxEntries || bytes + size > maxBytes) {
          const oldest = cached.keys().next().value;
          bytes -= cached.get(oldest).size;
          cached.delete(oldest);
        }
        cached.set(key, { value, size });
        bytes += size;
      }
      return value;
    } finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  }

  return (key, load) => {
    const hit = cached.get(key);
    if (hit) {
      cached.delete(key);
      cached.set(key, hit);
      return Promise.resolve(hit.value);
    }
    if (!pending.has(key)) {
      pending.set(key, run(key, load).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}

export const cachedImage = imageCache();

export function fileVersion(path, stat) {
  return [path, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('\0');
}

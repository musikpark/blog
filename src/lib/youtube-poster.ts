import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { cacheDir, outDir } from 'astro:config/server';

// Only the build host contacts the thumbnail server. A missing thumbnail
// must not break the page or fall back to a third-party request in the browser.
const posters = new Map<string, Promise<string | undefined>>();

export function youtubePoster(id: string) {
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid YouTube ID');
  let pending = posters.get(id);
  if (!pending) {
    pending = loadPoster(id).catch(() => {
      console.warn(`[YouTube] No thumbnail for ${id}. Using the play button only.`);
      return undefined;
    });
    posters.set(id, pending);
  }
  return pending;
}

async function loadPoster(id: string) {
  const cache = new URL('youtube/', cacheDir);
  const file = new URL(`${id}.jpg`, cache);
  const saved = await stat(file).catch(() => undefined);
  let bytes: Buffer;
  if (saved && Date.now() - saved.mtimeMs < 86400000) {
    bytes = await readFile(file);
  } else {
    const response = await fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, {
      signal: AbortSignal.timeout(4000), redirect: 'error',
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
      throw new Error('Thumbnail unavailable');
    }
    bytes = Buffer.from(await response.arrayBuffer());
    await mkdir(cache, { recursive: true });
    await writeFile(file, bytes);
  }
  if (import.meta.env.DEV) return `data:image/jpeg;base64,${bytes.toString('base64')}`;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const name = `yt-${id}-${hash}.jpg`;
  const assets = new URL('_astro/', outDir);
  await mkdir(assets, { recursive: true });
  await writeFile(new URL(name, assets), bytes);
  return `/_astro/${name}`;
}

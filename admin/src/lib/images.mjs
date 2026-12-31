import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { imagesRoot, uploadsRoot } from '../../paths.mjs';
import { uploadsIn } from '../media.mjs';
import { compressionLevels, formats, maxImageBytes, maxImageMB, originalName, uploadName } from '../image-options.mjs';
import { cachedImage, fileVersion } from './image-cache.mjs';

export class ImageError extends Error {
  constructor(message, status = 415) {
    super(message);
    this.status = status;
  }
}

const limits = { limitInputPixels: 50_000_000, failOn: 'error' };

function rasterSignature(bytes) {
  const head = bytes.toString('latin1', 0, 12);
  return head.startsWith('\xff\xd8\xff') || head.startsWith('\x89PNG\r\n\x1a\n') ||
    /^GIF8[79]a/.test(head) || (head.startsWith('RIFF') && head.endsWith('WEBP')) ||
    head.slice(4) === 'ftypavif' || head.slice(4) === 'ftypavis';
}

// Limit work across tabs as well as within one batch. Never queue unbounded file buffers.
let queue = Promise.resolve();
let outstanding = 0;
function validLevel(level) {
  return Object.hasOwn(compressionLevels, level) || /^(?:[1-9]\d?|100)$/.test(level);
}

async function compressUpload(bytes, levels, preview = false) {
  if (!levels.length || levels.length > 2 || !levels.every(validLevel) || new Set(levels).size !== levels.length) {
    throw new ImageError('압축 품질을 확인하세요.', 400);
  }
  if (outstanding >= 4) throw new ImageError('이미지를 처리 중입니다. 잠시 후 다시 시도하세요.', 429);
  outstanding++;
  const job = queue.then(() => checkImage(bytes, levels, preview));
  queue = job.then(() => {}, () => {});
  try { return await job; }
  finally { outstanding--; }
}

function skipCompression(bytes, info, ext) {
  const frames = info.pages ?? 1;
  const pixels = info.width * (info.pageHeight ?? info.height) * frames;
  if (ext === 'avif') return 'AVIF는 다시 압축하지 않습니다.';
  if (pixels > 16_000_000 || frames > 200) return '전체 1,600만 화소 또는 200프레임 초과';
  if (info.depth !== 'uchar' || (frames > 1 && ext !== 'gif') || (ext === 'png' && bytes.includes('acTL'))) {
    return '이 형식은 원본을 유지합니다.';
  }
}

async function smallerImage(bytes, info, level) {
  const animated = info.pages > 1;
  const ext = animated ? 'webp' : 'avif';
  const quality = compressionLevels[level]?.[ext] ?? Number(level);
  const image = sharp(bytes, { ...limits, animated }).timeout({ seconds: 5 });
  const result = await (animated
    ? image.webp({ quality, effort: 3 })
    : image.autoOrient().avif({ quality, effort: 2, chromaSubsampling: '4:4:4' })
  ).toBuffer();
  if (result.length >= bytes.length) return { reason: '용량이 줄지 않아 원본을 유지합니다.' };
  if (animated) {
    const output = await sharp(result, { ...limits, animated: true }).metadata();
    if (output.pages !== info.pages || output.loop !== info.loop ||
        !info.delay?.every((delay, i) => output.delay?.[i] === delay)) {
      return { reason: '재생 시간이 달라져 원본을 유지합니다.' };
    }
  }
  return { bytes: result, ext, quality };
}

// A comparison is one bounded job with no writes to the uploads directory.
export async function compareImages(bytes, levels) {
  const results = await compressUpload(bytes, levels, true);
  if (!Array.isArray(results)) throw new ImageError('이미지 비교에 실패했습니다.');
  return results;
}

async function checkImage(bytes, levels = [], preview = false) {
  if (bytes.length > maxImageBytes) throw new ImageError('이미지는 한 장에 ' + maxImageMB + 'MB까지 첨부할 수 있습니다.', 413);
  if (!rasterSignature(bytes)) throw new ImageError('JPEG, PNG, WebP, GIF, AVIF 이미지를 선택하세요.');
  try {
    const image = sharp(bytes, { ...limits, animated: true });
    const info = await image.metadata();
    const format = info.format === 'heif' && info.compression === 'av1' ? 'avif' : info.format;
    if (Object.hasOwn(formats, format) && info.width * info.height <= limits.limitInputPixels) {
      const ext = formats[format];
      if (levels.length) {
        const reason = skipCompression(bytes, info, ext);
        const results = [];
        for (const level of levels) {
          const item = reason ? { reason } : await smallerImage(bytes, info, level)
            .catch(() => ({ reason: '압축하지 못했습니다. 원본을 사용할 수 있습니다.' }));
          if (!preview && 'bytes' in item) return item;
          results.push(item);
        }
        if (preview) return results;
      }
      // Decode the first frame to catch truncated files without changing the original.
      await sharp(bytes, limits).resize(1, 1).png().toBuffer();
      return { bytes, ext };
    }
  } catch { /* Return a single error for corrupt and unsupported input. */ }
  throw new ImageError('이미지 형식이나 해상도를 확인하세요. 최대 5천만 화소까지 지원합니다.');
}

// Reserve each candidate while comparing and saving. Separate tabs can upload concurrently.
const pending = new Map();
export { uploadName };
export const uploading = name => pending.has(name);

/** @param {boolean | string} [compress] Older editors use true for the standard preset. */
export async function storeImage(input, original = '', destination = imagesRoot, compress = false) {
  const level = compress === true ? 'normal' : compress;
  const stored = await (level ? compressUpload(input, [level]) : checkImage(input));
  const { bytes, ext } = stored;
  // Older editor tabs send just the bytes.
  const { base, extension } = original ? originalName(original, ext) :
    { base: createHash('sha256').update(bytes).digest('hex').slice(0, 32), extension: '.' + ext };
  await mkdir(uploadsRoot, { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    const name = base + (n === 1 ? '' : '-' + n) + extension;
    while (pending.has(name)) await pending.get(name);
    const saving = save(bytes, name, destination);
    pending.set(name, saving);
    try {
      if (await saving) return 'uploads/' + name;
    } finally {
      pending.delete(name);
    }
  }
}

async function save(bytes, name, destination) {
  const target = join(uploadsRoot, name);
  for (const path of [join(destination, name), target]) {
    const existing = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!existing) continue;
    if (!existing.isFile() || existing.size !== bytes.length || !(await readFile(path)).equals(bytes)) return false;
    if (path === target) {
      // A reused upload also needs time to reach the next autosave.
      const now = new Date();
      await utimes(target, now, now);
      return true;
    }
  }
  const tmp = join(uploadsRoot, randomUUID() + '.tmp');
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
    // Expose only a complete file, without replacing a concurrently created original.
    await link(tmp, target);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  } finally {
    await rm(tmp, { force: true });
  }
}

export const isAvifSequence = bytes => bytes.toString('ascii', 4, 12) === 'ftypavis';

export async function thumbnail(name, asset = false, root = imagesRoot) {
  if (asset) {
    if (!/\.(?:avif|webp|png|jpe?g|gif)$/i.test(name)) return null;
    let dir = root;
    for (const part of name.split('/')) {
      if (!part || part === '.' || part === '..' || /[\\:\x00-\x1f]|[. ]$/.test(part)) return null;
      if (!(await lstat(dir)).isDirectory()) return null;
      dir = join(dir, part);
    }
  } else if (!uploadName.test(name)) return null;
  const file = join(asset ? root : uploadsRoot, name);
  const stat = await lstat(file, { bigint: true }).catch(() => null);
  if (!stat?.isFile() || stat.size > maxImageBytes) return null;
  const version = fileVersion(file, stat);
  return cachedImage('thumb:' + version, async () => {
    // A queued job can outlive a file replacement. Check the opened file again.
    const handle = await open(file, 'r');
    let bytes;
    try {
      if (fileVersion(file, await handle.stat({ bigint: true })) !== version) {
        throw new ImageError('이미지가 변경됐습니다.', 409);
      }
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    // The bundled decoder cannot thumbnail AVIF sequences. Let the browser play them.
    if (asset && name.toLowerCase().endsWith('.avif') && isAvifSequence(bytes)) return bytes;
    return sharp(bytes, limits).autoOrient()
      .resize(200, 200, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  });
}

// Reuse verified uploads without ever overwriting a shared original.
export async function copyUploads(names, destination, verifiedRoot) {
  const versions = new Map();
  const files = [];
  for (const name of names) {
    if (!uploadName.test(name)) throw new ImageError('첨부 파일 이름을 확인하세요.');
    const source = join(uploadsRoot, name);
    const target = join(destination, name);
    const stat = await lstat(source, { bigint: true }).catch(() => null);
    if (!stat?.isFile() || stat.size > maxImageBytes) throw new ImageError('첨부 파일을 확인하세요. ' + name, 404);
    versions.set(name, fileVersion(source, stat));
    const existing = await lstat(target, { bigint: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing && (!existing.isFile() || existing.size !== stat.size ||
        !(await readFile(target)).equals(await readFile(source)))) {
      throw new ImageError('같은 이름의 다른 이미지가 있습니다. ' + name, 409);
    }
    if (!existing) files.push({ source, target, name });
  }
  if (files.length) await mkdir(destination, { recursive: true });
  for (const { source, target, name } of files) {
    const bytes = await readFile(source);
    const ext = name.split('.').pop().toLowerCase().replace(/^jpeg$/, 'jpg');
    // At activation compare with the exact bytes built by Astro instead of decoding a second time.
    const valid = verifiedRoot ? (await readFile(join(verifiedRoot, name))).equals(bytes) : (await checkImage(bytes)).ext === ext;
    if (!valid) {
      throw new ImageError('첨부 파일이 변경됐습니다. ' + name, 409);
    }
    await writeFile(target, bytes, { flag: 'wx' });
  }
  return versions;
}

export async function publishImages(body, destination = imagesRoot, coverUpload) {
  const references = [...uploadsIn(body)];
  const names = new Set(references.map(ref => ref.name));
  if (coverUpload) names.add(coverUpload);
  const uploads = await copyUploads(names, destination);
  let result = '', last = 0;
  for (const { from, to, name } of references) {
    result += body.slice(last, from) + 'imgs/' + name;
    last = to;
  }
  return { body: result + body.slice(last), uploads };
}

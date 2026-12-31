export const compressionLevels = {
  fine: { label: '고화질', avif: 82, webp: 90 },
  normal: { label: '표준', avif: 65, webp: 80 },
  compact: { label: '강한 압축', avif: 45, webp: 60 },
};

export const maxImageMB = 50;
export const maxImageBytes = maxImageMB * 1024 * 1024;
export const maxFiles = 30;
export const formats = {
  jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif',
};
export const accept = [...Object.keys(formats), 'apng'].map(type => 'image/' + type).join(',');
// A single visible filename, safe for local paths, MDX attributes and Astro imports.
export const uploadName = /^(?![.\s])[^\\/:*?"<>|#%\x00-\x1f\x7f]+\.(?:jpe?g|png|webp|gif|avif)$/i;

const encoder = new TextEncoder();
const maxBaseBytes = 210;
export function validBase(base) {
  return uploadName.test(base + '.png') && encoder.encode(base).length <= maxBaseBytes;
}

export function originalName(input, ext) {
  const clean = input.normalize('NFC').trim().replace(/^[.\s]+/, '')
    .replace(/[\\/:*?"<>|#%\x00-\x1f\x7f]/g, '_');
  const suffix = clean.match(/\.[^.]+$/)?.[0] ?? '';
  const stem = clean.slice(0, clean.length - suffix.length) || 'image';
  const extension = suffix.slice(1).toLowerCase().replace(/^jpeg$/, 'jpg') === ext ? suffix : '.' + ext;
  // Leave room for Astro's generated filenames and numbered duplicates.
  const base = new Uint8Array(maxBaseBytes);
  const { read } = encoder.encodeInto(stem, base);
  return { base: stem.slice(0, read), extension };
}

// Keep the extension out of the editable field. The server checks the actual bytes.
export function selectedName(file) {
  const suffix = file.name.match(/\.(jpe?g|png|webp|gif|avif)$/i)?.[1].toLowerCase();
  const format = file.type === 'image/apng' ? 'png' : formats[file.type.slice(6)];
  return originalName(file.name, format || suffix?.replace(/^jpeg$/, 'jpg') || 'png');
}

export function imageAlt(src) {
  return src.slice(src.lastIndexOf('/') + 1, src.lastIndexOf('.'));
}

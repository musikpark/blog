export const maxImageBytes = 10 * 1024 * 1024;
export const maxFiles = 10;
export const formats = {
  jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif',
};
export const accept = Object.keys(formats).map(type => 'image/' + type).join(',');
// A single visible filename, safe for local paths, MDX attributes and Astro imports.
export const uploadName = /^(?![.\s])[^\\/:*?"<>|#%\x00-\x1f\x7f]+\.(?:jpe?g|png|webp|gif|avif)$/i;

// Short post covers are relative to src/assets/imgs. Keep explicit legacy paths intact.
export function coverName(src) {
  const name = src.replace(/^(?:(?:(?:\.\.\/)+|\/?src\/)assets\/)?imgs\//, '');
  return /^[^\\/:*?"<>|#\x00-\x1f]+\.(?:avif|gif|jpe?g|png|webp)$/i.test(name) ? name : '';
}

export function coverPath(src) {
  const name = coverName(src);
  return name ? '/src/assets/imgs/' + name : src;
}

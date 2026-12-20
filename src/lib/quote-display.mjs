const workTypes = new Set(['book', 'film', 'flim', 'animation', 'series', 'game']);

export function formatQuote(entry) {
  const source = entry.source;
  let title = source?.title || '';
  if (title && workTypes.has(source?.type)) title = `『${title}』`;
  else if (title && source?.type === 'song') title = `「${title}」`;
  if (!title && source?.url) title = new URL(source.url).hostname;
  return {
    text: entry.translations?.ko || entry.original,
    ...(entry.speaker && { speaker: entry.speaker }),
    ...(entry.description && { description: entry.description }),
    ...(source && (title || source.location) && {
      source: {
        ...(title && { title }),
        ...(source.location && { location: source.location }),
        ...(source.url && { url: source.url }),
      },
    }),
  };
}

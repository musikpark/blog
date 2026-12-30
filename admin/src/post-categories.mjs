// Slugs are unique only within each gallery type.
export function privateMemberships(meta, hidden) {
  return ['categories', 'mcategories'].flatMap(key =>
    (meta[key] ?? []).filter(id => hidden.get(key)?.has(id))
      .map(id => hidden.get(key).get(id) + (key === 'mcategories' ? 'ⓜ' : '')));
}

// The first regular gallery supplies the header when a post is opened directly.
export function orderedCategories(ids, minor = false) {
  if (!Array.isArray(ids) || ids.length < 2) return ids;
  return minor ? [...ids].sort() : [ids[0], ...ids.slice(1).sort()];
}

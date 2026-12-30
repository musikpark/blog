import { editionBody } from './inline-private.mjs';
import { parseDocument, stringify } from 'yaml';

// Only the text and cover can differ. Routing, dates and visibility always
// come from the outer document, for both builds.
export function selectPost(input, personal) {
  const post = selectVersion(input, personal);
  const body = editionBody(post.body, personal);
  return body === post.body ? post : { ...post, body };
}

function selectVersion(input, personal) {
  if (!Object.hasOwn(input.data, 'personal')) return input;
  const { personal: version, ...shared } = input.data;
  if (!version || !personal) return { ...input, data: shared };
  const { title, description, image, body } = version;
  if (typeof title !== 'string' || !title.trim() || typeof description !== 'string' ||
      typeof body !== 'string' || !body.trim() || (image != null && typeof image !== 'string')) {
    throw new Error('개인용 글의 제목, 설명, 섬네일과 본문을 확인하세요.');
  }
  delete shared.image;
  return { ...input, data: { ...shared, title, description, ...(image && { image }) }, body };
}

// Astro reads collection entries directly from disk. Project before schema
// validation, asset resolution, Markdown rendering and character counting.
export function editionLoader(loader) {
  return {
    ...loader,
    load(context) {
      const edition = context.config.vite.define?.['import.meta.env.MUSIK_EDITION'];
      const personal = edition === '"private"';
      // Wrap only this collection's parsers, never the global registry.
      const entryTypes = new Map(context.entryTypes);
      for (const ext of ['.md', '.mdx']) {
        const type = entryTypes.get(ext);
        if (!type) throw new Error('Missing post entry type: ' + ext);
        entryTypes.set(ext, {
          ...type,
          async getEntryInfo(options) {
            const input = await type.getEntryInfo(options);
            return selectPost(input, personal);
          },
        });
      }
      return loader.load({ ...context, entryTypes,
        generateDigest: source => context.generateDigest('inline-v2:' + edition + '\n' + source),
      });
    },
  };
}

// Deferred MDX modules are read again by Vite. Strip the alternate version
// before compilation, including its frontmatter, imports and image references.
export function editionSource(source, personal) {
  const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(source);
  if (!header || header.index) return editionBody(source, personal);
  const main = () => header[0] + editionBody(source.slice(header[0].length), personal);
  if (!header[1].includes('personal')) return main();
  const doc = parseDocument(header[1]);
  if (doc.errors.length) throw doc.errors[0];
  if (!doc.has('personal')) return main();
  const { data, body } = selectPost({
    data: doc.toJS({ maxAliasCount: 0 }), body: source.slice(header[0].length),
  }, personal);
  return '---\n' + stringify(data, { lineWidth: 0 }) + '---\n' + body;
}

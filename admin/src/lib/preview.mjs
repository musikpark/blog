import { editionBody } from '../../../src/lib/inline-private.mjs';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import raw from 'rehype-raw';
import sanitize, { defaultSchema } from 'rehype-sanitize';
import expressiveCode, { createRenderer } from 'rehype-expressive-code';
import { toHtml } from 'rehype-expressive-code/hast';
import { parseBody } from './post-lint.mjs';
import { postMarkdown, postCode, imageMarkdown } from '../../../src/lib/post-markdown.mjs';
import { imagesRoot, uploadsRoot } from '../../paths.mjs';
import { uploadName } from '../image-options.mjs';
import { mediaBlocks } from '../media.mjs';

// The only file roots visible to a preview are raster uploads and published post images.
export function imagePath(src) {
  if (src.startsWith('uploads/') && uploadName.test(src.slice(8))) {
    return join(uploadsRoot, src.slice(8));
  }
  const name = src.replace(/^(?:\/src\/assets\/)?imgs\//, '');
  if (!/^[^\\/:*?"<>|\x00-\x1f]+\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(name)) return;
  return join(imagesRoot, name);
}

export async function imageFile(src) {
  const file = imagePath(src);
  if (!file) return;
  const stat = await lstat(file, { bigint: true }).catch(() => null);
  if (stat?.isFile()) return { file, stat };
}

const imageUrl = src => '/api/preview-image/?src=' + encodeURIComponent(src);

// Parse before sanitizing. Only the trusted blog plugins below may add markup afterwards.
const schema = {
  ...defaultSchema,
  tagNames: [...defaultSchema.tagNames, 'mark'].filter(tag => tag !== 'source'),
  attributes: {
    ...defaultSchema.attributes,
    details: ['open', ['className', 'post-fold']],
    blockquote: ['dataGreentext'],
    div: ['dataUnreferencedFootnote'],
  },
};
function previewLinks() {
  return function visit(node) {
    if (node.tagName === 'a') {
      const href = node.properties.href;
      if (typeof href === 'string' && href.startsWith('#user-content-')) {
        node.properties.href = '#user-content-' + href.slice(1);
      }
    }
    if (node.tagName === 'img') {
      const src = node.properties.src;
      if (typeof src === 'string' && imagePath(src)) node.properties.src = imageUrl(src);
      else delete node.properties.src;
    }
    node.children?.forEach(visit);
  };
}

// rehype-raw drops the fence metadata used for code titles and line ranges.
function parseHtml() {
  const parse = raw();
  return (tree, file) => {
    const meta = new Map();
    function visit(node, restore) {
      if (node.tagName === 'code') {
        const start = node.position?.start.offset;
        if (restore && meta.has(start)) node.data = { meta: meta.get(start) };
        if (!restore && node.data?.meta) meta.set(start, node.data.meta);
      }
      if (restore && node.tagName === 'fold') {
        const { title, open } = node.properties;
        node.tagName = 'details';
        node.properties = { className: ['post-fold'], open: open != null && open !== '{false}' };
        node.children.unshift({ type: 'element', tagName: 'summary', properties: {},
          children: [{ type: 'text', value: title ?? '자세히 보기' }] });
      }
      for (const child of node.children ?? []) visit(child, restore);
    }
    visit(tree, false);
    const result = parse(tree, file);
    // Only map literal Fold markup. Never compile a draft or evaluate expressions.
    visit(result, true);
    return result;
  };
}
const safe = [parseHtml, [sanitize, schema], previewLinks];
// Share the highlighter with the full preview. No copy script is needed
// in the editor. The static stylesheet is loaded only on pages with code.
let renderer;
export function previewRenderer() {
  return renderer ??= createRenderer({ ...postCode, frames: { showCopyToClipboardButton: false } })
    .then(result => ({ ...result, jsModules: [] }));
}

export async function previewCode(source) {
  // Only pass literal code to Expressive Code. Never return arbitrary
  // Markdown/MDX or user-supplied HTML to the writer's DOM.
  const nodes = parseBody(source, 'block.md').children;
  const block = nodes[0];
  if (nodes.length !== 1 || block?.type !== 'code' || !/^ {0,3}(?:~{3,}|\x60{3,})/.test(source)) return null;
  const { ec } = await previewRenderer();
  const { renderedGroupAst } = await ec.render({
    code: block.value.replaceAll('\t', '  '), language: block.lang || '', meta: block.meta || '',
  });
  return toHtml(renderedGroupAst);
}

const markdown = createMarkdownProcessor({
  ...postMarkdown,
  syntaxHighlight: false,
  rehypePlugins: [...safe, ...postMarkdown.rehypePlugins, [expressiveCode, {
    ...postCode,
    customCreateRenderer: previewRenderer,
  }]],
});
const captions = createMarkdownProcessor({
  ...imageMarkdown,
  rehypePlugins: [...safe, ...imageMarkdown.rehypePlugins],
});

export async function previewText(text) {
  return text?.trim() ? (await (await captions).render(text)).code : '';
}

async function resolveImage(props, cache) {
  const { src } = props;
  if (!cache.has(src)) {
    const image = await imageFile(src);
    if (!image) return;
    const info = await sharp(image.file).metadata().catch(() => null);
    if (!info) return;
    const { width, height } = info.autoOrient ?? info;
    cache.set(src, { src: imageUrl(src), width, height, format: info.format });
  }
  return { ...props, src: cache.get(src) };
}

// Markdown treats a standalone HTML tag and the following lines as a raw block.
// Match MDX's block boundaries without changing literal examples in code fences.
function separateFolds(body) {
  if (!body.includes('<Fold')) return body;
  let fence;
  return body.replace(/^ {0,3}(?:(`{3,}|~{3,}).*|<\/?Fold(?:[ \t][^>\n]*)?>[ \t]*)$/gm,
    (line, marker) => {
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence) && line.trim() === marker) fence = undefined;
      }
      return marker || fence ? line : '\n' + line + '\n';
    });
}

// One Markdown pass preserves footnotes, link definitions and heading IDs across media.
// Only literal blocks parsed by the editor are handed to the real Astro components.
export async function renderPreview(body, personal = true) {
  body = separateFolds(editionBody(body, personal));
  const token = randomUUID();
  const media = [];
  const cache = new Map();
  let markdownSource = '', last = 0;
  for (const block of mediaBlocks(body)) {
    markdownSource += body.slice(last, block.from) + '\n\n<div>' + token + '</div>\n\n';
    last = block.to;
    if (block.kind === 'invalid') {
      media.push({ warning: '블록 문법을 확인하세요. 변수와 계산식은 미리보기에서 실행하지 않습니다.' });
      markdownSource += '&lt;';
    } else if (block.kind === 'YouTube') {
      media.push(block);
    } else {
      const images = [];
      let missing;
      for (const props of block.images ?? [block.props]) {
        const image = await resolveImage(props, cache);
        if (!image) { missing = props.src; break; }
        images.push(image);
      }
      media.push(missing ? { warning: '이미지를 불러올 수 없습니다. ' + missing }
        : block.images ? { kind: block.kind, props: block.props, images }
        : { kind: block.kind, props: images[0] });
    }
  }
  const { code, metadata } = await (await markdown).render(markdownSource + body.slice(last));
  const parts = code.split('<div>' + token + '</div>');
  if (parts.length !== media.length + 1) throw new Error('Invalid media placement');
  return {
    sections: parts.map((html, i) => ({ html, block: media[i] })),
    headings: metadata.headings.filter(({ depth }) => depth === 2 || depth === 3),
  };
}

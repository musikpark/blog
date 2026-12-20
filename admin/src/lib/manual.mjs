import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createMarkdownProcessor } from '@astrojs/markdown-remark';
import sanitize, { defaultSchema } from 'rehype-sanitize';
import { contentRoot } from '../../paths.mjs';

let processor;
let latest;

async function render(source) {
  processor ??= createMarkdownProcessor({
    syntaxHighlight: false,
    rehypePlugins: [[sanitize, {
      ...defaultSchema, tagNames: defaultSchema.tagNames?.filter(tag => tag !== 'img'),
    }]],
  });
  const { code } = await (await processor).render(source);
  // Split only rendered headings so examples inside fenced code stay intact.
  const parts = code.split(/<h2[^>]*>(.*?)<\/h2>/g);
  const sections = [];
  for (let i = 1; i < parts.length; i += 2) {
    sections.push({ title: parts[i], html: parts[i + 1] });
  }
  return sections;
}

export async function manualSections() {
  // The single small source file also detects edits with unchanged timestamps.
  const source = await readFile(join(contentRoot, 'admin-manual.md'), 'utf8');
  if (latest?.source !== source) {
    const result = render(source).catch(error => {
      if (latest?.result === result) latest = undefined;
      throw error;
    });
    latest = { source, result };
  }
  return latest.result;
}

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const fontBase = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/';
// Kana, Han (including extensions), CJK punctuation and Japanese width variants.
const japaneseRanges = [
  [0x2e80, 0x303f], [0x3040, 0x30ff], [0x3190, 0x319f], [0x31c0, 0x31ff],
  [0x3200, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff],
  [0xfe30, 0xfe4f], [0xff01, 0xff9f], [0x1aff0, 0x1afff], [0x1b000, 0x1b16f],
  [0x20000, 0x323af],
];

function codePoints(range) {
  const [start, end = start] = range.slice(2).split('-').map((hex) => parseInt(hex, 16));
  return [start, end];
}

function japaneseCoverage(range) {
  const [start, end] = codePoints(range);
  return japaneseRanges.filter(([lo, hi]) => lo <= end && hi >= start).map(([lo, hi]) => {
    const first = Math.max(start, lo).toString(16);
    const last = Math.min(end, hi).toString(16);
    return first === last ? `U+${first}` : `U+${first}-${last}`;
  });
}

/** Register the official subsets with Astro's font downloading and fallback optimization. */
export function pretendard() {
  /** @type {Parameters<NonNullable<import('astro').FontProvider['init']>>[0]['storage'] | undefined} */
  let storage;

  return /** @satisfies {import('astro').FontProvider} */ ({
    name: 'pretendard',
    config: { fontBase },
    init(context) {
      storage = context.storage;
    },
    async resolveFont({ familyName }) {
      if (familyName !== 'Pretendard Variable') return;
      if (!storage) throw new Error('Pretendard provider was not initialized.');

      const loadSubsets = (suffix, expectedCount) => {
        const url = `${fontBase}pretendardvariable${suffix}-dynamic-subset.min.css`;
        return storage.getItem(url, async () => {
          const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!response.ok) throw new Error(`Pretendard CSS: HTTP ${response.status} for ${url}`);
          const css = await response.text();
          const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, block]) => {
            const source = /src:\s*url\(([^)]+)\)/.exec(block)?.[1]?.replace(/["']/g, '');
            const range = /unicode-range:\s*([^;}]+)/.exec(block)?.[1];
            const weight = /font-weight:\s*([^;}]+)/.exec(block)?.[1];
            if (!source || !range || !weight) throw new Error(`Invalid Pretendard subset in ${url}`);
            return {
              src: [{ url: new URL(source, url).href, format: 'woff2' }],
              unicodeRange: range.split(',').map((value) => value.trim()),
              weight,
              style: 'normal',
            };
          });
          // Fail rather than silently lose character coverage if the pinned source changes.
          if (faces.length !== expectedCount) throw new Error(`Expected ${expectedCount} subsets in ${url}`);
          return faces;
        });
      };
      const [korean, japanese] = await Promise.all([loadSubsets('', 92), loadSubsets('-jp', 119)]);
      // Astro measures the first subset for Latin fallback metrics; use one containing A.
      const latinIndex = korean.findIndex(({ unicodeRange }) => unicodeRange.some((range) => {
        const [start, end] = codePoints(range);
        return start <= 0x41 && end >= 0x41;
      }));
      if (latinIndex < 0) throw new Error('Pretendard Latin subset is missing.');
      const fonts = [...korean];
      fonts.unshift(...fonts.splice(latinIndex, 1));
      // Later faces take precedence for overlapping characters within the same CSS family.
      for (const face of japanese) {
        const unicodeRange = face.unicodeRange.flatMap(japaneseCoverage);
        if (unicodeRange.length) fonts.push({ ...face, unicodeRange });
      }
      return { fonts };
    },
  });
}

/** Share Astro's emitted CSS without changing its Unicode subsets or fallback metrics. */
export default function sharedFontCss(cssVariable) {
  let base = '/';
  return {
    name: 'shared-font-css',
    hooks: {
      'astro:config:done': ({ config }) => {
        base = `${config.base.replace(/\/$/, '')}/`;
      },
      'astro:build:done': async ({ dir, logger }) => {
        const styles = new Map();
        let pages = 0;
        async function processDirectory(directory) {
          for (const entry of await readdir(directory, { withFileTypes: true })) {
            const url = new URL(encodeURIComponent(entry.name) + (entry.isDirectory() ? '/' : ''), directory);
            if (entry.isDirectory()) {
              await processDirectory(url);
            } else if (entry.name.endsWith('.html')) {
              const html = await readFile(url, 'utf8');
              const updated = html.replace(/<style>(@font-face[\s\S]*?)<\/style>/g, (tag, css) => {
                if (!css.includes(`${cssVariable}:`)) return tag;
                let name = styles.get(css);
                if (!name) {
                  name = `fonts-${createHash('sha256').update(css).digest('hex').slice(0, 12)}.css`;
                  styles.set(css, name);
                }
                return `<link rel="stylesheet" href="${base}_astro/${name}">`;
              });
              if (updated !== html) {
                await writeFile(url, updated);
                pages++;
              }
            }
          }
        }
        await processDirectory(dir);
        if (pages === 0) throw new Error(`No inline font CSS found for ${cssVariable}.`);
        for (const [css, name] of styles) {
          await writeFile(new URL(`_astro/${name}`, dir), css);
        }
        logger.info(`Shared font CSS across ${pages} pages (${styles.size} stylesheet).`);
      },
    },
  };
}

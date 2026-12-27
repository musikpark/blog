import { pluginLineNumbers } from '@expressive-code/plugin-line-numbers';
import { pluginCollapsibleSections, pluginCollapsibleSectionsTexts } from '@expressive-code/plugin-collapsible-sections';
import { languageAliases, languageLabel } from './code-languages.mjs';
import { slug as headingId } from 'github-slugger';
import rehypeTableSpans from './table-spans.mjs';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkCjkStrike from 'remark-cjk-friendly-gfm-strikethrough/parseOnly';
import remarkBreaks from 'remark-breaks';
import remarkWikiLink from 'remark-wiki-link';
import rehypePostLinks from './rehype-post-links.mjs';
import remarkGreentext, { rehypeGreentextLines } from './remark-greentext.mjs';
import rehypeCallouts from './rehype-callouts.mjs';
import rehypeFootnotes, { remarkFootnotes } from './rehype-footnotes.ts';

// Use the same fragment convention as Astro, including numeric duplicate suffixes.
export function wikiHref(name) {
  const i = name.indexOf('#');
  const post = i < 0 ? name : name.slice(0, i).trim();
  const hash = i < 0 ? '' : '#' + encodeURIComponent(headingId(name.slice(i + 1).trim()));
  return (post ? '/posts/' + encodeURIComponent(post) + '/' : '') + hash;
}

export const imageMarkdown = {
  syntaxHighlight: /** @type {false} */ (false),
  remarkPlugins: [remarkCjkFriendly, remarkCjkStrike, remarkBreaks],
  rehypePlugins: [rehypePostLinks],
};

/** @type {import('@astrojs/markdown-remark').UnifiedProcessorOptions} */
export const postMarkdown = {
  remarkPlugins: [
    remarkCjkFriendly,
    remarkCjkStrike,
    remarkBreaks,
    remarkGreentext,
    [remarkWikiLink, {
      aliasDivider: '|',
      // GFM table aliases escape the divider: [[slug\|Alias]].
      pageResolver: (name) => [name.trim().replace(/\\$/, '')],
      hrefTemplate: wikiHref,
    }],
    remarkFootnotes,
  ],
  rehypePlugins: [
    rehypeTableSpans,
    rehypeCallouts,
    rehypeGreentextLines,
    rehypeFootnotes,
    rehypePostLinks,
  ],
  remarkRehype: {
    footnoteLabel: '비고',
    // Keep the heading visible in the collapsible section and the TOC.
    footnoteLabelProperties: {},
  },
};

pluginCollapsibleSectionsTexts.addLocale('ko', { collapsedLines: '{lineCount}줄 접힘' });

/** @type {NonNullable<Parameters<typeof import('astro-expressive-code').default>[0]>} */
export const postCode = {
  defaultLocale: 'ko',
  plugins: [pluginLineNumbers(), pluginCollapsibleSections(), languageLabel],
  defaultProps: { showLineNumbers: false, collapseStyle: 'collapsible-start' },
  themes: ['github-dark'],
  shiki: { langAlias: languageAliases },
  styleOverrides: {
    codeFontFamily: 'var(--font-code)',
    codeFontSize: 'var(--text-ui)',
    codeLineHeight: 'var(--leading-code)',
    codePaddingBlock: '0.875rem',
    codePaddingInline: '0.875rem',
    uiFontFamily: 'var(--font-body)',
    uiFontSize: 'var(--text-small)',
    uiLineHeight: 'var(--leading-ui)',
    uiPaddingBlock: '0.375rem',
    uiPaddingInline: '0.875rem',
    borderRadius: '2px',
    borderWidth: '1px',
    // Keep custom code-block colors in src/styles/global.css.
    borderColor: 'var(--color-code-border)',
    frames: {
      frameBoxShadowCssValue: 'none',
      editorTabBarBackground: 'var(--color-code-chrome)',
      editorTabBarBorderBottomColor: 'var(--color-code-border)',
      editorActiveTabBackground: 'var(--color-code-chrome)',
      editorActiveTabForeground: 'var(--color-code-title-text)',
      editorActiveTabIndicatorTopColor: 'transparent',
      editorActiveTabIndicatorBottomColor: 'transparent',
      terminalTitlebarBackground: 'var(--color-code-chrome)',
      terminalTitlebarForeground: 'var(--color-code-title-text)',
      terminalTitlebarBorderBottomColor: 'var(--color-code-border)',
      terminalBackground: 'var(--color-code-surface)',
    },
  },
};

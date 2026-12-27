import { bundledLanguagesInfo } from 'shiki';

export const languageAliases = { AutoHotkey: 'ahk2', autohotkey: 'ahk2' };
export const codeLanguages = bundledLanguagesInfo.map(({ id, name, aliases = [] }) => ({
  id, name, aliases,
}));

const names = new Map();
for (const { id, name, aliases } of codeLanguages) {
  for (const key of [id, ...aliases]) names.set(key, name);
}
for (const [alias, id] of Object.entries(languageAliases)) names.set(alias, names.get(id));

export const languageLabel = {
  name: 'Code language label',
  hooks: {
    postprocessRenderedBlock({ codeBlock, renderData }) {
      const language = codeBlock.language;
      if (!language || /^(text|txt|plaintext)$/i.test(language) || codeBlock.props.frame === 'none') return;
      const frame = renderData.blockAst;
      const header = frame.children.find(child => child.tagName === 'figcaption');
      if (!header) return;
      const classes = frame.properties.className;
      if (!classes.includes('has-title') && !classes.includes('is-terminal')) classes.push('has-title');
      header.children.push({
        type: 'element', tagName: 'span', properties: { className: ['code-language'] },
        children: [{ type: 'text', value: names.get(language.toLowerCase()) || language }],
      });
    },
  },
};

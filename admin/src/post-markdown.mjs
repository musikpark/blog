import { rubyAt } from './ruby.mjs';
import { foldNodeProp, Language } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { InlineContext } from '@lezer/markdown';

const footnote = /\[\^[^\s\[\]]+\](?!\()/y;
const strike = { resolve: 'Strikethrough', mark: 'StrikethroughMark' };
const punctuation = /[\p{P}\p{S}]/u;
const cjk = /[\p{sc=Hangul}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\u3000-\u303f\uff01-\uffef]/u;
const space = /^$|\s/;

// Use Lezer's usual delimiter pairing and highlighting. Only the characters
// immediately beside a marker affect whether punctuation can touch CJK text.
function delimiter(cx, type, from, to) {
  const before = cx.slice(from - 1, from);
  const after = cx.slice(to, to + 1);
  const leftSpace = space.test(before), rightSpace = space.test(after);
  const leftPunct = punctuation.test(before), rightPunct = punctuation.test(after);
  const open = !rightSpace && (!rightPunct || leftSpace || leftPunct || cjk.test(before) || cjk.test(after));
  const close = !leftSpace && (!leftPunct || rightSpace || rightPunct || cjk.test(after) || cjk.test(before));
  return cx.addDelimiter(type, from, to, open, close);
}

// Keep standalone Fold tags separate from their Markdown body, even
// without blank lines. Fenced code and nested Markdown stay parser-owned.
const foldTag = /^ {0,3}<\/?Fold(?:[ \t](?:[^<>"'\n]|"[^"]*"|'[^']*')*)?>[ \t]*$/;
const parser = markdownLanguage.parser.configure({
  defineNodes: [{ name: 'FoldTag', block: true }, 'FootnoteRef', 'Ruby'],
  parseBlock: [{
    name: 'FoldTag', before: 'HTMLBlock',
    endLeaf: (_, line) => line.next === 60 && foldTag.test(line.text),
    parse(cx, line) {
      if (line.next !== 60 || !foldTag.test(line.text)) return false;
      const from = cx.lineStart;
      cx.nextLine();
      cx.addElement(cx.elt('FoldTag', from, cx.prevLineEnd()));
      return true;
    },
  }],
  // Lezer also parses multiline MDX components as paragraphs. Preserve
  // their folds without offering one for every soft line break in prose.
  props: [foldNodeProp.add({
    Paragraph(node, state) {
      const line = state.doc.lineAt(node.from);
      if (!/^<[A-Z][\w.:-]*(?=[ \t>]|$)/.test(line.text.slice(node.from - line.from))) return null;
      return { from: line.to, to: node.to };
    },
  })],
  parseInline: [{
    name: 'Ruby', before: 'HTMLTag',
    parse(cx, next, pos) {
      if (next !== 60) return -1;
      const match = rubyAt(cx.text, pos - cx.offset);
      return match ? cx.addElement(cx.elt('Ruby', pos, pos + match[0].length)) : -1;
    },
  }, {
    // Consume each reference before Link and Superscript can merge
    // adjacent markers. Leave definitions and explicit links to Markdown.
    name: 'FootnoteRef', before: 'Link',
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 94) return -1;
      footnote.lastIndex = pos - cx.offset;
      if (!footnote.test(cx.text)) return -1;
      const end = cx.offset + footnote.lastIndex;
      if (cx.char(end) === 58 && /(?:^|\n) {0,3}$/.test(cx.slice(Math.max(cx.offset, pos - 4), pos))) return -1;
      return cx.addElement(cx.elt('FootnoteRef', pos, end));
    },
  }, {
    name: 'CjkAsterisk', before: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== 42) return -1;
      let end = pos + 1;
      while (cx.char(end) === next) end++;
      return delimiter(cx, InlineContext.emphasisAsterisk, pos, end);
    },
  }, {
    name: 'Strikethrough',
    parse(cx, next, pos) {
      if (next !== 126 || cx.char(pos + 1) !== next || cx.char(pos + 2) === next) return -1;
      return delimiter(cx, strike, pos, pos + 2);
    },
  }],
});

export const postMarkdownLanguage = new Language(markdownLanguage.data, parser, [], markdownLanguage.name);

import { calloutColor } from './callouts.mjs';
import { syntaxTree } from '@codemirror/language';
import { Decoration, ViewPlugin } from '@codemirror/view';

const calloutLines = new Map();
function calloutLine(color) {
  if (!calloutLines.has(color)) {
    calloutLines.set(color, Decoration.line({
      class: 'md-callout', attributes: { style: '--callout: var(--color-' + color + ')' },
    }));
  }
  return calloutLines.get(color);
}

const block = Decoration.line({ class: 'md-code-block' });
const inline = Decoration.mark({ class: 'md-code-inline' });
const tags = {
  kbd: Decoration.mark({ class: 'md-key' }),
  mark: Decoration.mark({ class: 'md-highlight' }),
};

function highlight(view) {
  const { doc } = view.state;
  const tree = syntaxTree(view.state);
  const ranges = [];
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({ from, to, enter(node) {
      // Only inspect the opening marker of visible quotes, never the entire block.
      if (node.name === 'Blockquote' && node.from >= from && node.from < to) {
        const color = calloutColor(doc.sliceString(node.from, Math.min(node.to, node.from + 32)));
        if (color) ranges.push(calloutLine(color).range(doc.lineAt(node.from).from));
      }
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
        let line = doc.lineAt(Math.max(from, node.from));
        const end = Math.min(to, node.to);
        while (line.from <= end) {
          ranges.push(block.range(line.from));
          if (line.to >= end) break;
          line = doc.line(line.number + 1);
        }
        return false;
      }
      if (node.name === 'InlineCode') {
        ranges.push(inline.range(node.from, node.to));
        return false;
      }
      if (node.name === 'HTMLBlock') {
        const text = doc.sliceString(node.from, node.to);
        const match = /^<(kbd|mark)>\s*([\s\S]*?)\s*<\/\1>\s*$/.exec(text);
        if (match?.[2]) {
          const start = node.from + text.indexOf(match[2], match[1].length + 2);
          ranges.push(tags[match[1]].range(start, start + match[2].length));
        }
        return false;
      }
      if (node.name !== 'HTMLTag') return;
      const open = doc.sliceString(node.from, node.to);
      if (open !== '<kbd>' && open !== '<mark>') return;
      const name = open.slice(1, -1);
      // Stay within this paragraph or cell. A partial tag must not style the rest of the post.
      for (let end = node.node.nextSibling; end; end = end.nextSibling) {
        if (end.name !== 'HTMLTag') continue;
        const tag = doc.sliceString(end.from, end.to);
        if (tag === open) break;
        if (tag === '</' + name + '>') {
          if (end.from > node.to) ranges.push(tags[name].range(node.to, end.from));
          break;
        }
      }
    } });
  }
  return Decoration.set(ranges, true);
}

export const editorHighlights = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = highlight(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = highlight(update.view);
    }
  }
}, { decorations: plugin => plugin.decorations });

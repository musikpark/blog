import { rubyElement } from './ruby.mjs';
import { postMarkdownLanguage } from './post-markdown.mjs';

function element(tag, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}

// Use the editor's Markdown parser for inline formatting. Never inject HTML,
// load remote media, or navigate away from an unsaved post.
const inlineTags = { StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 's', InlineCode: 'code', Link: 'span' };
// Cells are inline contexts. A leading list marker is literal text here.
const cellParser = postMarkdownLanguage.parser.configure({
  remove: ['BulletList', 'OrderedList', 'ATXHeading', 'Blockquote', 'HTMLBlock',
    'SetextHeading', 'FencedCode', 'HorizontalRule', 'CodeBlock', 'LinkReference', 'Table'],
});
const lineBreak = /^<br\s*\/?>$/i;

export function cellInput(text) {
  if (!/<br/i.test(text)) return text;
  let value = '', pos = 0;
  cellParser.parse(text).iterate({ enter(node) {
    if (node.name === 'HTMLTag' && lineBreak.test(text.slice(node.from, node.to))) {
      value += text.slice(pos, node.from) + '\n';
      pos = node.to;
    }
  } });
  return value + text.slice(pos);
}

export function formatted(text, className) {
  const container = element('div', className);
  function append(parent, node, pos = node.from, stop = null) {
    const limit = stop ?? node.to;
    for (let part = stop ? node.nextSibling : node.firstChild; part && part.from < limit; part = part.nextSibling) {
      parent.append(text.slice(pos, part.from));
      pos = part.to;
      if (/^(EmphasisMark|CodeMark|StrikethroughMark|LinkMark|LinkTitle)$/.test(part.name)) continue;
      if (part.name === 'URL' && node.name === 'Link') continue;
      if (part.name === 'Ruby') {
        parent.append(rubyElement(text.slice(part.from, part.to)));
        continue;
      }
      if (part.name === 'FootnoteRef' && className === 'live-cell') {
        const note = element('span', 'md-note');
        note.textContent = '[' + text.slice(part.from + 2, part.to);
        parent.append(note);
        continue;
      }
      if (part.name === 'Escape') {
        parent.append(text.slice(part.from + 1, part.to));
        continue;
      }
      if (part.name === 'HTMLTag' && lineBreak.test(text.slice(part.from, part.to))) {
        parent.append(element('br'));
        continue;
      }
      const tagName = part.name === 'HTMLTag' && text.slice(part.from, part.to);
      if (tagName === '<kbd>' || ((tagName === '<mark>' || tagName === '<private>') && className === 'live-cell')) {
        const name = tagName.slice(1, -1);
        let end = part.nextSibling;
        while (end && end.from < limit && !(end.name === 'HTMLTag' && text.slice(end.from, end.to) === '</' + name + '>')) end = end.nextSibling;
        if (end && end.from < limit) {
          const wrapper = name === 'private' ? element('span', 'md-private') : element(name);
          append(wrapper, part, part.to, end.from);
          parent.append(wrapper);
          pos = end.to;
          part = end;
          continue;
        }
      }
      const tag = inlineTags[part.name];
      if (tag) {
        const child = element(tag, part.name === 'Link' ? 'live-link' : '');
        append(child, part);
        if (part.name === 'Link') {
          const url = part.getChild('URL');
          if (url) child.title = text.slice(url.from, url.to);
        }
        parent.append(child);
      } else if (part.name === 'Paragraph' || part.name === 'Autolink') append(parent, part);
      else parent.append(text.slice(part.from, part.to));
    }
    parent.append(text.slice(pos, limit));
  }
  if (className === 'live-cell') {
    // Ordinary values need no Markdown parse. Only apply inline syntax to cells.
    if (/[`*_~<\[\\]/.test(text)) {
      const paragraph = cellParser.parse(text).topNode.firstChild;
      if (paragraph?.name === 'Paragraph') {
        append(container, paragraph);
        return container;
      }
    }
    container.textContent = text;
  } else append(container, postMarkdownLanguage.parser.parse(text).topNode);
  return container;
}

function button(label, text) {
  const el = element('button');
  el.type = 'button';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.textContent = text;
  return el;
}

function annotate(parent, visual, props) {
  if (props.caption) parent.append(formatted(props.caption, 'live-caption'));
  if (props.source) {
    const source = element('details', 'live-source');
    const icon = element('summary');
    icon.textContent = 'ⓘ';
    icon.title = '이미지 출처 정보';
    icon.setAttribute('aria-label', icon.title);
    source.append(icon, formatted(props.source, 'live-source-text'));
    visual.append(source);
  }
}

export function renderImages(props, images, measure) {
  const root = element('div', 'live-images');
  root.contentEditable = 'false';
  const group = element('div', 'live-group');
  root.append(group);
  const track = element('div', 'live-track');
  group.append(track);
  const items = images ?? [props];
  const carousel = props.mode === 'carousel';
  const limit = item => item.width || (item.float ? 320 : 640);
  let width = Math.min(...items.map(limit));
  let ratio = 0;
  group.style.setProperty('--item-width', width + 'px');
  group.dataset.align = props.float || props.align || 'left';
  if (props.float) group.dataset.float = props.float;
  if (images) {
    group.dataset.mode = carousel ? 'carousel' : 'mosaic';
    group.dataset.columns = String(props.columns ?? 2);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', props.label || '이미지 모음');
    if (props.source) group.dataset.source = '';
    annotate(group, group, props);
  }
  for (const item of items) {
    const figure = element('figure');
    const visual = element('div', 'live-visual');
    const img = element('img');
    img.alt = item.alt ?? '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.title = '커서 놓기 · 우클릭으로 블록 수정';
    img.onload = () => {
      width = Math.min(width, img.naturalWidth);
      group.style.setProperty('--item-width', width + 'px');
      if (images) {
        ratio = Math.max(ratio, img.naturalWidth / img.naturalHeight);
        group.style.setProperty('--item-ratio', String(ratio));
      }
      measure();
    };
    img.onerror = () => {
      const message = element('div', 'live-missing');
      message.textContent = '이미지를 불러올 수 없습니다 · ' + item.src;
      visual.replaceChildren(message);
      measure();
    };
    img.src = '/api/preview-image/?src=' + encodeURIComponent(item.src.toWellFormed());
    const border = item.border ?? props.border;
    if (border) img.dataset.border = border === true ? 'thin' : border;
    visual.append(img);
    if (item.spoiler) {
      const reveal = button('가려진 이미지 보기', '⚠');
      reveal.className = 'live-spoiler';
      reveal.onclick = () => reveal.remove();
      visual.append(reveal);
    }
    figure.append(visual);
    annotate(figure, visual, item);
    track.append(figure);
  }
  if (carousel && items.length > 1) {
    const controls = element('div', 'live-controls');
    const prev = button('이전 이미지', '‹'), next = button('다음 이미지', '›');
    const update = () => {
      prev.disabled = track.scrollLeft < 1;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
    };
    prev.disabled = true;
    prev.onclick = () => track.scrollBy({ left: -track.clientWidth });
    next.onclick = () => track.scrollBy({ left: track.clientWidth });
    track.onscroll = update;
    controls.append(prev, next);
    group.append(controls);
  }
  return root;
}

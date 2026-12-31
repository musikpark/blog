import { uploadName } from "./image-options.mjs";

// MDX image, video and citation options shared by the editor and preview.
export const borders = [
  ["none", "없음"], ["thin", "얇은 실선"], ["thick", "두꺼운 실선"],
  ["double", "이중선"], ["dashed", "점선"], ["frame", "액자형"]
];

const imageKeys = ["src", "alt", "width", "height", "quality", "border", "spoiler", "download", "caption", "source"];
const singleKeys = [...imageKeys.slice(0, 4), "align", "float", "sizes", "loading", ...imageKeys.slice(4)];
const groupKeys = ["mode", "columns", "label", "border", "download", "caption", "source"];
const videoKeys = ["id", "width", "align", "start", "end", "caption"];
const videoId = /^[\w-]{11}$/;

function seconds(value) {
  if (value == null) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const parts = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!parts || !value) return NaN;
  return Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0);
}

export function videoInput(text) {
  text = text.trim();
  if (videoId.test(text)) return { id: text };
  if (!text.includes("/")) return;
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text); }
  catch { return; }
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  const params = url.searchParams;
  let id;
  if (host === "youtu.be") id = path.slice(1);
  else if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com"].includes(host)) {
    id = path === "/watch" ? params.get("v") : path.match(/^\/(?:embed|shorts|live)\/([\w-]+)$/)?.[1];
  }
  if (!id || !videoId.test(id)) return;
  const start = params.get("start") ?? params.get("t") ?? new URLSearchParams(url.hash.slice(1)).get("t");
  return { id, start: seconds(start), end: seconds(params.get("end")) };
}

function videoError({ id, width, align, start = 0, end }) {
  if (!id || !videoId.test(id)) return "YouTube 동영상 주소 또는 11자리 ID를 입력하세요.";
  if (width !== undefined && (!Number.isSafeInteger(width) || width < 200)) return "너비는 200px 이상의 정수로 입력하세요.";
  if (align !== undefined && !["left", "center", "right"].includes(align)) return "정렬을 확인하세요.";
  if (!Number.isSafeInteger(start) || start < 0 || (end !== undefined && !Number.isSafeInteger(end))) {
    return "시작과 종료는 초 단위 정수로 입력하세요.";
  }
  if (end !== undefined && end <= start) return "종료 시간은 시작 시간보다 뒤여야 합니다.";
  return "";
}

function attributes(props, keys) {
  return keys.filter(key => key in props).map(key => {
    const value = props[key];
    if (value === true) return key;
    const literal = JSON.stringify(value);
    if (typeof value === "string" && !/["\\<>{}\r\n\t]|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(value)) {
      return key + "=" + literal;
    }
    return key + "={" + literal + "}";
  });
}

function formatItem(image) {
  const lines = ["    {"];
  for (const key of imageKeys) {
    if (key in image) lines.push("      " + key + ": " + JSON.stringify(image[key]) + ",");
  }
  return [...lines, "    },"].join("\n");
}

function format(props, items) {
  const lines = [items ? "<ImgCollage" : "<Img"];
  for (const attr of attributes(props, items ? groupKeys : singleKeys)) lines.push("  " + attr);
  if (items) {
    lines.push("  images={[");
    for (const item of items) lines.push(formatItem(item));
    lines.push("  ]}");
  }
  return [...lines, "/>"].join("\n");
}

// Read only literal component props. Never evaluate JavaScript from a note.
function parseMedia(text, start, progress) {
  let pos = start;
  const sources = [];
  function source(value) {
    if (typeof value === 'string' && text.slice(pos - value.length - 1, pos - 1) === value) {
      sources.push({ src: value, from: pos - value.length - 1, to: pos - 1 });
    }
  }
  function take(pattern) {
    pattern.lastIndex = pos;
    const match = pattern.exec(text);
    if (match) {
      pos = pattern.lastIndex;
      if (progress) progress.to = pos;
    }
    return match?.[1] ?? match?.[0];
  }
  function expect(pattern) {
    const value = take(pattern);
    if (value === undefined) throw new SyntaxError("지원하지 않는 이미지 문법");
    return value;
  }
  function stringLiteral() {
    const quoted = expect(/\s*("(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*')/y);
    if (quoted.startsWith('"')) return JSON.parse(quoted);
    const body = quoted.slice(1, -1).replace(/\\.|"/g, token =>
      token === "\\'" ? "'" : token === '"' ? '\\"' : token);
    return JSON.parse('"' + body + '"');
  }
  function literal() {
    const value = take(/\s*(true|false|\d+)\b/y);
    return value ? JSON.parse(value) : stringLiteral();
  }
  function array() {
    const images = [];
    expect(/\s*\[/y);
    while (!take(/\s*\]/y)) {
      expect(/\s*\{/y);
      const image = {};
      while (!take(/\s*\}/y)) {
        const key = expect(/\s*([a-zA-Z]+)\s*:/y);
        if (!imageKeys.includes(key) || key in image) throw new SyntaxError();
        image[key] = literal();
        if (key === "src") source(image[key]);
        if (!take(/\s*,/y)) { expect(/\s*\}/y); break; }
      }
      images.push(image);
      if (!take(/\s*,/y)) { expect(/\s*\]/y); break; }
    }
    if (!images.length) throw new SyntaxError();
    return images;
  }

  const kind = expect(/<(ImgCollage|Img|YouTube)\b/y);
  const collage = kind === "ImgCollage";
  const keys = collage ? groupKeys : kind === "YouTube" ? videoKeys : singleKeys;
  const props = {};
  let images;
  while (!take(/\s*\/>/y)) {
    const key = expect(/\s+([a-zA-Z]+)\b/y);
    if (key === "images" && collage && !images) {
      expect(/\s*=\s*\{/y);
      images = array();
      expect(/\s*\}/y);
      continue;
    }
    if (!keys.includes(key) || key in props) throw new SyntaxError();
    if (!take(/\s*=\s*/y)) props[key] = true;
    else if (take(/\{/y)) {
      props[key] = literal();
      if (key === "src") source(props[key]);
      expect(/\s*\}/y);
    } else {
      const raw = expect(/("[^"]*"|'[^']*')/y).slice(1, -1);
      if (/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(raw)) throw new SyntaxError();
      props[key] = raw;
      if (key === "src") source(raw);
    }
  }
  if (collage && !images) throw new SyntaxError();
  for (const record of [props, ...(images || [])]) {
    if (kind !== "YouTube" && (!collage || record !== props) && !record.src) throw new SyntaxError();
    for (const [key, value] of Object.entries(record)) {
      if (["width", "height", "quality", "columns", "start", "end"].includes(key)) {
        const number = String(value).replace(/^\{(\d+)\}$/, "$1");
        if (!/^\d+$/.test(number) || !Number.isSafeInteger(+number)) throw new SyntaxError();
        record[key] = +number;
      } else if (key === "spoiler" || key === "download") {
        if (typeof value !== "boolean") throw new SyntaxError();
      } else if (key === "border") {
        if (typeof value !== "boolean" && !borders.slice(1).some(([name]) => name === value)) throw new SyntaxError();
      } else if (typeof value !== "string" || /[\r\n]/.test(value)) throw new SyntaxError();
    }
  }
  if (kind === "YouTube" && videoError(props)) throw new SyntaxError();
  if (collage && (("columns" in props && ![2, 3].includes(props.columns)) ||
      ("mode" in props && !["carousel", "mosaic"].includes(props.mode)))) throw new SyntaxError();
  if (("align" in props && !["left", "center", "right"].includes(props.align)) ||
      ("float" in props && !["left", "right"].includes(props.float)) ||
      ("loading" in props && !["lazy", "eager"].includes(props.loading))) throw new SyntaxError();
  return { kind, from: start, to: pos, props, images, sources };
}

// Only standalone components, outside fenced examples (draft bodies exclude frontmatter).
export function* mediaStarts(text, limit = text.length) {
  const pattern = /^([ \t]*)(?:(```+|~~~+).*|<(?:Img(?:Collage)?|YouTube)\b)/gm;
  let fence;
  for (let match; (match = pattern.exec(text)) && match.index <= limit;) {
    const marker = match[2];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && match[0].trim() === marker) fence = null;
    } else if (!fence) {
      yield match.index + match[1].length;
    }
  }
}

export function readBlock(text, from, progress) {
  try {
    const block = parseMedia(text, from, progress);
    const end = text.indexOf("\n", block.to);
    if (text.slice(block.to, end < 0 ? text.length : end).trim()) return;
    block.indent = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
    return block;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

function citationUrl(value) {
  return /^https?:\/\/[^\s<>\\]+$/i.test(value) && URL.canParse(value);
}

// Accept a copied Markdown title or a plain URL without nesting links.
export function citationLink(text) {
  const value = text.trim();
  const link = value.match(/^\[(.+)\]\((https?:\/\/[^\s<>\\]+)\)$/i);
  const url = link?.[2] ?? value;
  if (citationUrl(url)) {
    return { title: link?.[1] ?? "", url };
  }
}

export function formatCitation(values, link = "") {
  let [author, title, journal, info, pages, date, note] = values.map(v => v.trim());
  title = title.replace(/^“(.+)”$|^"(.+)"$|^〈(.*)〉$/, (_, a, b, c) => (a ?? b ?? c).trim());
  const url = link.trim();
  if (url) {
    if (!citationUrl(url)) throw new Error("제목 링크에 http 또는 https 주소를 입력하세요.");
    title = citationLink(title)?.title || title;
    if (!title.trim()) throw new Error("링크에 표시할 제목을 입력하세요.");
    const href = url.replace(/[()|"{}]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
    title = "[" + title + "](" + href + ")";
  }
  journal = journal.replace(/^(\*{1,3})(.+?)\1$/, "$2");
  pages = pages.replace(/^pp?\.\s*/i, "").replace(/\s*[-–—~]\s*/g, "-");
  date = date.replace(/^\((.+)\)$/, "$1");
  const end = s => !s || /[.!?。！？]$/.test(s) ? s : s + ".";
  const publication = journal && "**" + journal + "**";
  const citation = [author, title && "〈" + title + "〉", publication, info,
    pages && "pp. " + pages, date && "(" + date + ")"].filter(Boolean).join(" ");
  return [end(citation), end(note)].filter(Boolean).join(" ");
}

export function mediaAt(text, pos) {
  let start;
  for (const from of mediaStarts(text, pos)) start = from;
  if (start === undefined) return;
  const block = readBlock(text, start);
  if (block && pos <= block.to) return block;
}

export function* mediaBlocks(text) {
  for (const from of mediaStarts(text)) {
    const block = readBlock(text, from);
    if (block) yield block;
    else yield { kind: "invalid", from, to: from + 1 };
  }
}

export function* uploadsIn(text) {
  for (const block of mediaBlocks(text)) {
    if (block.kind === "invalid") continue;
    for (const source of block.sources) {
      if (source.src.startsWith("uploads/") && uploadName.test(source.src.slice(8))) {
        yield { ...source, name: source.src.slice(8) };
      }
    }
  }
}

export function formatVideo(props) {
  const error = videoError(props);
  if (error) throw new Error(error);
  return ["<YouTube", ...attributes(props, videoKeys).map(attr => "  " + attr), "/>"].join("\n");
}

export function formatImages(images, layout, caption, source, options = {}) {
  const shared = { ...options, ...(caption && { caption }), ...(source && { source }) };
  if (layout === "single") {
    return images.map(image => format({ ...image, ...shared })).join("\n\n");
  }
  const group = layout === "carousel" ? { mode: layout } : { columns: Number(layout) };
  return format({ ...group, ...shared }, images);
}

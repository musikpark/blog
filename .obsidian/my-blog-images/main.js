const {
  Plugin, Modal, FuzzySuggestModal, Notice, Menu, PluginSettingTab, Setting,
  MarkdownRenderer, MarkdownRenderChild, editorInfoField, editorLivePreviewField
} = require("obsidian");
const { StateField, Prec } = require("@codemirror/state");
const { ViewPlugin, EditorView, Decoration, WidgetType } = require("@codemirror/view");

const formats = /[.](avif|webp|png|jpe?g|gif|svg)$/;
const borders = [
  ["none", "없음"], ["thin", "얇은 실선"], ["thick", "두꺼운 실선"],
  ["double", "이중선"], ["dashed", "점선"], ["frame", "액자형"]
];

// A vault may contain the project, or just the notes and their attachments.
function imagePath(path) {
  path = path.trim().replace(/^!?\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/, "$1").trim().replace(/\\/g, "/");
  if (/^(?:https?:)?\/\//i.test(path)) return path.replace(/^https?:/i, scheme => scheme.toLowerCase());
  const local = path.match(/(?:^|\/)src\/assets\/(.+)$/);
  if (local) return local[1];
  return path.replace(/^(?:[A-Za-z]:\/.*\/|\.\/)?public\//, "/").replace(/^\.\//, "");
}

class VaultImages extends FuzzySuggestModal {
  constructor(app, choose) {
    super(app);
    this.choose = choose;
    this.setPlaceholder("보관함 이미지 검색");
  }
  getItems() { return this.app.vault.getFiles().filter(file => formats.test(file.name)); }
  getItemText(file) { return file.path; }
  onChooseItem(file) {
    const path = imagePath(file.path);
    this.choose(path !== file.path ? path : file.name);
  }
}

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

function videoInput(text) {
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
    if (typeof value === "string" && !/["\\<>{}\r\n]|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(value)) {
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
    for (const item of items) lines.push(item.text);
    lines.push("  ]}");
  }
  return [...lines, "/>"].join("\n");
}

// Read only literal component props. Never evaluate JavaScript from a note.
function parseMedia(text, start) {
  let pos = start;
  function take(pattern) {
    pattern.lastIndex = pos;
    const match = pattern.exec(text);
    if (match) pos = pattern.lastIndex;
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
      expect(/\s*\}/y);
    } else {
      const raw = expect(/("[^"]*"|'[^']*')/y).slice(1, -1);
      if (/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(raw)) throw new SyntaxError();
      props[key] = raw;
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
  return { kind, from: start, to: pos, raw: text.slice(start, pos), props, images };
}

// Only standalone components, outside frontmatter and fenced examples.
function* mediaStarts(text, limit = text.length) {
  const pattern = /^([ \t]*)(?:(```+|~~~+).*|<(?:Img(?:Collage)?|YouTube)\b)/gm;
  if (/^---\r?\n/.test(text)) {
    const end = text.slice(4).match(/^---[ \t]*\r?$/m);
    if (end) pattern.lastIndex = 4 + end.index + end[0].length;
  }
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

function readBlock(text, from) {
  try {
    const block = parseMedia(text, from);
    const end = text.indexOf("\n", block.to);
    if (text.slice(block.to, end < 0 ? text.length : end).trim()) return;
    block.indent = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
    return block;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

function mediaAt(editor, cursor = editor.getCursor()) {
  const line = editor.getLine(cursor.line);
  if (!/^\s*(?:<(?:Img(?:Collage)?|YouTube)\b|\/>|[a-zA-Z]+\s*[=:]|(?:spoiler|download|border)\b|[{}\]])/.test(line)) return;
  const offset = editor.posToOffset(cursor);
  const text = editor.getValue();
  let start;
  for (const from of mediaStarts(text, offset)) start = from;
  if (start === undefined) return;
  const block = readBlock(text, start);
  if (block && offset <= block.to) return block;
}

function populate(fields, props) {
  for (const [key, value] of Object.entries(props)) {
    const input = fields[key];
    if (input.type === "checkbox") {
      input.checked = key === "download" ? !value : value;
    } else {
      let selected = String(value);
      if (key === "border" && typeof value === "boolean") selected = value ? "thin" : "none";
      if (key === "download") selected = value ? "yes" : "no";
      if ((key === "border" && selected === "none" && fields.download.type === "checkbox") ||
          (key === "align" && value === "left") || (key === "loading" && value === "lazy") ||
          (key === "mode" && value === "mosaic") || (key === "columns" && value === 2)) selected = "";
      input.value = selected;
      if (input.value !== selected) throw new Error("인식하지 못한 속성: " + key);
    }
  }
}

function readOptions(fields) {
  const props = {};
  for (const [key, input] of Object.entries(fields)) {
    // The normalized path already determines which size fields are active.
    if (key === "src" || input.disabled) continue;
    const value = input.value.trim();
    if (input.type === "checkbox") {
      if (input.checked) props[key] = key !== "download";
    } else if (!value) {
      continue;
    } else if (input.type === "number" || key === "columns") {
      props[key] = Number(value);
    } else if (key === "border") {
      props.border = value === "none" ? false : value === "thin" ? true : value;
    } else if (key === "download") {
      props.download = value === "yes";
    } else {
      props[key] = value;
    }
  }
  return props;
}

function row(parent, label) {
  const el = parent.createEl("label", { cls: "mbi-row" });
  el.createSpan({ text: label });
  return el;
}

function field(parent, label, placeholder, type = "text") {
  const input = row(parent, label).createEl("input", { type, placeholder, attr: { autocomplete: "off" } });
  if (type === "number") input.min = "1";
  return input;
}

function select(parent, label, choices) {
  const el = row(parent, label).createEl("select", { cls: "dropdown" });
  for (const [value, text] of choices) el.createEl("option", { text, attr: { value } });
  return el;
}

function button(parent, text, action) {
  const el = parent.createEl("button", { text, type: "button" });
  el.onclick = action;
  return el;
}

function annotations(parent, fields, common = false) {
  const prefix = common ? "공통 " : "";
  fields.caption = field(parent, prefix + "캡션", "이미지 아래에 표시할 설명");
  fields.source = field(parent, prefix + "출처", "[출처 이름](https://…) 또는 설명");
}

function appearance(parent, fields, item = false) {
  const first = item ? ["", "모음 설정 따르기"] : ["", "없음"];
  fields.border = select(parent, "테두리", [first, ...borders.slice(item ? 0 : 1)]);
  fields.download = item
    ? select(parent, "다운로드", [["", "모음 설정 따르기"], ["no", "제외"], ["yes", "포함"]])
    : field(parent, "다운로드 제외", "", "checkbox");
}

function formatCitation(values) {
  let [author, title, journal, info, pages, date, note] = values.map(v => v.trim());
  title = title.replace(/^“(.+)”$|^"(.+)"$|^〈(.*)〉$/, (_, a, b, c) => (a ?? b ?? c).trim());
  journal = journal.replace(/^(\*{1,3})(.+?)\1$/, "$2");
  pages = pages.replace(/^pp?\.\s*/i, "").replace(/\s*[-–—~]\s*/g, "-");
  date = date.replace(/^\((.+)\)$/, "$1");
  const end = s => !s || /[.!?。！？]$/.test(s) ? s : s + ".";
  const publication = journal && "**" + journal + "**";
  const citation = [author, title && "〈" + title + "〉", publication, info,
    pages && "pp. " + pages, date && "(" + date + ")"].filter(Boolean).join(" ");
  return [end(citation), end(note)].filter(Boolean).join(" ");
}

class InsertModal extends Modal {
  constructor(app, editor) {
    super(app);
    this.editor = editor;
  }

  createForm(title) {
    this.titleEl.setText(title);
    this.modalEl.addClass("mbi-modal");
    return this.contentEl.createEl("form", { cls: "mbi-form" });
  }

  actions(form) {
    this.preview = form.createEl("pre", { cls: "mbi-preview" });
    this.message = form.createDiv({ cls: "mbi-message", attr: { role: "status" } });
    const actions = form.createDiv({ cls: "mbi-actions" });
    button(actions, "취소", () => this.close());
    this.submit = actions.createEl("button", { type: "submit", text: this.block ? "수정" : "삽입", cls: "mod-cta" });
    form.oninput = event => this.refresh(event.target.closest(".mbi-item"));
    form.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        form.requestSubmit();
      } else if (event.target.matches("input:not([type=checkbox])")) {
        event.preventDefault();
        const inputs = [...form.querySelectorAll("input:not([type=checkbox])")].filter(el => el.getClientRects().length);
        const next = inputs[inputs.indexOf(event.target) + 1];
        if (next) next.focus();
        else form.requestSubmit();
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      const text = this.refresh();
      if (!text || this.insert(text) === false) return;
      this.close();
      this.editor.focus();
    };
    this.refresh();
  }

  onClose() { this.contentEl.empty(); }
}

class CitationModal extends InsertModal {
  onOpen() {
    const form = this.createForm("인용 삽입");
    this.inputs = [
      ["작성자", "김하늘"], ["제목", "도시의 기억"], ["게재지", "문화연구"],
      ["추가정보", "제12권 제3호"], ["쪽수", "15-28"], ["날짜", "YYYY-MM-DD"],
      ["기타설명", "인터뷰 자료 참고"]
    ].map(([label, hint]) => field(form, label, hint));
    this.actions(form);
    this.inputs[0].focus();
  }

  refresh() {
    const text = formatCitation(this.inputs.map(input => input.value));
    this.preview.setText(text || "입력하면 여기에 마크다운 원문이 표시됩니다. 빈 항목은 생략됩니다.");
    this.submit.disabled = !text;
    return text;
  }

  insert(text) {
    const pos = this.editor.getCursor("to");
    this.editor.replaceRange(text, pos);
    this.editor.setCursor({ line: pos.line, ch: pos.ch + text.length });
  }
}

class MediaModal extends InsertModal {
  constructor(app, editor, kind, block) {
    super(app, editor);
    this.video = kind === "YouTube";
    this.collage = kind === "ImgCollage";
    this.block = block;
    this.items = [];
    this.group = {};
  }

  onOpen() {
    const title = this.video ? "YouTube 동영상" : this.collage ? "이미지 모음" : "이미지";
    const form = this.createForm(title + (this.block ? " 수정" : " 삽입"));
    if (this.video) this.videoFields(form);
    else if (!this.imageFields(form)) return;
    this.actions(form);
    (this.video ? this.group.id : this.items[0].fields.src).focus();
  }

  videoFields(form) {
    const fields = this.group;
    fields.id = field(form, "주소 또는 ID", "YouTube 공유 주소 또는 동영상 ID");
    fields.width = field(form, "너비", "기본 640 (px)", "number");
    fields.width.min = "200";
    fields.align = select(form, "정렬", [["", "왼쪽"], ["center", "가운데"], ["right", "오른쪽"]]);
    fields.start = field(form, "시작", "처음부터 (초)", "number");
    fields.start.min = "0";
    fields.end = field(form, "종료", "영상 끝까지 (초)", "number");
    fields.caption = field(form, "캡션", "동영상 아래에 표시할 설명");
    if (this.block) populate(fields, this.block.props);
    fields.id.oninput = () => {
      const video = videoInput(fields.id.value);
      if (!video || video.id === fields.id.value.trim()) return;
      for (const key of ["start", "end"]) {
        fields[key].value = Number.isSafeInteger(video[key]) ? String(video[key]) : "";
      }
    };
  }

  imageFields(form) {
    if (this.collage) {
      const group = this.group;
      group.mode = select(form, "배치", [["", "모자이크"], ["carousel", "가로 넘기기"]]);
      group.columns = select(form, "열 수", [["", "2열"], ["3", "3열"]]);
      annotations(form, group, true);
      const more = form.createEl("details");
      more.createEl("summary", { text: "모음 설정" });
      group.label = field(more, "모음 이름", "화면 낭독기용 이름");
      appearance(more, group);
    }

    this.list = form.createDiv({ cls: "mbi-list" });
    if (this.block) {
      try {
        if (this.collage) populate(this.group, this.block.props);
        for (const image of this.block.images || [this.block.props]) {
          const item = this.addImage();
          item.localHeight = image.height && !/^(?:https?:\/\/|\/)/.test(imagePath(image.src));
          populate(item.fields, image);
        }
      } catch (error) {
        new Notice("이 이미지의 설정을 불러올 수 없습니다. " + error.message);
        this.close();
        return false;
      }
    } else {
      this.addImage();
      if (this.collage) this.addImage();
    }
    if (this.collage) {
      button(form, "＋ 이미지 추가", () => {
        const item = this.addImage();
        this.refresh();
        item.fields.src.focus();
      });
    }

    return true;
  }

  insert(text) {
    if (this.block) {
      const { from, to, raw, indent } = this.block;
      const start = this.editor.offsetToPos(from);
      const end = this.editor.offsetToPos(to);
      if (this.editor.getRange(start, end) !== raw) {
        new Notice("편집 중 원문이 변경되었습니다. 창을 닫고 다시 열어 주세요.");
        return false;
      }
      const replacement = text.replace(/\n/g, "\n" + indent);
      this.editor.replaceRange(replacement, start, end);
      this.editor.setCursor(this.editor.offsetToPos(from + replacement.length));
      return;
    }
    const pos = this.editor.getCursor("to");
    const before = this.editor.getLine(pos.line).slice(0, pos.ch);
    const after = this.editor.getLine(pos.line).slice(pos.ch);
    // MDX components are block elements. Keep surrounding prose intact.
    const block = (before.trim() ? "\n\n" : "") + text + (after.trim() ? "\n\n" : "");
    const end = this.editor.posToOffset(pos) + block.length;
    this.editor.replaceRange(block, pos);
    this.editor.setCursor(this.editor.offsetToPos(end));
  }

  addImage() {
    const box = this.list.createDiv({ cls: "mbi-item" });
    const fields = {};
    const item = { box, fields };
    this.items.push(item);
    if (this.collage) {
      const bar = box.createDiv({ cls: "mbi-bar" });
      item.title = bar.createEl("strong");
      item.up = button(bar, "위로", () => this.move(item, -1));
      item.down = button(bar, "아래로", () => this.move(item, 1));
      item.remove = button(bar, "삭제", () => {
        this.items.splice(this.items.indexOf(item), 1);
        box.remove();
        this.refresh();
      });
    }
    const path = box.createDiv({ cls: "mbi-path" });
    fields.src = field(path, "이미지 경로", "파일명, ![[사진.jpg]] 또는 URL");
    button(path, "찾기", () => new VaultImages(this.app, value => {
      fields.src.value = value;
      this.refresh(box);
      fields.alt.focus();
    }).open());
    fields.alt = field(box, "대체 텍스트", "이미지의 내용을 짧게 설명");
    if (!this.collage) {
      annotations(box, fields);
      fields.align = select(box, "정렬", [["", "왼쪽"], ["center", "가운데"], ["right", "오른쪽"]]);
      appearance(box, fields);
    }
    fields.width = field(box, "너비", "자동 (px)", "number");
    fields.height = field(box, "높이", "원본 높이 (px)", "number");
    const more = box.createEl("details");
    more.createEl("summary", { text: this.collage ? "개별 캡션 · 출처 · 설정" : "추가 설정" });
    if (this.collage) {
      annotations(more, fields);
      appearance(more, fields, true);
    }
    fields.quality = field(more, "변환 품질", "기본 60", "number");
    fields.quality.max = "100";
    fields.spoiler = field(more, "스포일러", "", "checkbox");
    if (!this.collage) {
      fields.float = select(more, "글 감싸기", [["", "사용 안 함"], ["left", "왼쪽 배치"], ["right", "오른쪽 배치"]]);
      fields.loading = select(more, "불러오기", [["", "지연 로딩"], ["eager", "즉시 로딩"]]);
      fields.sizes = field(more, "sizes", "(min-width: 664px) 640px, 100vw");
    }
    return item;
  }

  move(item, by) {
    const index = this.items.indexOf(item);
    const other = this.items[index + by];
    if (!other) return;
    if (by < 0) other.box.before(item.box);
    else other.box.after(item.box);
    this.items[index] = other;
    this.items[index + by] = item;
    this.refresh();
  }

  refresh(changedBox) {
    if (this.video) {
      const props = readOptions(this.group);
      const video = videoInput(props.id || "");
      if (video) props.id = video.id;
      else delete props.id;
      const invalidTime = [video?.start, video?.end].some(t => t !== undefined && !Number.isSafeInteger(t));
      if (invalidTime) return this.showPreview("", "주소에 포함된 재생 시간을 확인하세요.");
      if (props.start === 0) delete props.start;
      const error = videoError(props) || (["width", "start", "end"].some(key => !this.group[key].validity.valid)
        ? "너비와 시간을 정수로 입력하세요." : "");
      const lines = attributes(props, videoKeys).map(attr => "  " + attr);
      return this.showPreview(["<YouTube", ...lines, "/>"].join("\n"), error);
    }
    const full = changedBox === undefined;
    if (this.collage && !changedBox) {
      const columns = this.group.columns;
      columns.disabled = columns.parentElement.hidden = !!this.group.mode.value;
      this.groupProps = readOptions(this.group);
    }
    for (const [index, item] of this.items.entries()) {
      if (!full && item.box !== changedBox) continue;
      if (this.collage && full) {
        item.title.setText("이미지 " + (index + 1));
        item.up.disabled = index === 0;
        item.down.disabled = index === this.items.length - 1;
        item.remove.disabled = this.items.length === 1;
      }
      const { fields } = item;
      const src = imagePath(fields.src.value);
      const external = /^(?:https?:\/\/|\/)/.test(src);
      const hideHeight = !external && !item.localHeight;
      if (fields.height.disabled !== hideHeight) fields.height.disabled = fields.height.parentElement.hidden = hideHeight;
      const image = readOptions(fields);
      image.src = src;
      item.text = this.collage ? formatItem(image) : format(image);
      const label = this.collage ? "이미지 " + (index + 1) : "이미지";
      item.error = "";
      if (!image.src) item.error = label + " 경로를 입력하세요.";
      else if (external && (!image.width || !image.height)) item.error = label + "의 원본 너비와 높이를 입력하세요.";
      else if (!external && (/^[a-z]+:/i.test(image.src) || !formats.test(image.src))) item.error = label + "의 파일명 또는 src/assets 기준 경로를 확인하세요.";
      else if (![fields.width, fields.height, fields.quality].every(input => input.validity.valid)) {
        item.error = label + "의 크기는 양의 정수, 품질은 1~100으로 입력하세요.";
      }
    }
    const error = this.items.find(item => item.error)?.error || "";
    const text = this.collage ? format(this.groupProps, this.items) : this.items[0].text;
    return this.showPreview(text, error);
  }

  showPreview(text, error) {
    if (this.lastText !== text) this.preview.setText(text);
    if (this.lastError !== error) {
      this.message.setText(error);
      this.submit.disabled = !!error;
    }
    this.lastText = text;
    this.lastError = error;
    return error ? "" : text;
  }

}

function editMenu(menu, app, editor, block) {
  const title = block.kind === "YouTube" ? "YouTube 동영상 수정" : block.images ? "이미지 모음 수정" : "이미지 수정";
  menu.addItem(item => item.setTitle(title)
    .setIcon("pencil").onClick(() => new MediaModal(app, editor, block.kind, block).open()));
}

// The same renderer serves Live Preview and Reading view. Only load vault files.
function renderFigure(app, root, block, sourcePath, child, measure = () => {}) {
  const { props, images } = block;
  const doc = root.ownerDocument;
  function add(parent, tag, cls, text) {
    const el = doc.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function caption(parent, text) {
    if (!text) return;
    const el = add(parent, "div", "mbi-caption");
    MarkdownRenderer.render(app, text, el, sourcePath, child)
      .catch(() => { el.textContent = text; }).finally(measure);
  }
  root.classList.add("mbi-figure");
  if (block.kind === "YouTube") {
    root.dataset.align = props.align || "left";
    root.style.maxWidth = (props.width || 640) + "px";
    const visual = add(root, "div", "mbi-visual mbi-video");
    const link = add(visual, "a", "mbi-video-link", "▶ YouTube");
    const params = new URLSearchParams({ v: props.id });
    if (props.start) params.set("t", props.start + "s");
    link.href = "https://www.youtube.com/watch?" + params;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    link.title = "YouTube에서 열기";
    const times = props.start || props.end ? " · " + (props.start || 0) + "초 – " + (props.end ? props.end + "초" : "끝") : "";
    add(visual, "span", "mbi-video-id", props.id + times);
    caption(root, props.caption);
    return;
  }
  const grid = add(root, "div", "mbi-grid");
  if (images) {
    grid.classList.add(props.mode === "carousel" ? "mbi-car" : props.columns === 3 ? "mbi-three" : "mbi-two");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", props.label || "이미지 모음");
    if (props.mode === "carousel") grid.tabIndex = 0;
  } else {
    root.dataset.align = props.float || props.align || "left";
    root.style.maxWidth = (props.width || (props.float ? 320 : 640)) + "px";
  }

  for (const image of images || [props]) {
    const cell = add(grid, "div", "mbi-cell");
    const visual = add(cell, "div", "mbi-visual");
    const border = image.border ?? props.border;
    if (border) visual.dataset.border = border === true ? "thin" : border;
    const src = imagePath(image.src);
    function show() {
      const remote = /^(?:https?:)?\/\//i.test(src);
      const path = src.startsWith("/") ? "public" + src : "src/assets/" + src;
      const find = name => app.vault.getAbstractFileByPath(name) || app.metadataCache.getFirstLinkpathDest(name, sourcePath);
      const file = !remote && (find(path) || find(src) || find(src.split("/").pop()));
      const missing = () => {
        visual.replaceChildren();
        add(visual, "span", "mbi-missing", src);
        measure();
      };
      if (!file || !formats.test(file.name)) return missing();
      const img = add(visual, "img", "mbi-img");
      img.alt = image.alt || "";
      img.loading = "lazy";
      img.decoding = "async";
      img.onload = () => {
        if (!images && img.naturalWidth) {
          root.style.maxWidth = Math.min(img.naturalWidth, image.width || (image.float ? 320 : 640)) + "px";
        }
        measure();
      };
      img.onerror = missing;
      if (images && image.width) visual.style.width = image.width + "px";
      img.src = app.vault.getResourcePath(file);
    }
    if (image.spoiler) {
      const reveal = add(visual, "button", "mbi-reveal", "가려진 이미지 보기");
      reveal.type = "button";
      reveal.onclick = event => {
        event.stopPropagation();
        reveal.remove();
        show();
      };
    } else show();
    caption(cell, image.caption);
  }
  if (images) caption(root, props.caption);
}

class ImageWidget extends WidgetType {
  constructor(app, block, path) {
    super();
    this.app = app;
    this.block = block;
    this.path = path;
  }
  eq(other) { return this.block.raw === other.block.raw && this.path === other.path; }
  toDOM(view) {
    const root = view.dom.ownerDocument.createElement("div");
    const child = new MarkdownRenderChild(root);
    root.mbiChild = child;
    child.load();
    renderFigure(this.app, root, this.block, this.path, child, () => {
      if (root.isConnected) view.requestMeasure();
    });
    root.onclick = event => {
      if (event.target.closest("a, button, .mbi-caption") || !event.target.closest(".mbi-visual")) return;
      const from = view.posAtDOM(root);
      view.dispatch({ selection: { anchor: from + 1 }, scrollIntoView: true });
      view.focus();
    };
    return root;
  }
  destroy(root) { root.mbiChild.unload(); }
}

// Inspect only edited lines for changes that could alter parsing beyond them.
function structureChanged(doc, from, to) {
  const first = doc.lineAt(from);
  const last = doc.lineAt(to);
  const text = first.number === last.number ? first.text : doc.sliceString(first.from, last.to);
  return /^(?:---[ \t]*$|[ \t]*(?:```|~~~|<(?:Img(?:Collage)?|YouTube)\b))/m.test(text);
}

function canMap(tr, previous) {
  let safe = true;
  tr.changes.iterChangedRanges((from, to, start, end) => {
    if (!safe) return;
    // An incomplete component may become valid on a later line.
    if (to >= previous.incomplete ||
        structureChanged(tr.startState.doc, from, to) || structureChanged(tr.newDoc, start, end)) {
      safe = false;
      return;
    }
    const doc = tr.startState.doc;
    previous.all.between(doc.lineAt(from).from, doc.lineAt(to).to, () => {
      safe = false;
      return false;
    });
  });
  return safe;
}

// CodeMirror maps the existing ranges without reading the entire note on each keystroke.
function previewField(app) {
  function scan(state, path, tr, previous) {
    const text = state.doc.toString();
    const cached = new Map();
    if (previous?.path === path && tr?.docChanged) {
      const oldDoc = tr.startState.doc;
      previous.all.between(0, oldDoc.length, (from, to, decoration) => {
        if (!tr.changes.touchesRange(from, oldDoc.lineAt(to).to)) {
          cached.set(tr.changes.mapPos(from, 1), decoration);
        }
      });
    }
    const ranges = [];
    let incomplete = Infinity;
    for (const from of mediaStarts(text)) {
      let decoration = cached.get(from);
      if (!decoration) {
        const parsed = readBlock(text, from);
        if (!parsed) {
          incomplete = Math.min(incomplete, from);
          continue;
        }
        // V8 substring views can otherwise keep a full historical note per widget.
        const widget = new ImageWidget(app, structuredClone(parsed), path);
        decoration = Decoration.replace({ widget, block: true });
      }
      ranges.push(decoration.range(from, from + decoration.spec.widget.block.raw.length));
    }
    return { path, all: Decoration.set(ranges), incomplete };
  }

  function build(state, previous, tr) {
    if (!state.field(editorLivePreviewField, false)) return null;
    const path = state.field(editorInfoField, false)?.file?.path || "";
    let index = previous;
    if (!previous || previous.path !== path || (tr.docChanged && !canMap(tr, previous))) {
      index = scan(state, path, tr, previous);
    } else if (tr.docChanged) {
      const incomplete = previous.incomplete === Infinity ? Infinity : tr.changes.mapPos(previous.incomplete);
      index = { path, all: previous.all.map(tr.changes), incomplete };
    }
    // Only hide decorations under a cursor or selection, keeping the full index intact.
    let decorations = index.all;
    for (const { from, to } of state.selection.ranges) {
      let hit = false;
      decorations.between(from, to, () => { hit = true; return false; });
      if (hit) decorations = decorations.update({ filterFrom: from, filterTo: to, filter: () => false });
    }
    return { path, all: index.all, incomplete: index.incomplete, decorations };
  }
  return StateField.define({
    create: state => build(state),
    update(value, tr) {
      if (!tr.state.field(editorLivePreviewField, false)) return null;
      if (!value || tr.docChanged || tr.selection || tr.reconfigured) return build(tr.state, value, tr);
      return value;
    },
    provide: field => EditorView.decorations.from(field, value => value?.decorations ?? Decoration.none)
  });
}

// Some hosts return a whole document for each section. Reuse just one line
// index during the render pass and release it even if the note stays open.
function sectionReader() {
  let cache;
  return ({ text, lineStart, lineEnd }) => {
    if (cache?.text !== text) {
      if (!text.includes("<Img") && !text.includes("<YouTube")) return "";
      const starts = [0];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
      if (starts.length <= lineEnd - lineStart + 1) return text.trim();
      if (!cache) setTimeout(() => { cache = undefined; }, 0);
      cache = { text, starts };
    }
    const { starts } = cache;
    if (starts.length <= lineEnd - lineStart + 1) return text.trim();
    return text.slice(starts[lineStart] ?? text.length, starts[lineEnd + 1]).trim();
  };
}

function readingPreview(app, el, ctx, readSection) {
  if (el.closest(".mbi-figure") || el.querySelector(".mbi-figure, pre")) return;
  const section = ctx.getSectionInfo(el);
  if (!section) return;
  // Replace only sections made up entirely of media components.
  const source = readSection(section);
  if (!source.startsWith("<Img") && !source.startsWith("<YouTube")) return;
  const blocks = [];
  let end = 0;
  for (const from of mediaStarts(source)) {
    const block = readBlock(source, from);
    if (!block || source.slice(end, from).trim()) return;
    blocks.push(structuredClone(block));
    end = block.to;
  }
  if (!blocks.length || source.slice(end).trim()) return;
  el.replaceChildren();
  for (const block of blocks) {
    const root = el.ownerDocument.createElement("div");
    el.append(root);
    const child = new MarkdownRenderChild(root);
    ctx.addChild(child);
    renderFigure(app, root, block, ctx.sourcePath, child);
  }
}

class PreviewSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("블로그 미디어 미리보기")
      .setDesc("실시간 미리보기와 읽기 보기에서 이미지, YouTube 링크와 캡션을 표시합니다. 끄더라도 삽입과 수정은 사용할 수 있습니다.")
      .addToggle(toggle => toggle.setValue(plugin.preview).onChange(async enabled => {
        plugin.preview = enabled;
        plugin.previewExtensions.length = 0;
        if (enabled) plugin.previewExtensions.push(Prec.highest(previewField(plugin.app)));
        plugin.app.workspace.updateOptions();
        for (const { view } of plugin.app.workspace.getLeavesOfType("markdown")) {
          if (view.getMode?.() === "preview") view.previewMode?.rerender(true);
        }
        await plugin.saveData({ preview: enabled });
      }));
  }
}

// Live Preview can display an HTML widget without moving the text cursor.
function livePreviewMenu(app, targets) {
  return ViewPlugin.define(view => {
    const onContextMenu = event => {
      if (!view.state.field(editorLivePreviewField, false)) return;
      const editor = view.state.field(editorInfoField, false)?.editor;
      const target = event.target;
      if (!editor || !view.contentDOM.contains(target) || target.closest?.(".cm-content") !== view.contentDOM) return;
      if (event.clientX === 0 && event.clientY === 0 && event.button !== 2) return;

      const widget = target.closest(".mbi-figure") || target.closest("img, [contenteditable=false], .cm-html-embed");
      const offset = widget && view.contentDOM.contains(widget)
        ? view.posAtDOM(widget)
        : view.posAtCoords({ x: event.clientX, y: event.clientY });
      const block = offset == null ? null : mediaAt(editor, editor.offsetToPos(offset));
      if (widget && block) {
        // Rendered widgets may consume the event before Obsidian's editor-menu.
        event.preventDefault();
        event.stopPropagation();
        const menu = new Menu();
        editMenu(menu, app, editor, block);
        menu.showAtMouseEvent(event);
        return;
      }

      // Keep the standard text menu, including when the click missed an image.
      const clicked = { block };
      targets.set(editor, clicked);
      setTimeout(() => {
        if (targets.get(editor) === clicked) targets.delete(editor);
      }, 0);
    };
    view.dom.addEventListener("contextmenu", onContextMenu, true);
    return { destroy: () => view.dom.removeEventListener("contextmenu", onContextMenu, true) };
  });
}

module.exports = class BlogImages extends Plugin {
  async onload() {
    this.preview = (await this.loadData())?.preview !== false;
    this.previewExtensions = this.preview ? [Prec.highest(previewField(this.app))] : [];
    this.registerEditorExtension(this.previewExtensions);
    const readSection = sectionReader();
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (this.preview) readingPreview(this.app, el, ctx, readSection);
    });
    this.addSettingTab(new PreviewSettings(this.app, this));
    const targets = new WeakMap();
    this.registerEditorExtension(livePreviewMenu(this.app, targets));
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor) => {
      const block = targets.has(editor) ? targets.get(editor).block : mediaAt(editor);
      targets.delete(editor);
      if (block) editMenu(menu, this.app, editor, block);
    }));
    this.addCommand({
      id: "edit-image", name: "현재 이미지·모음·YouTube 수정",
      editorCallback: editor => {
        const block = mediaAt(editor);
        if (block) new MediaModal(this.app, editor, block.kind, block).open();
        else new Notice("편집할 수 있는 Img, ImgCollage 또는 YouTube 안에 커서를 놓아 주세요.");
      }
    });
    for (const [id, name, kind] of [
      ["insert-img", "이미지 삽입 (Img)", "Img"],
      ["insert-img-collage", "이미지 모음 삽입 (ImgCollage)", "ImgCollage"],
      ["insert-youtube", "YouTube 동영상 삽입", "YouTube"]
    ]) {
      this.addCommand({ id, name, editorCallback: editor => new MediaModal(this.app, editor, kind).open() });
    }
    this.addCommand({
      id: "insert-citation", name: "인용 삽입",
      editorCallback: editor => new CitationModal(this.app, editor).open()
    });
  }
};

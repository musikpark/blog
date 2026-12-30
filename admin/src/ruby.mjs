// One plain-text reading per base. Recognize only this compact form so
// hand-written HTML with nested formatting stays editable as source.
const pattern = /<ruby>([^<\r\n]+)<rt>([^<\r\n]+)<\/rt><\/ruby>/y;
export function rubyAt(text, offset = 0) {
  pattern.lastIndex = offset;
  return pattern.exec(text);
}

function escapeText(value) {
  // Keep punctuation literal in both MDX and Markdown table cells.
  return value.replace(/[&<>{}\[\]\\|_*~\x60^$]/g, ch => '&#' + ch.charCodeAt(0) + ';');
}

function decodeText(value) {
  return value.replace(/&#(\d{1,7});|&(amp|lt|gt|quot|apos);/g, (raw, number, name) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name];
    const n = Number(number);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : raw;
  });
}

export function rubySource(base, reading) {
  const text = escapeText(base.trim());
  return reading.trim() ? '<ruby>' + text + '<rt>' + escapeText(reading.trim()) + '</rt></ruby>' : text;
}

export function rubyParts(raw) {
  const match = rubyAt(raw);
  return { base: decodeText(match[1]), reading: decodeText(match[2]) };
}

export function rubyElement(raw) {
  const { base, reading } = rubyParts(raw);
  const ruby = document.createElement('ruby');
  const rt = document.createElement('rt');
  ruby.textContent = base;
  rt.textContent = reading;
  ruby.append(rt);
  return ruby;
}

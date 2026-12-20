import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, isSeq, isMap } from 'yaml';
import { z } from 'astro/zod';
import { quoteSchema } from '../../../src/lib/quotes.mjs';
import { contentRoot } from '../../paths.mjs';
import { DraftError } from './library.mjs';

const path = join(contentRoot, 'quotes', 'quotes.yaml');
const text = z.string().trim().optional();
const fields = quoteSchema.extend({
  translations: z.object({ ko: text, ja: text, en: text }).optional(),
  tags: z.array(z.string().trim().min(1)).optional(),
  notes: text,
});
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const index = z.number().int().nonnegative();
export const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), revision, index: index.nullable(), quote: fields }),
  z.object({ action: z.literal('delete'), revision, index }),
]);

function readSource() {
  if (!lstatSync(path).isFile()) throw new DraftError('명언 파일을 확인하세요.');
  return readFileSync(path, 'utf8');
}

function decode(source) {
  const doc = parseDocument(source);
  if (doc.errors.length || doc.warnings.length) throw new DraftError('명언 YAML 문법을 확인하세요.');
  if (doc.contents === null) doc.contents = doc.createNode([]);
  if (!isSeq(doc.contents) || !doc.contents.items.every(item => isMap(item))) {
    throw new DraftError('명언은 목록 형식으로 작성하세요.');
  }
  const entries = z.array(fields).safeParse(doc.toJS({ maxAliasCount: 0 }));
  if (!entries.success) throw new DraftError('명언의 원문과 출처, 번역문 형식을 확인하세요.');
  return { doc, entries: entries.data, revision: createHash('sha256').update(source).digest('hex') };
}

export function listQuotes() {
  const { entries, revision } = decode(readSource());
  return { entries, revision };
}

// Edit known fields in the YAML tree, keeping other keys, comments and scalar styles.
function update(doc, i, quote) {
  const put = (keys, value) => {
    const at = [i, ...keys];
    if (value) doc.setIn(at, value);
    else if (doc.hasIn(at)) doc.deleteIn(at);
  };
  put(['original'], quote.original);
  for (const [key, keys] of [['translations', ['ko', 'ja', 'en']], ['source', ['type', 'title', 'location', 'url']]]) {
    for (const name of keys) put([key, name], quote[key]?.[name]);
    if (doc.getIn([i, key])?.items?.length === 0) doc.deleteIn([i, key]);
  }
  for (const key of ['speaker', 'description', 'notes', 'private']) put([key], quote[key]);
  const tags = [...new Set(quote.tags)];
  if (tags.some(tag => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) {
    throw new DraftError('태그는 영문 소문자, 숫자와 단어 사이의 하이픈으로 작성하세요.');
  }
  const node = doc.createNode(tags);
  node.flow = true;
  put(['tags'], tags.length ? node : null);
}

export function changeQuote(change) {
  const source = readSource();
  const { doc, entries, revision } = decode(source);
  const i = change.index ?? entries.length;
  if (change.revision !== revision || (change.index !== null && !entries[i])) {
    throw new DraftError('명언 파일이 변경됐습니다. 입력한 내용을 복사한 뒤 페이지를 새로 고치세요.', 409);
  }
  if (change.action === 'delete') {
    doc.delete(i);
  } else {
    const normalize = value => value.normalize('NFC').replace(/\s+/g, ' ');
    if (entries.some((entry, n) => n !== i && normalize(entry.original) === normalize(change.quote.original))) {
      throw new DraftError('같은 원문이 이미 있습니다. 목록에서 검색해 보세요.', 409);
    }
    if (change.index === null) {
      const item = doc.createNode({});
      item.spaceBefore = i > 0;
      doc.add(item);
    }
    update(doc, i, change.quote);
  }
  const next = doc.toString({ lineWidth: 0 });
  decode(next);
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, next, { flag: 'wx', mode: 0o600, flush: true });
    if (readSource() !== source) throw new DraftError('파일이 변경됐습니다. 새로 고침 후 다시 시도하세요.', 409);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
  return { saved: true };
}

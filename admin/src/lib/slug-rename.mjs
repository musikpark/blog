import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { isScalar, parse, parseDocument } from 'yaml';
import { orderedCategories } from '../post-categories.mjs';
import { documents, kinds } from './inventory.mjs';
import {
  DraftError, documentRevision, frontmatter, galleryFiles, postSlug, postVersion, renamedDocuments, splitDocument,
} from './library.mjs';
import { renameLinks, renameUrl, routes } from './slug-links.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const conflict = () => new DraftError('검토 이후 문서나 발행 상태가 변경됐습니다. 다시 확인하세요.', 409);
const duplicate = () => new DraftError('이미 사용 중인 슬러그입니다. 초안과 휴지통도 확인하세요.', 409);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Replace scalar spans only. Keep dates, comments, key order and line endings.
export function editYaml(yaml, replacements) {
  if (!replacements.length) return yaml;
  const doc = parseDocument(yaml);
  const edits = replacements.map(([keys, value]) => {
    const node = doc.getIn(keys, true);
    if (!isScalar(node) || !node.range || doc.errors.length) throw new DraftError('YAML 형식을 확인하세요.', 422);
    const [start, end] = node.range;
    if (keys[0] === 'personal' && keys[1] === 'body') {
      // A block value owns the final newline. Keep the following YAML key separate.
      return { start, end, text: JSON.stringify(value) + (yaml[end - 1] === '\n' ? '\n' : '') };
    }
    if (node.type?.startsWith('BLOCK_')) throw new DraftError('변경할 YAML 값을 한 줄로 작성하세요.', 422);
    let text = JSON.stringify(value);
    if (node.type === 'QUOTE_SINGLE') text = "'" + value.replaceAll("'", "''") + "'";
    else if (node.type === 'PLAIN' && (keys[0] === 'relatedSites' || (keys.at(-1) !== 'image' && parse(value) === value))) text = value;
    return { start, end, text };
  });
  for (const { start, end, text } of edits.sort((a,b) => b.start - a.start)) {
    yaml = yaml.slice(0, start) + text + yaml.slice(end);
  }
  const check = parseDocument(yaml);
  if (check.errors.length || replacements.some(([keys, value]) => check.getIn(keys) !== value)) {
    throw new DraftError('YAML 값을 안전하게 변경할 수 없습니다.', 422);
  }
  return yaml;
}

export async function planRename(input, live) {
  const { kind, from, to, revision, token } = input;
  const post = kind === 'post';
  if (!Object.hasOwn(routes, kind) || !slug.test(from) || !slug.test(to) || from === to ||
    to.length > (post ? 200 : 180) || (kind === 'minor-gallery' && !/^[a-z]+(?:-[a-z]+)*$/.test(to))) {
    throw new DraftError('새 슬러그를 확인하세요. 마이너 갤러리에는 숫자를 쓸 수 없습니다.');
  }
  if (post && live.has(to)) throw duplicate();
  const version = documentRevision();
  const changes = [];
  const originals = new Map();
  const archivedBases = new Set();
  const counts = { posts: 0, drafts: 0, trash: 0, galleries: 0, links: 0 };
  let found = false;
  function record(path, source, next, scope, id, target, hash) {
    if (target) {
      if (found || hash !== revision) throw conflict();
      found = true;
    } else if (source === next) return;
    const dest = target ? join(dirname(path), to + extname(path)) : path;
    counts[scope]++;
    changes.push({ path, dest, source, next, scope, id });
  }

  // Inventory yields originals before drafts. Advance the base revision only
  // for drafts whose saved base still matches the original before this change.
  for await (const { label, scope, path, source, meta, archived } of documents(true)) {
    if (!meta) throw new DraftError(label + '의 YAML을 확인하세요.', 422);
    const original = scope === '게시글';
    const id = original ? postSlug(path) : '';
    const draft = !original && meta._draft;
    if (post && (id === to || archived === to || draft?.slug === to || draft?.original === to)) throw duplicate();
    // An address can be reused while its previous owner and edit are still in the trash.
    if (post && archived === from) archivedBases.add(postVersion(source, meta));
    const fields = [];
    if (!post) {
      const key = kind === 'gallery' ? 'categories' : 'mcategories';
      const ids = meta[key] ?? [];
      if (!Array.isArray(ids)) throw new DraftError(label + '의 갤러리 목록을 확인하세요.', 422);
      if (ids.includes(from)) {
        if (ids.includes(to)) throw new DraftError(label + '에 새 갤러리 슬러그가 이미 있습니다.', 409);
        const updated = ids.map(id => id === from ? to : id);
        orderedCategories(updated, kind === 'minor-gallery').forEach((value, i) => {
          if (value !== ids[i]) fields.push([[key, i], value]);
        });
      }
    }
    if (draft?.original) {
      const archivedEdit = scope === '휴지통' && archivedBases.has(draft.originalHash);
      if (post && draft.original === from && !archivedEdit) {
        fields.push([['_draft', 'original'], to], [['_draft', 'slug'], to]);
      }
      const updatedHash = originals.get(draft.original + ':' + draft.originalHash);
      if (updatedHash) fields.push([['_draft', 'originalHash'], updatedHash]);
    }
    const [header, opening, yaml] = frontmatter(source);
    let result;
    try {
      result = renameLinks(source.slice(header.length), path, input);
      if (meta.personal) {
        const personal = renameLinks(meta.personal.body, path, input);
        if (personal.links) fields.push([['personal', 'body'], personal.body]);
        result.links += personal.links;
      }
    } catch (error) {
      if (error instanceof DraftError) throw new DraftError(label + ' · ' + error.message, 422);
      throw error;
    }
    counts.links += result.links;
    const next = opening + editYaml(yaml, fields) + header.slice(opening.length + yaml.length) + result.body;
    const target = post && id === from;
    const before = original && (next !== source || target) && postVersion(source, meta);
    if ((original || archived) && next !== source) {
      const key = (archived || id) + ':' + (before || postVersion(source, meta));
      originals.set(key, postVersion(next, splitDocument(next, true).meta));
    }
    record(path, source, next, original ? 'posts' : scope === '초안' ? 'drafts' : 'trash', id, target, before);
  }
  for (const group of kinds) {
    for (const { id, path } of await galleryFiles(group)) {
      if (group === kind && id === to) throw duplicate();
      const target = group === kind && id === from;
      const source = await readFile(path, 'utf8');
      if (!target && !source.includes(from)) continue;
      const fields = [];
      if (source.includes('relatedSites')) {
        const doc = parseDocument(source);
        if (doc.errors.length) throw new DraftError(id + ' 갤러리 YAML을 확인하세요.', 422);
        doc.toJS({ maxAliasCount: 0 }).relatedSites?.forEach(({ url }, i) => {
          const next = renameUrl(url, input);
          if (url !== next) fields.push([['relatedSites', i, 'url'], next]);
        });
        counts.links += fields.length;
      }
      record(path, source, editYaml(source, fields), 'galleries', id, target, digest(source));
    }
  }
  if (!found || version !== documentRevision()) throw conflict();
  const published = !post || live.has(from);
  const signature = changes.map(c => [c.path, digest(c.source), digest(c.next)]).sort();
  const fingerprint = digest(JSON.stringify([kind, from, to, published, signature]));
  if (token && token !== fingerprint) throw conflict();
  return { input, changes, summary: { token: fingerprint, counts, published } };
}

export async function stageRename(plan, staged, live) {
  const { kind, from, to } = plan.input;
  for (const { path, dest, next, scope, id } of plan.changes) {
    if (scope !== 'galleries' && !(scope === 'posts' && live.has(id))) continue;
    if (path !== dest) await rm(staged(path));
    await writeFile(staged(dest), next, { flag: path === dest ? 'w' : 'wx' });
  }
  if (kind === 'post' && live.delete(from)) live.add(to);
}

export function verifyRenameOutput({ input: { kind, from, to }, summary }, output) {
  const page = name => lstatSync(join(output, routes[kind], name, 'index.html'), { throwIfNoEntry: false });
  if (page(from) || (summary.published && !page(to)?.size)) {
    throw new DraftError('빌드 결과에서 새 주소를 확인하지 못했습니다.', 422);
  }
}

// No awaits between the final file checks and the release switch. Keep a
// same-directory hard link to every original until switching has succeeded.
export function activateRename({ changes }, switchSite) {
  const pending = [];
  try {
    for (const { path, dest, source, next } of changes) {
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info?.isFile() || readFileSync(path, 'utf8') !== source) throw conflict();
      const temp = join(dirname(path), '.' + randomUUID() + '.tmp');
      const backup = temp + '.old';
      pending.push({ path, dest, temp, backup });
      writeFileSync(temp, next, { flag: 'wx', mode: info.mode & 0o777, flush: true });
      linkSync(path, backup);
    }
    for (const file of pending) {
      const { path, dest, temp } = file;
      if (dest === path) renameSync(temp, path);
      else linkSync(temp, dest); // Refuse to overwrite a newly created destination.
      file.installed = true;
      if (dest !== path) rmSync(path);
    }
    switchSite();
    renamedDocuments();
  } catch (error) {
    for (const file of pending.reverse()) {
      if (!file.installed) continue;
      try {
        renameSync(file.backup, file.path);
        if (file.dest !== file.path) rmSync(file.dest);
      } catch (failure) {
        file.keep = true;
        console.error('Slug rollback failed', file.backup, failure);
      }
    }
    throw error;
  } finally {
    for (const file of pending) {
      try {
        rmSync(file.temp, { force: true });
        if (!file.keep) rmSync(file.backup, { force: true });
      } catch (error) { console.error('Slug cleanup failed', error); }
    }
  }
}

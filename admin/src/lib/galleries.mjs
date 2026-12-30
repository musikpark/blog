import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, posix } from 'node:path';
import { isMap, isSeq, parseDocument } from 'yaml';
import { z } from 'astro/zod';
import { contentRoot } from '../../paths.mjs';
import { DraftError, galleryFiles, documentRevision, galleryChanged } from './library.mjs';
import { uploadName, copyUploads } from './images.mjs';
import { cleanCopiedUploads } from './cleanup.mjs';
import { isPublishing } from './publish.mjs';
import { dirs, documents, imageFiles, kinds } from './inventory.mjs';

const groupPath = join(contentRoot, 'gallery-groups', 'minor-gallery-groups.yaml');
const slug = z.string().max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const title = z.string().trim().min(1);
const text = z.string().trim();
const groupSchema = z.object({ id: slug, title, order: z.number().int().nonnegative() });
const site = z.object({ title, url: z.url({ protocol: /^https?$/ }), description: text.optional() });
const identity = { kind: z.enum(['gallery', 'minor-gallery', 'group']), id: slug, revision: z.string() };
export const galleryChange = z.discriminatedUnion('action', [
  z.object({ ...identity, action: z.literal('delete') }),
  z.object({ ...identity, action: z.literal('save'), title, create: z.boolean().optional(), order: groupSchema.shape.order.optional(),
    private: z.boolean().optional(), description: text.optional(), group: slug.optional(), yomi: text.optional(), thumbnail: text.optional(),
    upload: z.string().regex(uploadName).optional(), relatedSites: z.array(site).default([]) }),
]);
const hash = source => createHash('sha256').update(source).digest('hex');
const conflict = () => new DraftError('파일이 변경됐거나 같은 슬러그가 있습니다. 새로 고침 후 확인하세요.', 409);

function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return '';
  if (!stat.isFile()) throw new DraftError('갤러리 파일 경로를 확인하세요.');
  return readFileSync(path, 'utf8');
}

function decode(source, groups = false) {
  const doc = parseDocument(source);
  if (doc.errors.length || doc.warnings.length || !(groups ? isSeq(doc.contents) : isMap(doc.contents))) {
    throw new DraftError('갤러리 YAML 문법을 확인하세요.');
  }
  const data = doc.toJS({ maxAliasCount: 0 });
  if (groups && !z.array(groupSchema).safeParse(data).success) throw new DraftError('그룹 설정을 확인하세요.');
  return { doc, data, revision: hash(source) };
}

function commit(path, source, doc, groups = false) {
  const next = doc.toString({ lineWidth: 0 });
  decode(next, groups);
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, next, { flag: 'wx', mode: 0o600, flush: true });
    if (read(path) !== source) throw conflict();
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

export async function galleryEntries() {
  const galleries = [];
  for (const kind of kinds) {
    for (const { id, path } of await galleryFiles(kind)) {
      const { data, revision } = decode(read(path));
      const { title, yomi, description, thumbnail, relatedSites, group } = data;
      galleries.push({ kind, id, title, private: data.private === true, yomi, description, thumbnail, relatedSites, group, revision,
        image: thumbnail ? posix.normalize(kind + '/' + thumbnail) : '' });
    }
  }
  return galleries;
}

export async function catalog({ includeImages = true } = {}) {
  const { data, revision } = decode(read(groupPath), true);
  const groups = data.map(({ id, title, order }) => ({ kind: 'group', id, title, order, revision }))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'ko'));
  const galleries = await galleryEntries();
  if (includeImages) galleries.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  const images = [];
  if (includeImages) {
    for await (const image of imageFiles(kinds)) {
      if (!image.name.includes('/') && !/\.svg$/i.test(image.name)) images.push(image.key);
    }
  }
  return { groups, galleries, images: images.sort(), groupRevision: revision };
}

export async function references() {
  const counts = new Map();
  for await (const { meta, label } of documents()) {
    if (!meta) throw new DraftError(label + '의 YAML을 확인하세요. 사용 여부를 판단할 수 없습니다.', 409);
    for (const [kind, ids] of [['gallery', meta.categories], ['minor-gallery', meta.mcategories]]) {
      if (ids == null) continue;
      if (!Array.isArray(ids)) throw new DraftError(label + '의 갤러리 목록을 확인하세요.', 409);
      for (const id of new Set(ids)) {
        const key = kind + '/' + id;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return counts;
}

function editGroup(change, galleries) {
  const source = read(groupPath);
  const { doc, data, revision } = decode(source, true);
  const index = data.findIndex(g => g.id === change.id);
  if (change.revision !== revision) throw conflict();
  if (change.action === 'delete') {
    if (index < 0) throw conflict();
    if (galleries.some(g => g.kind === 'minor-gallery' && g.group === change.id)) {
      throw new DraftError('소속 마이너 갤러리의 그룹을 먼저 변경하세요.', 409);
    }
    doc.delete(index);
  } else {
    if (!!change.create !== (index < 0)) throw conflict();
    const entry = groupSchema.safeParse(change);
    if (!entry.success) throw new DraftError('그룹 표시 순서는 0 이상의 정수입니다.');
    if (index < 0) doc.add(entry.data);
    else for (const [key, value] of Object.entries(entry.data)) doc.setIn([index, key], value);
  }
  commit(groupPath, source, doc, true);
}

let saving = false;
export async function changeGallery(change) {
  if (saving || isPublishing()) throw new DraftError('빌드 또는 저장 중입니다. 잠시 후 다시 시도하세요.', 409);
  saving = true;
  try {
    const { kind, id, action, revision, upload } = change;
    const { groups, galleries, images } = await catalog({ includeImages: !!change.thumbnail && !upload });
    if (kind === 'group') {
      if (isPublishing()) throw conflict();
      return editGroup(change, galleries);
    }
    if (kind === 'minor-gallery') {
      if (!/^[a-z]+(?:-[a-z]+)*$/.test(id)) throw new DraftError('마이너 슬러그에는 영문 소문자와 하이픈만 사용할 수 있습니다.');
      if (action === 'save' && !groups.some(g => g.id === change.group)) throw new DraftError('그룹을 선택하세요.');
    }
    const stem = join(dirs[kind], id);
    const yaml = lstatSync(stem + '.yaml', { throwIfNoEntry: false });
    const yml = lstatSync(stem + '.yml', { throwIfNoEntry: false });
    if (yaml && yml) throw conflict();
    const path = stem + (yml ? '.yml' : '.yaml');
    const source = read(path);
    if ((yaml || yml ? hash(source) : '') !== revision) throw conflict();
    if (action === 'delete') {
      if (!source) throw conflict();
      const version = documentRevision();
      if ((await references()).has(kind + '/' + id)) {
        throw new DraftError('게시글, 초안 또는 휴지통에서 사용 중인 갤러리입니다.', 409);
      }
      if (isPublishing() || version !== documentRevision() || read(path) !== source) throw conflict();
      rmSync(path);
      galleryChanged();
      return;
    }
    if (!change.description) throw new DraftError('갤러리 설명을 입력하세요.');
    let thumbnail, copied;
    if (upload) {
      copied = await copyUploads([upload], dirs[kind]);
      thumbnail = './' + upload;
      if (!lstatSync(join(dirs[kind], upload), { throwIfNoEntry: false })?.isFile()) throw conflict();
    } else if (change.thumbnail) {
      if (!images.includes(change.thumbnail)) throw new DraftError('썸네일 파일을 찾을 수 없습니다.');
      const relative = posix.relative(kind, change.thumbnail);
      thumbnail = relative.startsWith('../') ? relative : './' + relative;
    } else if (kind === 'gallery') throw new DraftError('일반 갤러리에는 썸네일이 필요합니다.');
    const { doc } = decode(source || '{}');
    doc.contents.flow = false;
    if (change.private === true) doc.set('private', true);
    else if (change.private === false) doc.delete('private');
    const values = { title: change.title, yomi: change.yomi, description: change.description,
      group: kind === 'minor-gallery' ? change.group : undefined, thumbnail,
      relatedSites: change.relatedSites.length ? change.relatedSites : undefined };
    for (const [key, value] of Object.entries(values)) {
      if (value) doc.set(key, value);
      else doc.delete(key);
    }
    if (isPublishing()) throw conflict();
    commit(path, source, doc);
    galleryChanged();
    if (copied) cleanCopiedUploads(copied, dirs[kind]);
  } finally { saving = false; }
}

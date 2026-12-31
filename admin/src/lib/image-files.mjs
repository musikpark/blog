import { createHash } from 'node:crypto';
import { linkSync, lstatSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative } from 'node:path';
import { contentRoot, imagesRoot, uploadsRoot } from '../../paths.mjs';
import { uploadName, validBase, imageAlt } from '../image-options.mjs';
import { changeImageLinks, imageMatch } from './image-links.mjs';
import { documents } from './inventory.mjs';
import { walk, isSourceFile, markReferences } from './asset-scan.mjs';
import { uploading } from './images.mjs';
import { fileVersion } from './image-cache.mjs';
import { activateRename, editYaml } from './slug-rename.mjs';
import { openDraft, documentRevision, DraftError, frontmatter, postSlug, postVersion, splitDocument } from './library.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const conflict = () => new DraftError('파일이나 사용처가 변경됐습니다. 다시 확인하세요.', 409);

function checkFile({ scope, from, to }) {
  const root = scope === 'assets' ? imagesRoot : uploadsRoot;
  const path = join(root, from);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) throw conflict();
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isFile()) throw new DraftError('이미지 원본을 찾을 수 없습니다.', 404);
  if (uploading(from) || (to && uploading(to))) throw conflict();
  if (to && [imagesRoot, uploadsRoot].some(dir => lstatSync(join(dir, to), { throwIfNoEntry: false }))) {
    throw new DraftError('이미 사용 중인 파일명입니다. 다른 이름을 입력하세요.', 409);
  }
  return { path, version: fileVersion(path, stat) };
}

// Never rewrite site code, gallery files or other non-post sources.
async function checkSite(from, to) {
  const root = dirname(contentRoot);
  const names = new Map([from, to].filter(Boolean).map(value => {
    const key = value.normalize('NFC').toLowerCase();
    return [key, [key]];
  }));
  for await (const path of walk(root)) {
    if (path.startsWith(join(contentRoot, 'post') + '/') && /\.mdx?$/i.test(path)) continue;
    if (path === join(contentRoot, 'admin-manual.md') || !isSourceFile(path)) continue;
    const raw = await readFile(path, 'utf8');
    const text = raw.replace(/(?:%[\da-f]{2})+/gi, part => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    const used = new Set();
    markReferences(text, names, used);
    if (used.size) {
      throw new DraftError('사이트 소스에서 파일명을 사용 중입니다. ' + relative(root, path), 409);
    }
  }
}

export async function planImage(input) {
  const { scope, from, to, owner, token } = input;
  if ((!owner && (scope !== 'assets' || input.action !== 'unused' || to !== undefined)) ||
      !['assets','uploads'].includes(scope) || typeof from !== 'string' || !uploadName.test(from) ||
      (to !== undefined && (typeof to !== 'string' || !uploadName.test(to) || to === from || extname(to) !== extname(from) ||
        !validBase(imageAlt(to)) || to !== to.trim().normalize('NFC') || /&(?:#\d+|[a-z]\w*);/i.test(to)))) {
    throw new DraftError('이미지 파일명과 확장자를 확인하세요.');
  }
  const file = checkFile(input);
  const version = documentRevision();
  const changes = [], usages = [], bases = new Map();
  const counts = { posts: 0, drafts: 0, trash: 0, references: 0 };
  let selected = !owner;
  let currentPost = owner?.post;
  let currentHash = owner?.revision;
  if (owner?.draft) {
    const draft = openDraft(owner.draft);
    if (draft.revision !== owner.revision) throw conflict();
    currentPost = draft.original;
    currentHash = draft.originalHash;
  }
  if (scope === 'assets') await checkSite(from, to);
  for await (const doc of documents(true)) {
    const { source, path, meta, archived, label } = doc;
    if (!meta) throw new DraftError(label + '의 YAML을 확인하세요.', 422);
    const group = doc.scope === '게시글' ? 'posts' : doc.scope === '초안' ? 'drafts' : 'trash';
    const id = group === 'posts' ? postSlug(path) : '';
    const draft = group !== 'posts' && meta._draft;
    const key = id || archived;
    const base = draft?.original && bases.get(draft.original + ':' + draft.originalHash);
    const target = group === 'posts' ? !!owner?.post && id === owner.post :
      group === 'drafts' && !!owner?.draft && basename(path) === owner.draft + '.mdx';
    if (id && id === currentPost && postVersion(source, meta) !== currentHash) throw conflict();
    const fields = [];
    if (base) fields.push([['_draft', 'originalHash'], base]);
    const [header, opening, yaml] = frontmatter(source);
    let refs = 0;
    function edition(props, body, prefix) {
      // An unresolved destination could silently expose a renamed file in another post.
      if (to) {
        const target = { scope, from: to };
        if (imageMatch(props.image, target) || changeImageLinks(body, path, target).count) {
          throw new DraftError('새 이름이 다른 경로에서 이미 참조되고 있습니다.', 409);
        }
      }
      if (imageMatch(props.image, input)) {
        refs++;
        if (to) fields.push([[...prefix, 'image'], props.image.slice(0, -from.length) + to]);
      }
      const result = changeImageLinks(body, path, input);
      refs += result.count;
      return result.body;
    }
    let body;
    try {
      body = edition(meta, source.slice(header.length), []);
      if (meta.personal) {
        const personal = edition(meta.personal, meta.personal.body, ['personal']);
        if (personal !== meta.personal.body) fields.push([['personal', 'body'], personal]);
      }
    } catch (error) {
      if (error instanceof DraftError) throw new DraftError(label + ' · ' + error.message, error.status);
      throw error;
    }
    if (refs) {
      selected ||= target;
      const own = target || (!!currentPost && id === currentPost);
      usages.push({ label: doc.scope + ' · ' + (meta.title || basename(path)), own, path, revision: hash(source) });
      counts[group]++;
      counts.references += refs;
    }
    if (!to || (!refs && !base)) continue;
    const next = opening + editYaml(yaml, fields) + header.slice(opening.length + yaml.length) + body;
    if (key) bases.set(key + ':' + postVersion(source, meta), postVersion(next, splitDocument(next, true).meta));
    changes.push({ path, dest: path, source, next });
  }
  if (!selected || documentRevision() !== version || checkFile(input).version !== file.version) throw conflict();
  const other = usages.filter(u => !u.own);
  if (!to && other.length) {
    throw new DraftError('다른 글에서 사용 중인 이미지는 삭제할 수 없습니다.\n' + other.slice(0, 8).map(u => u.label).join('\n') +
      (other.length > 8 ? '\n외 ' + (other.length - 8) + '건' : ''), 409);
  }
  if (scope === 'uploads' && counts.posts) throw new DraftError('발행된 글에 임시 업로드 경로가 있습니다. 경로를 먼저 확인하세요.', 409);
  const fingerprint = hash(JSON.stringify([scope, from, to, file.version, owner,
    usages.map(u => [u.path, u.revision]).sort(), changes.map(c => [c.path, hash(c.source), hash(c.next)]).sort()]));
  if (token && fingerprint !== token) throw conflict();
  return { file, input, version, changes, summary: { token: fingerprint, counts,
    usages: usages.slice(0, 8).map(u => u.label) } };
}

export function activateImage(plan) {
  const { input, changes, file, version } = plan;
  if (!input.token || plan.summary.token !== input.token || version !== documentRevision() ||
      checkFile(input).version !== file.version) throw conflict();
  if (!input.to) {
    unlinkSync(file.path);
    return;
  }
  // Link first so a competing upload cannot be overwritten. Both names point
  // to the same bytes until all references have been updated.
  const dest = join(dirname(file.path), input.to);
  linkSync(file.path, dest);
  try {
    activateRename({ changes }, () => unlinkSync(file.path));
  } catch (error) {
    if (lstatSync(file.path, { throwIfNoEntry: false })) unlinkSync(dest);
    throw error;
  }
}

import { privateSections, editionBody } from '../../../src/lib/inline-private.mjs';
import Slugger from 'github-slugger';
import { coverName } from '../../../src/lib/post-thumbnail.mjs';
import { releasesRoot } from '../../paths.mjs';
import { readBlock } from '../media.mjs';
import { publicLinkPolicy } from '../../../src/lib/public-links.mjs';
import { linkContext } from './post-navigation.mjs';
import { inspectBody, localPath, exists } from './inspect.mjs';
import { originals, DraftError } from './library.mjs';
import { parseBody } from './post-lint.mjs';
import { imageFile, imagePath } from './preview.mjs';
import { slugPattern } from './publish.mjs';

const label = node => node.value ?? (node.children ?? []).map(label).join('');

// Parse this snapshot once. No MDX execution, directory-wide media scans or external requests.
export async function preflight({ title, slug, original, categories, mcategories, image, body, edition = 'public' }) {
  const issues = [], warnings = [];
  function report(target, message, blocking = false) {
    const list = blocking ? issues : warnings;
    if (list.length < 60) list.push({ target, message: message.slice(0, 300), blocking });
  }
  const stop = (target, message) => report(target, message, true);
  const [posts, { catalog, main, minor }] = await Promise.all([originals(), linkContext(edition)]);
  const known = new Set(posts.map(p => p.slug));
  const published = new Set(catalog.list.map(p => p.slug));
  const galleries = new Set([...main.map(g => 'gallery/' + g.id), ...minor.map(g => 'minor-gallery/' + g.id)]);
  if (!title.trim()) stop('title', '제목을 입력하세요.');
  if (!slugPattern.test(slug) || slug.length > 200) stop('slug', '슬러그를 영문 소문자, 숫자와 하이픈으로 입력하세요.');
  else if (original ? original !== slug : known.has(slug) || published.has(slug)) stop('slug', '글 주소가 기존 글과 충돌합니다.');
  if (!categories.length) stop('categories', '일반 갤러리를 하나 이상 선택하세요.');
  if (categories.some(id => !galleries.has('gallery/' + id))) stop('categories', '존재하지 않는 갤러리가 있습니다.');
  if (mcategories.some(id => !galleries.has('minor-gallery/' + id))) stop('mcategories', '존재하지 않는 마이너 갤러리가 있습니다.');
  if (!body.trim()) stop(1, '본문을 입력하세요.');
  published.add(slug);

  const links = new Map(), images = new Map(), anchors = new Set(), headings = new Set();
  const slugger = new Slugger();
  function addImage(line, src, alt, required) {
    if (line !== 'cover-name' && (typeof alt !== 'string' || !alt.trim())) report(line, '이미지 대체 텍스트를 확인하세요.');
    if (typeof src !== 'string' || !src || /^(?:https?:)?\/\//i.test(src)) return;
    const name = coverName(src) || src;
    if (imagePath(name) && (!images.has(name) || (required && !images.get(name).required))) {
      images.set(name, { line, required });
    }
  }
  if (image) addImage('cover-name', image, '', true);
  function link(line, href, inlinePrivate) {
    if (!href) return report(line, '비어 있는 링크입니다.');
    if (typeof href !== 'string') return;
    const target = inlinePrivate ? 'private' : edition;
    const key = target + ':' + href;
    if (links.has(key)) return;
    const path = href.startsWith('#') ? '/posts/' + slug + '/' : localPath(href, slug);
    if (path) links.set(key, { href, line, path, target });
  }
  function check(node) {
    const { start, end } = node.position;
    const line = start.line;
    if (node.type === 'heading') {
      const text = label(node).trim();
      if (!text) report(line, '비어 있는 소제목입니다.');
      else if (headings.has(text)) report(line, '반복된 소제목 · ' + text);
      headings.add(text);
      anchors.add(slugger.slug(text));
    } else if (node.type === 'text') {
      const source = body.slice(start.offset, end.offset);
      for (const [i, part] of source.split('\n').entries()) {
        if (/\b(?:TODO|FIXME)\b|각주 내용|링크 이름/.test(part)) report(line + i, '작성 중인 표시가 남아 있습니다.');
        const ref = /(?<!\\)\[\^([^\]]+)\]/.exec(part);
        if (ref) report(line + i, '정의를 찾지 못한 각주 · ' + ref[0]);
      }
    } else if (node.type === 'code') {
      const raw = body.slice(start.offset, end.offset);
      const fence = /^(`{3,}|~{3,})/.exec(raw)?.[1];
      if (fence && (line === end.line || !new RegExp(fence[0] + '{' + fence.length + ',}\\s*$').test(raw))) {
        report(line, '코드 블록이 닫히지 않았습니다.');
      }
    } else if (node.type === 'image') addImage(line, node.url, node.alt, false);
    else if (node.attributes) {
      const prop = name => node.attributes.find(a => a.name === name)?.value;
      if (typeof prop('id') === 'string') anchors.add(prop('id'));
      if (node.name === 'Img' || node.name === 'ImgCollage') {
        const block = readBlock(body, start.offset);
        if (block) {
          for (const item of block.images ?? [block.props]) addImage(line, item.src, item.alt, true);
        } else if (typeof prop('src') === 'string') addImage(line, prop('src'), prop('alt') || '', true);
      }
    }
  }
  body = body.replace(/^\uFEFF/, '');
  try {
    const tree = parseBody(body, 'draft.mdx');
    let sections;
    try { sections = privateSections(body, tree); }
    catch (error) { throw new DraftError(error.message, 422); }
    if (sections.length) {
      const projected = editionBody(body, edition === 'private', sections);
      if (!projected.trim()) stop(1, '공개할 본문이 없습니다. 글 전체를 비공개로 설정하세요.');
      else parseBody(projected, 'draft.mdx');
    }
    inspectBody(tree, body, report, link, check);
  } catch (error) {
    if (!(error instanceof DraftError)) throw error;
    stop(Number(/(\d+)행/.exec(error.message)?.[1]) || 1, error.message);
  }
  for (const [name, { line, required }] of images) {
    if (!await imageFile(name)) report(line, '이미지를 찾을 수 없습니다 · ' + name, required);
  }
  const allowed = list => new Set(list.filter(g => !g.private).map(g => g.id));
  const visible = edition === 'public' && publicLinkPolicy({
    posts: Array.from(published, id => ({ id })), galleriesById: allowed(main), minorsById: allowed(minor),
  });
  let personalCatalog;
  for (const { href, line, path, target } of links.values()) {
    if (warnings.length >= 60) break;
    if (target !== edition && !personalCatalog) {
      const { catalog } = await linkContext(target);
      personalCatalog = { catalog, ids: new Set(catalog.list.map(p => p.slug).concat(slug)) };
    }
    const personal = target === edition ? undefined : personalCatalog;
    if (!await exists(path, personal?.ids ?? published, galleries, target)) {
      report(line, '연결되지 않는 내부 링크 · ' + href);
      continue;
    }
    if (target === 'public' && visible && !visible(href, 'https://musik.gallery/posts/' + encodeURIComponent(slug) + '/')) {
      report(line, '공개용에서 제외되는 내부 링크 · ' + href);
      continue;
    }
    const post = /^\/posts\/([^/]+)\/?$/.exec(path)?.[1];
    if (!post || !href.includes('#')) continue;
    let id;
    try { id = decodeURIComponent(href.slice(href.indexOf('#') + 1)); } catch { continue; }
    if (!id || /^(?:user-content-)?fn/.test(id)) continue;
    if (post === slug) {
      if (anchors.has(id)) continue;
    } else {
      if (!releasesRoot || !known.has(post)) continue;
      if ((await (personal?.catalog ?? catalog).lookup(post, false)).some(h => h.slug === id)) continue;
    }
    report(line, '소제목을 확인하세요 · ' + href);
  }
  return [...issues, ...warnings].slice(0, 60);
}

import { compressionLevels, maxImageMB } from './image-options.mjs';

async function sendImage(file: Blob, params: URLSearchParams, name = '', signal?: AbortSignal) {
  const response = await fetch('/api/images/?' + params, {
    method: 'POST', headers: { 'X-Image-Name': encodeURIComponent(name) }, body: file, signal,
  });
  if (response.status === 401) throw new Error('로그인이 만료됐습니다. 새 탭에서 로그인한 뒤 다시 시도하세요.');
  if (response.status === 413) throw new Error('압축 전 한 장당 ' + maxImageMB + 'MB까지 첨부할 수 있습니다.');
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || '이미지를 처리하지 못했습니다.');
  }
  return response;
}

type Variants = Map<string, File | string>;

export function setupUpload(host: HTMLElement, file: File) {
  const template = document.querySelector<HTMLTemplateElement>('#upload-compression')!;
  const controls = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const level = controls.querySelector('select')!;
  const custom = controls.querySelector('input')!;
  const compare = controls.querySelector('button')!;
  const variants: Variants = new Map();
  const quality = () => level.value === 'custom' ? String(custom.valueAsNumber) : level.value;
  level.onchange = () => {
    custom.disabled = custom.hidden = level.value !== 'custom';
    if (!custom.hidden) custom.select();
    else custom.value = '75';
  };
  compare.onclick = () => {
    if (!custom.reportValidity()) return;
    compareImages(file, variants, quality(), custom.hidden ? '75' : String(custom.valueAsNumber), value => {
      level.value = value && !Object.hasOwn(compressionLevels, value) ? 'custom' : value;
      custom.disabled = custom.hidden = level.value !== 'custom';
      if (!custom.hidden) custom.value = value;
      level.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  host.append(controls);

  return async (scope: string, name = file.name) => {
    const key = quality();
    const prepared = variants.get(key);
    const params = new URLSearchParams({ scope });
    if (key && !prepared) params.set('quality', key);
    const response = await sendImage(prepared instanceof File ? prepared : file, params, name);
    const data = await response.json();
    if (!data.src) throw new Error('이미지를 저장하지 못했습니다.');
    return data.src as string;
  };
}

function size(bytes: number) {
  return bytes < 1024 ? bytes + ' B' : bytes < 1048576
    ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(2) + ' MB';
}

function compareImages(file: File, variants: Variants, current: string, custom: string, choose: (v: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#compare-images')!;
  const zoom = dialog.querySelector<HTMLSelectElement>('#compare-zoom')!;
  const name = dialog.querySelector<HTMLElement>('#compare-name')!;
  const close = dialog.querySelector<HTMLButtonElement>('#compare-close')!;
  const grid = dialog.querySelector<HTMLElement>('.compare-grid')!;
  const cards = [...grid.querySelectorAll<HTMLElement>('.variant')].map(card => ({
    level: card.querySelector('select'), info: card.querySelector('span')!,
    pane: card.querySelector<HTMLElement>('.pane')!, image: card.querySelector('img')!,
    button: card.querySelector<HTMLButtonElement>('[data-choose]')!,
    input: card.querySelector('input'), apply: card.querySelector<HTMLButtonElement>('[data-apply]'),
  }));
  const request = new AbortController();
  const on = { signal: request.signal };
  const urls = new Map<File, string>();
  function source(blob: File) {
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    return urls.get(blob)!;
  }
  name.textContent = file.name;
  // The native close event is deferred. Release listeners before the dialog can be reopened.
  function dismiss() {
    request.abort();
    dialog.close();
    for (const { image } of cards) image.removeAttribute('src');
    urls.forEach(url => URL.revokeObjectURL(url));
  }
  close.addEventListener('click', dismiss, on);
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); }, on);

  zoom.value = '0';
  grid.classList.remove('zoomed');
  const original = cards[0].image;
  const geometry = () => {
    const factor = Number(zoom.value);
    grid.classList.toggle('zoomed', !!factor);
    for (const { image } of cards) {
      image.style.width = factor ? original.naturalWidth * factor + 'px' : '';
      image.style.height = factor ? original.naturalHeight * factor + 'px' : '';
    }
  };
  original.addEventListener('load', () => {
    name.textContent = file.name + ' · ' + original.naturalWidth + ' × ' + original.naturalHeight;
    geometry();
  }, on);

  function move(x: number, y: number) {
    for (const { pane } of cards) {
      pane.scrollLeft = x;
      pane.scrollTop = y;
    }
  }
  zoom.addEventListener('change', () => {
    geometry();
    const { pane } = cards[0];
    move((pane.scrollWidth - pane.clientWidth) / 2, (pane.scrollHeight - pane.clientHeight) / 2);
  }, on);
  for (const { pane, image } of cards) {
    pane.addEventListener('scroll', () => {
      if (zoom.value !== '0' && !image.hidden) move(pane.scrollLeft, pane.scrollTop);
    }, on);
    pane.addEventListener('pointerdown', e => {
      if (zoom.value === '0' || e.button || e.target === pane) return;
      pane.setPointerCapture(e.pointerId);
      const x = pane.scrollLeft + e.clientX, y = pane.scrollTop + e.clientY;
      const drag = (event: PointerEvent) => move(x - event.clientX, y - event.clientY);
      pane.addEventListener('pointermove', drag, on);
      pane.addEventListener('lostpointercapture', () => pane.removeEventListener('pointermove', drag), { ...on, once: true });
    }, on);
  }

  const keys = ['', current && current !== 'compact' ? current : 'normal', 'compact'];
  for (const [i, { level, button, input, apply }] of cards.entries()) {
    if (level && input && apply) {
      level.disabled = input.disabled = apply.disabled = false;
      level.value = Object.hasOwn(compressionLevels, keys[i]) ? keys[i] : 'custom';
      input.value = custom;
      apply.hidden = input.hidden = level.value !== 'custom';
      const update = () => {
        if (level.value === 'custom' && !input.reportValidity()) return;
        keys[i] = level.value === 'custom' ? String(input.valueAsNumber) : level.value;
        void refresh();
      };
      const markPending = () => {
        button.disabled = true;
        button.textContent = '품질 적용 대기';
        button.classList.remove('primary');
      };
      level.addEventListener('change', () => {
        apply.hidden = input.hidden = level.value !== 'custom';
        if (input.hidden) update();
        else { markPending(); input.select(); }
      }, on);
      input.addEventListener('input', markPending, on);
      apply.addEventListener('click', update, on);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); update(); }
      }, on);
    }
    button.addEventListener('click', () => { choose(keys[i]); dismiss(); }, on);
  }

  function render() {
    for (const [i, { image, info, button, level, input }] of cards.entries()) {
      const key = keys[i];
      const value = key ? variants.get(key) : file;
      const pending = level?.value === 'custom' && String(input?.valueAsNumber) !== key;
      button.disabled = pending || !(value instanceof File);
      button.textContent = pending ? '품질 적용 대기' : current === key ? '현재 선택' : '선택';
      button.classList.toggle('primary', !pending && current === key);
      if (level) {
        for (const option of level.options) {
          option.disabled = option.value === keys[3 - i];
        }
      }
      image.hidden = !(value instanceof File);
      if (!(value instanceof File)) {
        image.removeAttribute('src');
        info.textContent = value || '압축 중…';
        continue;
      }
      const url = source(value);
      if (image.src !== url) image.src = url;
      const format = value.type.slice(6).toUpperCase();
      info.textContent = [format, key && '품질 ' + value.name.split('.')[0], size(value.size),
        key && ((1 - value.size / file.size) * 100).toFixed(1) + '% 절감'].filter(Boolean).join(' · ');
    }
  }

  async function refresh() {
    render();
    const missing = [...new Set(keys.filter(k => k && !variants.has(k)))];
    if (!missing.length) return;
    const controls = grid.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, [data-apply]');
    controls.forEach(control => control.disabled = true);
    try {
      const response = await sendImage(file, new URLSearchParams({ compare: missing.join(',') }), '', request.signal);
      const data = await response.formData();
      if (request.signal.aborted) return;
      for (const key of missing) {
        const value = data.get(key);
        if (!value) throw new Error('이미지를 비교할 수 없습니다.');
        // Retain the two visible options and the current selection at most.
        for (const old of variants.keys()) {
          if (old !== current && !keys.includes(old)) variants.delete(old);
        }
        variants.set(key, value);
      }
      const { scrollLeft, scrollTop } = cards[0].pane;
      render();
      move(scrollLeft, scrollTop);
      for (const [blob, url] of urls) {
        if (blob !== file && ![...variants.values()].includes(blob)) {
          URL.revokeObjectURL(url);
          urls.delete(blob);
        }
      }
    } catch (e) {
      if (request.signal.aborted) return;
      for (const [i, { info }] of cards.entries()) {
        if (missing.includes(keys[i])) info.textContent = e instanceof Error ? e.message : '비교 실패';
      }
    } finally {
      if (!request.signal.aborted) controls.forEach(control => control.disabled = false);
    }
  }
  dialog.showModal();
  grid.scrollLeft = 0;
  move(0, 0);
  void refresh();
}

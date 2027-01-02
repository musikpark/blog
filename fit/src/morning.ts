import { fields, meanReadings, readingsFor } from './lib/fields.mjs';

export function collect(form: HTMLFormElement) {
  return [...form.querySelectorAll<HTMLElement>('[data-reading]')].map(row =>
    Object.fromEntries([...row.querySelectorAll<HTMLInputElement>('input')].map(el=>[el.dataset.value!,el.value])));
}

export function morning(form: HTMLFormElement, row: Record<string, any> = {}) {
  const list = form.querySelector<HTMLElement>('[data-readings]')!;
  const template = list.firstElementChild!;
  const more = form.querySelector<HTMLButtonElement>('[data-more]')!;
  const less = form.querySelector<HTMLButtonElement>('[data-less]')!;
  const waist = form.querySelector<HTMLDetailsElement>('[data-waist]')!;
  waist.open = !!row.waist;
  function calculate() {
    const rows = collect(form).map(({sys,dia,pulse})=>({
      sys: +sys && +dia ? +sys : undefined, dia: +sys && +dia ? +dia : undefined, pulse: +pulse
    }));
    const averages = meanReadings(rows);
    for (const cell of form.querySelectorAll<HTMLElement>('[data-avg]'))
      cell.textContent = String(averages[cell.dataset.avg!] ?? '—');
    less.disabled = rows.length === 1;
    more.disabled = rows.length >= 100;
  }
  function add(values: Record<string,number> = {}) {
    const el = template.cloneNode(true) as HTMLElement;
    const label = (list.childElementCount + 1)+'차';
    el.querySelector('span')!.textContent = label;
    for (const input of el.querySelectorAll('input')) {
      const k = input.dataset.value!;
      input.value = String(values[k] ?? '');
      input.setAttribute('aria-label',label+' '+fields.health[k][0]);
    }
    list.append(el);
    return el;
  }
  list.replaceChildren();
  const original = readingsFor(row);
  for (let i=0;i<Math.max(2,original.length);i++) add(original[i]);
  calculate();
  list.oninput = e => {
    calculate();
    const input = e.target as HTMLInputElement;
    if (input.value.length === 3 && input.validity.valid && (e as InputEvent).inputType === 'insertText') {
      const all = [...list.querySelectorAll('input')];
      const next = all[all.indexOf(input)+1];
      if (next && !next.value) next.focus();
    }
  };
  form.onkeydown = e => {
    const target = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || target.type !== 'number') return;
    e.preventDefault();
    const all = [...form.querySelectorAll<HTMLInputElement>('input[type=number], input[name=note]')]
      .filter(input=>input.getClientRects().length);
    all[all.indexOf(target)+1]?.focus();
  };
  more.onclick = () => { add().querySelector('input')!.focus(); calculate(); };
  less.onclick = () => {
    const last = list.lastElementChild!;
    if ([...last.querySelectorAll('input')].some(el=>el.value) && !confirm('마지막 회차의 입력값을 지울까요?')) return;
    last.remove();
    calculate();
  };
}

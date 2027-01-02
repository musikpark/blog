import { normalizeTheme } from '../../src/lib/themes';
import { kst, round, totals } from './lib/fields.mjs';
import {hourText,mealDay,mealEntryTime,mealSlot} from './lib/mealDay.mjs';
import './trend';
import {setupFood, resetFood, portion, mealItems} from './food';
import {collect, morning} from './morning';
import {guardEditor} from './editorGuard';
import {isAssisted} from './lib/training.mjs';
const theme = document.querySelector<HTMLSelectElement>('#theme')!;
theme.value = normalizeTheme(document.documentElement.dataset.theme);
theme.onchange = () => {
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem('musik.theme', theme.value);
  } catch {}
};
const day = document.querySelector<HTMLInputElement>('[data-day]');
if (day)
  day.onchange = () => {
    if (day.value) location.search = '?day=' + day.value;
  };
async function save(payload: object, saved?:()=>void, date?:string) {
  const res = await fetch('/api/', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || '저장되지 않았습니다.');
  saved?.();
  if(date && (payload as Row).kind==='diet'){
    const start=Number(document.querySelector<HTMLFormElement>('#edit-diet form')!.dataset.mealStart);
    location.assign(location.pathname+(date===mealDay(kst(),start)?'':'?day='+date));
  }else if(date && day && date!==day.value)location.search='?day='+date;
  else location.reload();
}
const errorText = (err: unknown) =>
  err instanceof TypeError || err instanceof SyntaxError
    ? '연결 또는 로그인 상태를 확인해 주세요.'
    : String(err).replace(/^Error: /, '');
type Row = Record<string, any>;
function fill(form: HTMLFormElement, row: Row, copy: boolean) {
  for (const el of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]')) {
    if (copy && el.name === 'time') continue;
    el.value = row[el.name] ?? '';
  }
}
function refresh(form: HTMLFormElement) {
  const f = Object.fromEntries(new FormData(form));
  if (form.dataset.kind === 'workout') {
    form.querySelector('[data-load-label]')!.textContent=isAssisted(f.name)?'보조 (kg)':'중량 (kg)';
    for (const field of form.querySelectorAll<HTMLElement>('[data-key]')) {
      const hide =
        f.group === '근력'
          ? ['distance','speed','incline','level'].includes(field.dataset.key!)
          : !['minutes','distance','speed','incline','level'].includes(field.dataset.key!);
      field.hidden = hide;
      field.querySelector('input')!.disabled = hide;
    }
    for(const key of ['load','reps','sets','minutes']){
      const input=form.elements.namedItem(key) as HTMLInputElement;
      input.required=f.group==='근력'?key!=='minutes':key==='minutes';
    }
  }
  if (form.dataset.kind === 'diet') portion(form);
}
function editor(kind: string, row?: Row, copy = false, group?:string, meal?:Row[]) {
  const dialog = document.querySelector<HTMLDialogElement>('#edit-' + kind)!;
  const form = dialog.querySelector('form')!;
  form.reset();
  const t = form.elements.namedItem('time') as HTMLInputElement;
  const now=kst();
  if(t && (!new URLSearchParams(location.search).has('day') || t.value.startsWith(now.slice(0,10))))t.value=now;
  if (row) fill(form, row, copy);
  if(kind==='workout'){
    const linked=!!row?.gym&&!copy;
    for(const key of ['time','name','sets'])(form.elements.namedItem(key) as HTMLInputElement).readOnly=linked;
    const groupField=form.elements.namedItem('group') as HTMLSelectElement;
    for(const opt of groupField.options)opt.disabled=linked&&!opt.selected;
    const recent=form.querySelector<HTMLSelectElement>('[data-recent]');
    if(recent)recent.disabled=linked;
  }
  const batch=kind==='diet' && (!row||copy);
  if (kind === 'diet') {
    const start=Number(form.dataset.mealStart);
    const target=!meal&&new URLSearchParams(location.search).has('day')?form.dataset.mealDay:undefined;
    const override=form.elements.namedItem('mealOverride') as HTMLSelectElement;
    if(batch){
      t.value=mealEntryTime(now,target,group||row?.group,start);
      override.value=target&&mealDay(t.value,start)!==target?'same':'';
    }
    const slot=form.elements.namedItem('group') as HTMLSelectElement;
    slot.value=group||row?.group||mealSlot(t.value,start);
    let autoSlot=!group&&!row;
    slot.oninput=()=>{autoSlot=false};
    const hint=form.querySelector<HTMLElement>('[data-day-hint]')!;
    function updateDay(){
      const valid=t.value&&t.validity.valid;
      const calendar=t.value.slice(0,10);
      const auto=valid?mealDay(t.value,start):'';
      ['자동','섭취일','전날'].forEach((label,i)=>{
        const opt=override.options[i];
        opt.textContent=valid?label+' · '+mealDay(t.value,start,opt.value).replaceAll('-','.'):label;
      });
      hint.textContent=!valid?'섭취 일시를 확인해 주세요.':override.value?'집계일을 직접 지정했습니다.':
        auto!==calendar?hourText(start)+' 이전 식사는 전날에 합산합니다.':'식단은 매일 '+hourText(start)+'에 시작합니다.';
    }
    t.oninput=()=>{
      if(autoSlot&&t.value)slot.value=mealSlot(t.value,start);
      updateDay();
    };
    override.oninput=updateDay;
    form.querySelector<HTMLButtonElement>('[data-now]')!.onclick=()=>{
      t.value=kst();
      override.value='';
      t.dispatchEvent(new Event('input',{bubbles:true}));
    };
    updateDay();
    resetFood(form,row,!batch,meal);
  }
  if (kind === 'health') morning(form, row);
  if (kind === 'body') form.querySelector('details')!.open = false;
  form.querySelector('[role=alert]')!.textContent = '';
  const last = form.querySelector('[data-last]');
  if (last) last.textContent = '';
  const report = form.querySelector('[data-report]');
  if (report) report.textContent = '';
  refresh(form);
  const submission=crypto.randomUUID();
  const saved=kind==='diet'?()=>form.dispatchEvent(new Event('meal-saved')):guardEditor(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('.primary')!;
    if (submit.disabled) return;
    submit.disabled = true;
    form.setAttribute('aria-busy','true');
    try {
      const values=Object.fromEntries(new FormData(form));
      const date=kind==='diet'?mealDay(t.value,Number(form.dataset.mealStart),String(values.mealOverride)):t?.value.slice(0,10);
      if(batch){
        const items=mealItems(form);
        if(!items.length)throw Error('음식을 담거나 직접 입력해 주세요.');
        await save({action:'meal',kind,time:t.value,group:values.group,mealOverride:values.mealOverride,items,submission},saved,date);
      } else {
        await save({
          action: row && !copy ? 'edit' : 'create',
          kind,
          id: row?.id,
          revision: kind==='settings'?Number(form.dataset.revision):row?.revision,
          submission,
          ...values,
          ...(kind === 'health' ? {readings:collect(form)} : {}),
        },saved,date);
      }
    } catch (err) {
      form.querySelector('[role=alert]')!.textContent = errorText(err);
      submit.disabled = false;
      form.removeAttribute('aria-busy');
    }
  };
  dialog.showModal();
  dialog.scrollTop = 0;
}
document.addEventListener('click', async (e) => {
  const target = e.target;
  if (!(target instanceof Node)) return;
  const el = target instanceof Element ? target : target.parentElement;
  const btn = el?.closest('button');
  if (!btn) return;
  const d = btn.dataset;
  if(d.mealCopy){
    const items=[...btn.closest('[data-meal-group]')!.querySelectorAll<HTMLElement>('[data-edit]')]
      .map(el=>JSON.parse(el.dataset.edit!));
    editor('diet',undefined,false,d.mealCopy,items);
  }
  if (d.new) {
    editor(d.new,undefined,false,d.group);
    if (d.tape !== undefined) {
      const dialog = document.querySelector('dialog[open]')!;
      const tape = dialog.querySelector<HTMLDetailsElement>('[data-waist]');
      if (tape) tape.open = true;
      dialog.querySelector<HTMLInputElement>('[name=waist]')!.focus();
    }
  }
  if (d.edit || d.copy) {
    const row = JSON.parse((d.edit || d.copy)!);
    editor(row.kind, row, !!d.copy);
  }
  if (d.close !== undefined) {
    const dialog=btn.closest('dialog');
    if(dialog?.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
  }
  if (d.remove && confirm('이 기록을 삭제할까요?')) {
    try {
      await save({ action: 'remove', ...JSON.parse(d.remove) });
    } catch (err) {
      alert(errorText(err));
    }
  }
});
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-kind]')) {
  form.oninput = () => refresh(form);
  if (form.dataset.kind === 'diet') setupFood(form);
  const recent = form.querySelector<HTMLSelectElement>('[data-recent]');
  if (recent)
    recent.onchange = () => {
      if (!recent.value) {
        const time=form.elements.namedItem('time') as HTMLInputElement;
        const before=time.value;
        form.reset();
        time.value=before;
        refresh(form);
        const msg = form.querySelector('[data-last]');
        if (msg) msg.textContent = '';
        return;
      }
      const row = JSON.parse(recent.value);
      fill(form, row, true);
      const msg = form.querySelector('[data-last]');
      if (msg)
        msg.textContent =
          '지난 기록 · ' +
          (row.group === '근력'
            ? row.load + ' kg × ' + row.reps + '회 × ' + row.sets + '세트'
            : row.minutes + '분');
      refresh(form);
    };
}
const start = document.querySelector<HTMLButtonElement>('[data-start]');
if (start) {
  let remaining = 90, end=0;
  try{end=Number(sessionStorage.getItem('fit.rest')||0)}catch{}
  const persist=()=>{
    try{
      if(end)sessionStorage.setItem('fit.rest',String(end));
      else sessionStorage.removeItem('fit.rest');
    }catch{}
  };
  const draw = () => {
    if (end) remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    if (remaining === 0 && end) {
      end = 0;
      persist();
    }
    document.querySelector('[data-count]')!.textContent = [Math.floor(remaining / 60), remaining % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    start.textContent = end ? '정지' : remaining ? '시작' : '다시 시작';
  };
  start.onclick = () => {
    end = end ? 0 : Date.now() + (remaining || 90) * 1000;
    persist();
    draw();
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-rest]'))
    b.onclick = () => {
      remaining = Math.max(0, remaining + Number(b.dataset.rest));
      if (end) {
        end = Date.now() + remaining * 1000;
        persist();
      }
      draw();
    };
  draw();
  setInterval(draw, 500);
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});

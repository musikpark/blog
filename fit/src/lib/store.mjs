import { units, pieceAmount } from './food.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fields, choices, meanReadings, readingKeys, readingsFor } from './fields.mjs';
export class InputError extends Error {}
export function requireValue(ok, msg = '입력값을 확인해 주세요.') {
  if (!ok) throw new InputError(msg);
}
function checkedReadings(input) {
  const source = input.readings ?? [input, {sys:input.sys2,dia:input.dia2,pulse:input.pulse2}];
  requireValue(Array.isArray(source) && source.length <= 100, '측정 횟수를 확인해 주세요.');
  const rows = [];
  for (const [i, item] of source.entries()) {
    requireValue(item && typeof item === 'object' && !Array.isArray(item));
    const row = {};
    for (const k of readingKeys) {
      const v = item[k];
      if (v == null || v === '') continue;
      requireValue(['number','string'].includes(typeof v) && Number(v)>0 && Number(v)<=100000,
        (i+1)+'차 '+fields.health[k][0]+' 값을 확인해 주세요.');
      row[k] = Number(v);
    }
    requireValue(!!row.sys === !!row.dia, (i+1)+'차 혈압의 수축기와 이완기를 함께 입력해 주세요.');
    if (row.sys || row.pulse) rows.push(row);
  }
  return rows;
}
export function checked(input) {
  const { kind, time, group } = input ?? {};
  requireValue(typeof kind === 'string' && Object.hasOwn(fields, kind));
  const row = { kind };
  if (kind !== 'settings') {
    requireValue(
      typeof time === 'string' &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time) &&
        Number.isFinite(Date.parse(time + 'Z')) &&
        new Date(time + 'Z').toISOString().slice(0, 16) === time,
      '측정 일시를 확인해 주세요.',
    );
    row.time = time;
  }
  if (choices[kind]) {
    requireValue(choices[kind].includes(group));
    row.group = group;
  }
  for (const [key, [label, unit]] of Object.entries(fields[kind])) {
    if (kind === 'health' && readingKeys.includes(key)) continue;
    const raw = input[key];
    if (raw == null || raw === '') continue;
    const n = Number(raw);
    requireValue(
      (typeof raw === 'number' || (typeof raw === 'string' && !!raw.trim())) &&
        Number.isFinite(n) &&
        n >= 0 &&
        n <= (unit === '%' ? 100 : 100000) &&
        (!['reps', 'sets'].includes(key) || Number.isInteger(n)),
      label + ' 값을 확인해 주세요.',
    );
    row[key] = n;
  }
  if (kind === 'diet') {
    if(input.mealOverride!=null && input.mealOverride!==''){
      requireValue(['same','previous'].includes(input.mealOverride),'식단 집계일을 확인해 주세요.');
      row.mealOverride=input.mealOverride;
    }
    row.unit = input.unit || 'g';
    requireValue(units.includes(row.unit), '섭취 단위를 확인해 주세요.');
    if(input.pieceSize!=null && input.pieceSize!==''){
      const size=input.pieceSize;
      requireValue(['g','mL'].includes(row.unit) && ['string','number'].includes(typeof size) &&
        +size>=0.001 && +size<=100000,'한 개당 양과 단위를 확인해 주세요.');
      row.pieceSize=+size;
    }
    if(input.pieces!=null && input.pieces!==''){
      const count=input.pieces;
      requireValue(row.pieceSize && ['string','number'].includes(typeof count) && +count>=0.001 && +count<=100000 &&
        row.amount===pieceAmount(+count,row.pieceSize),'먹은 개수와 한 개당 양을 확인해 주세요.');
      row.pieces=+count;
    }
    if (input.pack != null && input.pack !== '') {
      requireValue(Number(input.pack)>0 && Number(input.pack)<=100000,'총내용량을 확인해 주세요.');
      row.pack=Number(input.pack);
    }
    for(const key of ['maker','source','code','report','asOf']) {
      if(!input[key]) continue;
      requireValue(typeof input[key]==='string' && input[key].length<=200);
      row[key]=input[key].trim();
    }
  }
  for (const key of ['name', 'note', 'barcode']) {
    if (!input[key]) continue;
    requireValue(typeof input[key] === 'string' && input[key].length <= (key === 'note' ? 500 : 80));
    row[key] = input[key].trim();
  }
  if (['workout', 'diet'].includes(kind)) requireValue(row.name, '이름을 입력해 주세요.');
  if (kind === 'workout') {
    if (group === '근력') {
      requireValue(
        row.load != null && row.reps > 0 && row.sets > 0,
        '중량과 반복, 세트 수를 확인해 주세요.',
      );
      for(const k of ['distance','speed','incline','level'])delete row[k];
    } else {
      requireValue(row.minutes > 0, '운동 시간을 입력해 주세요.');
      for (const k of ['load', 'reps', 'sets', 'rir']) delete row[k];
    }
  } else if (kind === 'diet')
    requireValue(
      row.basis > 0 && row.amount > 0 && row.kcal != null,
      '기준량, 먹은 양, 열량을 입력해 주세요.',
    );
  else if (kind === 'settings'){
    requireValue(row.goal > 0 && row.height > 0, '키와 목표 체중을 입력해 주세요.');
    if(input.mealStart!=null){
      requireValue(['string','number'].includes(typeof input.mealStart)&&/^(?:[0-9]|1[0-9]|2[0-3])$/.test(String(input.mealStart)),
        '식단 시작 시각을 확인해 주세요.');
      row.mealStart=Number(input.mealStart);
    }
  }else {
    if (kind === 'health') {
      const readings = checkedReadings(input);
      if (readings.length) Object.assign(row, {readings}, meanReadings(readings));
    }
    const keys = Object.keys(fields[kind]).filter((k) => row[k] != null);
    requireValue(keys.length > 0 && keys.every((k) => row[k] > 0), '측정값을 입력해 주세요.');
  }
  return row;
}
export const directory = () => resolve(process.env.FIT_DATA || '../../fit-data');
export function open(filename) {
  if (!filename) {
    mkdirSync(directory(), { recursive: true, mode: 0o700 });
    filename = join(directory(), 'fit.db');
  }
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS entries(
  id INTEGER PRIMARY KEY,kind TEXT NOT NULL,time TEXT NOT NULL,origin TEXT UNIQUE,
  data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, removed INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS timeline ON entries(kind,time);
 CREATE TABLE IF NOT EXISTS submissions (
   token TEXT PRIMARY KEY, digest TEXT NOT NULL, created INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS gym_plan (
   id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS gym_sessions (
   id INTEGER PRIMARY KEY AUTOINCREMENT, revision INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL, data TEXT NOT NULL
 );
 CREATE UNIQUE INDEX IF NOT EXISTS gym_active ON gym_sessions(active) WHERE active=1;
 CREATE TRIGGER IF NOT EXISTS gym_log_changed AFTER UPDATE ON entries
 WHEN OLD.kind='workout' AND json_extract(OLD.data,'$.gym.session') IS NOT NULL
 BEGIN
   UPDATE gym_sessions SET revision=revision+1
     WHERE active=1 AND id=json_extract(OLD.data,'$.gym.session');
 END;
 CREATE TABLE IF NOT EXISTS medications (
   id INTEGER PRIMARY KEY, data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS my_foods (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, favorite INTEGER NOT NULL, updated TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS scale_link (
   id INTEGER PRIMARY KEY CHECK(id=1), audience TEXT NOT NULL, client TEXT NOT NULL,
   profile TEXT, assume_units INTEGER NOT NULL DEFAULT 0, tested TEXT, synced TEXT, last_count INTEGER, problem TEXT
 );
 CREATE TABLE IF NOT EXISTS sync_log (key TEXT PRIMARY KEY,payload TEXT NOT NULL,received TEXT NOT NULL);`);
  const insert = db.prepare(
    'INSERT INTO entries(kind,time,origin,data) VALUES(?,?,?,?) ON CONFLICT(origin) DO UPDATE SET time=excluded.time,data=excluded.data,revision=revision+1,removed=0 WHERE data!=excluded.data OR removed=1',
  );
  const write = (input, origin = null, gym = null) => {
    const row = checked(input);
    if(gym && row.kind==='workout')row.gym=gym;
    insert.run(
      row.kind,
      row.time || '',
      row.kind === 'settings' ? 'profile' : origin,
      JSON.stringify(row),
    );
  };
  // A lost response may lead to another submit from the same open editor.
  // Store only a receipt, atomically with the rows, including multi-food meals.
  function submit(input,fn) {
    const token=input?.submission;
    if(token==null)return fn();
    requireValue(typeof token==='string'&&/^[a-f0-9-]{36}$/.test(token));
    const digest=createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return transaction(()=>{
      const receipt=db.prepare('SELECT digest FROM submissions WHERE token=?').get(token);
      if(receipt){
        requireValue(receipt.digest===digest,'이 창에서 이미 저장한 기록이 있습니다. 새로고침 후 해당 기록을 수정해 주세요.');
        return;
      }
      const result=fn();
      db.prepare('DELETE FROM submissions WHERE created < unixepoch() - 604800').run();
      db.prepare('INSERT INTO submissions VALUES(?,?,unixepoch())').run(token,digest);
      return result;
    });
  }
  function change(input) {
    return submit(input,()=>applyChange(input));
  }
  function applyChange(input) {
    const { action, id, revision, kind } = input ?? {};
    if(action==='meal'){
      const {items,time,group}=input;
      requireValue(kind==='diet' && Array.isArray(items) && items.length>0 && items.length<=100,
        '한 끼에 음식 1~100개를 담아 주세요.');
      return transaction(()=>{
        for (const [i,item] of items.entries()){
          requireValue(item && typeof item==='object' && !Array.isArray(item));
          try { write({...item,kind:'diet',time,group,mealOverride:input.mealOverride}); }
          catch(e){
            if(e instanceof InputError)throw new InputError((i+1)+'번째 음식 · '+e.message);
            throw e;
          }
        }
      });
    }
    if (action === 'create') {
      if(kind==='settings')return transaction(()=>{
        const current=db.prepare("SELECT revision FROM entries WHERE origin='profile'").get();
        requireValue((revision??0)===(current?.revision??0),'다른 창에서 목표를 변경했습니다. 새로고침 후 확인하세요.');
        write(input);
      });
      write(input);
      return;
    }
    requireValue(
      ['remove', 'edit'].includes(action) &&
        Number.isSafeInteger(id) &&
        Number.isSafeInteger(revision) &&
        kind !== 'settings',
    );
    const edited=action==='edit'?checked(input):null;
    if(edited?.kind==='workout'){
      const saved=db.prepare("SELECT data FROM entries WHERE kind='workout' AND id=?").get(id);
      const original=saved && JSON.parse(saved.data);
      if(original?.gym){
        requireValue(edited.group===original.group && edited.name===original.name &&
          edited.time.slice(0,10)===original.time.slice(0,10) && edited.sets===original.sets,
          '루틴 기록은 날짜, 종목, 세트 수를 변경할 수 없습니다.');
        edited.gym=original.gym;
      }
    }
    const result =
      action === 'remove'
        ? db
            .prepare(
              'UPDATE entries SET removed=1,revision=revision+1 WHERE id=? AND revision=? AND kind=? AND removed=0 AND origin IS NULL',
            )
            .run(id, revision, kind)
        : db
            .prepare(
              'UPDATE entries SET time=?,data=?,revision=revision+1 WHERE id=? AND revision=? AND kind=? AND removed=0 AND origin IS NULL',
            )
            .run(input.time, JSON.stringify(edited), id, revision, kind);
    requireValue(result.changes === 1, '기록이 변경되었거나 동기화된 항목입니다. 새로고침해 주세요.');
  }
  function list(kind, from = '', until = '9999') {
    const rows = db
      .prepare(
        'SELECT * FROM entries WHERE kind=? AND removed=0 AND time>=? AND time<? ORDER BY time DESC,id DESC',
      )
      .all(kind, from, until)
      .map((r) => ({
        ...JSON.parse(r.data),
        id: r.id,
        revision: r.revision,
        synced: !!r.origin && r.origin !== 'profile',
      }));
    if (kind === 'health') for (const r of rows) {
      if (!r.readings && (r.sys || r.pulse)) {
        r.readings = readingsFor(r).map(({sys,dia,pulse}) => ({sys,dia,pulse}));
        Object.assign(r, meanReadings(r.readings));
        delete r.sys2; delete r.dia2; delete r.pulse2;
      }
    }
    return rows;
  }
  function transaction(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function recent(kind) {
    return db
      .prepare(
        `SELECT data FROM (
     SELECT data,time,id,row_number() OVER(
       PARTITION BY json_extract(data,'$.name') ORDER BY time DESC,id DESC
     ) AS newest FROM entries WHERE removed=0 AND kind=?
   ) WHERE newest=1 ORDER BY time DESC,id DESC LIMIT 80`,
      )
      .all(kind)
      .map((r) => JSON.parse(r.data));
  }
  function food(barcode) {
    const item = db
      .prepare(
        "SELECT data FROM entries WHERE kind='diet' AND removed=0 AND json_extract(data,'$.barcode')=? ORDER BY time DESC,id DESC LIMIT 1",
      )
      .get(barcode);
    return item ? JSON.parse(item.data) : null;
  }
  return { db, write, change, submit, list, transaction, recent, food };
}
let instance;
export const store = () => (instance ??= open());

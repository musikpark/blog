import {InputError,requireValue} from './store.mjs';
import {kst} from './fields.mjs';

export function medicationList(s) {
  return s.db.prepare('SELECT * FROM medications ORDER BY id DESC').all()
    .map(r=>({...JSON.parse(r.data),id:r.id,revision:r.revision}))
    .sort((a,b)=>Number(a.past)-Number(b.past) || (b.end||b.start).localeCompare(a.end||a.start));
}
function validate(input) {
  const row={};
  for(const key of ['name','dose','frequency','routine','start','end','features','cautions','note','reference']) {
    const value=input[key]??'';
    requireValue(typeof value==='string' && value.length<=(['features','cautions','note'].includes(key)?800:180));
    row[key]=value.trim();
  }
  requireValue(row.name && row.dose && row.frequency,'약 이름과 1회 복용량, 복용 횟수를 입력해 주세요.');
  requireValue(typeof input.past==='boolean');
  row.past=input.past;
  for(const d of [row.start,row.end]) if(d){
    requireValue(/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d))
      && new Date(d).toISOString().slice(0,10)===d && d<=kst().slice(0,10),'실제 복용 날짜를 확인해 주세요.');
  }
  requireValue(!row.end || (row.past && row.end>=row.start),'종료일과 복용 상태를 확인해 주세요.');
  requireValue(!row.reference || /^https:\/\/www\.health\.kr\/drug\/[A-Za-z0-9]+$/.test(row.reference));
  return row;
}
export function recordMedication(s,input) {
  return s.submit(input,()=>s.transaction(()=>{
    const row=validate(input);
    if (!row.past && medicationList(s).some(r=>!r.past && r.name===row.name &&
        !(input.action==='edit' && input.id===r.id)))
      throw new InputError('같은 이름의 약이 이미 복용 중입니다. 기존 기록을 확인하세요.');
    if(input.action==='create') {
      s.db.prepare('INSERT INTO medications(data) VALUES(?)').run(JSON.stringify(row));
    } else {
      requireValue(input.action==='edit' && Number.isSafeInteger(input.id) && Number.isSafeInteger(input.revision));
      const result=s.db.prepare('UPDATE medications SET data=?,revision=revision+1 WHERE id=? AND revision=?')
        .run(JSON.stringify(row),input.id,input.revision);
      requireValue(result.changes===1,'다른 곳에서 기록을 수정했습니다. 새로고침해 주세요.');
    }
  }));
}
export function medicationChanges(rows) {
  return rows.flatMap(r=>['start','end'].filter(key=>r[key]).map(key=>({
    time:r[key],label:key==='start'?'복용 시작':'복용 종료',name:r.name,dose:r.dose,frequency:r.frequency
  }))).sort((a,b)=>b.time.localeCompare(a.time));
}

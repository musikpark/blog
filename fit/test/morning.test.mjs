import test from 'node:test';
import assert from 'node:assert/strict';
import { open, InputError } from '../src/lib/store.mjs';
import { measurementViews } from '../src/lib/fields.mjs';
import { ingest, backfill } from '../src/lib/webhook.mjs';

const time='2026-06-30T08:00';
const measurement={userId:9,id:3,date:'2026-06-29T23:00:00Z',weight:80,body_fat:20,
  values:[['bone','kg',3.1],['lbm','kg',64],['impedance','Ohm',510],['visceral_fat','',9],
    ['bmi','',23],['bmr','kcal',1500],['tdee','kcal',2100],['waist','cm',86],['whtr','',0.478],
    ['blood_glucose','',92],['heart_rate','/min',66],['systolic','mmHg',120],['diastolic','mmHg',80]]
    .map(([key,unit,value])=>({key,unit,value}))};
test('repeated readings store originals and independent means, with paired BP required',()=>{
  const s=open(':memory:');
  s.write({kind:'health',time,sys:777,glucose:92,readings:[
    {sys:'124',dia:'78',pulse:80},{sys:120,dia:82,pulse:76},{sys:123,dia:80},{}]});
  const r=s.list('health')[0];
  assert.deepEqual([r.sys,r.dia,r.pulse,r.readings.length],[122.3,80,78,3]);
  assert.equal(r.readings[0].sys,124);
  s.change({...r,action:'edit',readings:[{pulse:75}]});
  assert.equal(s.list('health')[0].sys,undefined);
  assert.throws(()=>s.write({kind:'health',time,readings:[{sys:120},{dia:80}]}),InputError);
  s.write({kind:'health',time,waist:90});
  s.write({kind:'health',time,sys:120,dia:80,sys2:125,dia2:83});
  assert.equal(s.list('health')[0].sys,122.5);
});
test('retrofit preserves old values, leaves removed rows removed and ignores new manual metrics',()=>{
  const s=open(':memory:');
  const origin='os:9:id:3';
  const before={kind:'body',group:'가정용',time,weight:80,waist:86};
  s.write(before,origin+':body');
  s.write({...before,weight:79});
  s.write({kind:'health',time,pulse:66,glucose:92},origin+':health');
  s.db.prepare('INSERT INTO sync_log VALUES(?,?,?)').run(origin,JSON.stringify(measurement),time);
  s.write(before,'os:9:id:8:body');
  s.db.exec("UPDATE entries SET removed=1 WHERE origin='os:9:id:8:body'");
  assert.equal(backfill(s).updated,1);
  assert.equal(s.list('body').length,2);
  const r=s.list('body').find(r=>r.synced);
  assert.equal(s.list('body').find(r=>!r.synced).bone,undefined);
  assert.deepEqual([r.bone,r.lbm,r.visceral,r.impedance,r.bmi,r.bmr,r.tdee,r.whtr],[3.1,64,9,510,23,1500,2100,0.478]);
  ingest(s,{event:'update',measurements:[{...measurement,values:measurement.values.filter(v=>v.key!=='waist')}]},'9');
  assert.equal(s.list('body').find(r=>r.synced).waist,86);
  ingest(s,{...measurement,id:4,event:'insert'},'9');
  assert.equal(backfill(s).updated,0);
  assert.equal(s.list('health').length,1);
  assert.equal(s.list('health')[0].pulse,66);
  const fresh=s.list('body')[0];
  assert.equal(fresh.waist,undefined);
  assert.equal(fresh.whtr,undefined);
  assert.equal(fresh.bone,3.1);
});
test('manual metrics take priority by day without hiding other metrics or changing archives',()=>{
  const body=[{time,waist:87,whtr:0.483,weight:80,synced:true}];
  const health=[{time,glucose:98,pulse:71,synced:true},{time:time.slice(0,11)+'07:45',waist:90,glucose:94}];
  const view=measurementViews(body,health,180);
  assert.deepEqual(view.vitals.map(r=>r.glucose).filter(Boolean),[94]);
  assert.equal(view.vitals[0].pulse,71);
  assert.deepEqual(view.bodies.map(r=>r.whtr).filter(Boolean),[0.5]);
  assert.equal(body[0].waist,87);
  assert.equal(health[0].glucose,98);
});

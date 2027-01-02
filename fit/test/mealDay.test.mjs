import test from 'node:test';
import assert from 'node:assert/strict';
import {mealDay,mealSlot,mealEntryTime,mealWindow,mealsBetween} from '../src/lib/mealDay.mjs';
import {open,checked} from '../src/lib/store.mjs';
import {mealHistory} from '../src/lib/catalog.mjs';

test('Korean meal dates cross midnight, years and leap days at 06:00',()=>{
  assert.equal(mealDay('2027-01-01T00:00'),'2026-12-31');
  assert.equal(mealDay('2028-03-01T05:59'),'2028-02-29');
  assert.equal(mealDay('2027-01-02T06:00'),'2027-01-02');
  assert.equal(mealDay('2027-01-02T23:59'),'2027-01-02');
  assert.equal(mealSlot('2027-01-02T05:59'),'간식');
  assert.equal(mealSlot('2027-01-02T06:00'),'아침');
  assert.equal(mealWindow(6),'06:00 ~ 다음 날 05:59');
  assert.equal(mealWindow(0),'00:00 ~ 23:59');
  const now='2027-01-02T00:33';
  assert.equal(mealEntryTime(now,'2027-01-01','간식'),now);
  assert.equal(mealEntryTime(now,'2026-12-31','저녁'),'2026-12-31T19:00');
});

const item={name:'과일',amount:100,basis:100,unit:'g',kcal:50};
const meal={action:'meal',kind:'diet',group:'간식',items:[item]};
test('history and daily totals share the boundary without changing saved timestamps',t=>{
  const s=open(':memory:');
  t.after(()=>s.db.close());
  for(const time of ['2027-01-01T05:59','2027-01-01T06:00','2027-01-02T05:59','2027-01-02T06:00'])
    s.change({...meal,time});
  const before=s.list('diet');
  const daily=start=>mealsBetween(s,'2027-01-01','2027-01-02',start).map(r=>r.time);
  assert.deepEqual(daily(),['2027-01-02T05:59','2027-01-01T06:00']);
  const history=mode=>mealHistory(s,{mode,group:'간식',day:'2027-01-02'});
  assert.equal(history('previous').meals[0].items.length,2);
  assert.equal(history('frequent').foods[0].count,3);
  s.change({kind:'settings',action:'create',height:180,goal:80,mealStart:'0'});
  assert.deepEqual(daily(s.list('settings')[0].mealStart),['2027-01-01T06:00','2027-01-01T05:59']);
  assert.equal(history('frequent').foods[0].count,2);
  assert.deepEqual(s.list('diet'),before);
});

test('explicit dates apply across the batch and can be reset when editing a food',t=>{
  const s=open(':memory:');
  t.after(()=>s.db.close());
  s.change({...meal,time:'2027-01-02T01:00',mealOverride:'same',items:[item,item]});
  s.change({...meal,time:'2027-01-02T08:00',mealOverride:'previous'});
  const previous=start=>mealsBetween(s,'2027-01-01','2027-01-02',start);
  assert.deepEqual(previous(6).map(r=>r.time),['2027-01-02T08:00']);
  assert.equal(previous(0).length,1);
  s.change({...s.list('diet')[1],action:'edit',mealOverride:''});
  assert.equal(previous(6).length,2);
  assert.equal(previous(0).length,1);
  assert.throws(()=>s.change({...meal,time:'2027-01-02T01:00',mealOverride:'bad'}));
  for(const mealStart of [-1,24,0.5,'',true])
    assert.throws(()=>checked({kind:'settings',height:180,goal:80,mealStart}));
});

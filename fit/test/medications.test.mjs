import test from 'node:test';
import assert from 'node:assert/strict';
import {open,InputError} from '../src/lib/store.mjs';
import {randomUUID} from 'node:crypto';
import {medicationList,recordMedication,medicationChanges} from '../src/lib/medications.mjs';
const row={name:'Test A',dose:'1 tablet',frequency:'once',routine:'usually evening',past:false,action:'create'};
test('edits and reopening a past course respect current medication uniqueness',()=>{
  const s=open(':memory:');
  const input={...row,submission:randomUUID()};
  recordMedication(s,input);recordMedication(s,input);
  const [active]=medicationList(s);
  recordMedication(s,{...active,action:'edit',dose:'2 tablets'});
  recordMedication(s,{...row,past:true});
  const previous=medicationList(s).find(r=>r.past);
  assert.throws(()=>recordMedication(s,{...previous,action:'edit',past:false}),InputError);
  assert.equal(medicationList(s).length,2);
});
test('medication dates are optional, history and prior dosing survive a new course',()=>{
  const s=open(':memory:');
  recordMedication(s,row);
  const first=medicationList(s)[0];
  assert.deepEqual(medicationChanges([first]),[]);
  assert.throws(()=>recordMedication(s,row),InputError);
  recordMedication(s,{...first,action:'edit',past:true,start:'2025-04-01',end:'2025-04-30'});
  assert.throws(()=>recordMedication(s,{...first,action:'edit'}),InputError);
  recordMedication(s,{...row,dose:'2 tablets',start:'2025-05-01'});
  assert.equal(medicationList(s)[1].dose,row.dose);
  assert.equal(medicationList(s)[0].dose,'2 tablets');
  assert.deepEqual(medicationChanges(medicationList(s)).map(r=>r.time),['2025-05-01','2025-04-30','2025-04-01']);
});
test('invalid dates or references reject the full batch',()=>{
  for(const invalid of [{start:'2025-02-29'},{end:'2025-01-01'},{reference:'javascript:alert()'},{start:'2025-04-01',past:true,end:'2025-03-02'}]){
    const s=open(':memory:');
    assert.throws(()=>s.transaction(()=>{
      recordMedication(s,row);recordMedication(s,{...row,name:'Test B',...invalid});
    }),InputError);
    assert.equal(medicationList(s).length,0);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { open, InputError } from '../src/lib/store.mjs';
import { configureScale, scaleLink, receiveScale } from '../src/lib/link.mjs';

const owner = 'a'.repeat(64);
const input = {action:'connect', audience:'b'.repeat(64), client:'testid12345.access', single:true};
const row = {id:4,userId:7,date:'2026-04-30T22:00:00.000Z',weight:90,body_fat:20,
  values:[{name:'공복 혈당',value:88,unit:'1'},{name:'수축기 혈압',value:120,unit:''},{name:'이완기 혈압',value:82,unit:'1'}]};
test('setup and service test cannot import data or change web authentication',()=>{
  const s=open(':memory:');
  assert.throws(()=>receiveScale(s,{event:'test'},null),InputError);
  for(const data of [{audience:owner},{single:false},{client:'secret'}])
    assert.throws(()=>configureScale(s,{...input,...data},owner),InputError);
  configureScale(s,input,owner);
  const link=scaleLink(s);
  assert.equal(receiveScale(s,{event:'test'},link),0);
  assert.ok(scaleLink(s).tested);
  assert.equal(scaleLink(s).profile,null);
  assert.equal(s.list('body').length,0);
  configureScale(s,{action:'disconnect'},owner);
  assert.throws(()=>receiveScale(s,{event:'test'},link),InputError);
});
test('only a single valid profile binds and new health values stay manual even with legacy unit settings',()=>{
  const s=open(':memory:');
  configureScale(s,input,owner);
  const send=rows=>receiveScale(s,{event:'insert',measurements:rows},scaleLink(s));
  assert.throws(()=>send([row,{...row,userId:8}]),InputError);
  assert.throws(()=>send([row,{...row,id:5,weight:-1}]),InputError);
  assert.equal(scaleLink(s).profile,null);
  assert.equal(s.list('body').length,0);
  assert.equal(send([row]),1);
  assert.equal(s.list('health').length,0);
  assert.equal(scaleLink(s).profile,'7');
  const before=scaleLink(s);
  configureScale(s,input,owner);
  assert.deepEqual(scaleLink(s),before);
  assert.throws(()=>send([{...row,userId:9}]),InputError);
  configureScale(s,{...input,assumeUnits:true},owner);
  send([row]);send([row]);
  assert.equal(s.list('body').length,1);
  assert.equal(s.list('body')[0].time,'2026-05-01T07:00');
  assert.equal(s.list('health').length,0);
  send([{...row,values:[{key:'glucose',unit:'mmol/L',value:5}]}]);
  assert.equal(s.list('health').length,0);
  assert.ok(scaleLink(s).synced);
  configureScale(s,{action:'disconnect'},owner);
  assert.equal(s.list('body').length,1);
});

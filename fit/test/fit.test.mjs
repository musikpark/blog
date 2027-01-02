import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { accessVerifier } from '../src/lib/access.mjs';
import { open, InputError } from '../src/lib/store.mjs';
import { totals, kst, pressure } from '../src/lib/fields.mjs';
import { ingest } from '../src/lib/webhook.mjs';
import {randomUUID} from 'node:crypto';
const time = '2026-01-01T09:00';
test('the same submission can be retried without duplicating records or meals',()=>{
  const s=open(':memory:');
  const meal={submission:randomUUID(),action:'meal',kind:'diet',group:'저녁',time,
    items:[{name:'A',basis:100,amount:20,kcal:50},{name:'B',basis:100,amount:30,kcal:70}]};
  assert.throws(()=>s.change({...meal,items:[...meal.items,{}]}),InputError);
  assert.equal(s.list('diet').length,0);
  s.change(meal);s.change(meal);
  assert.equal(s.list('diet').length,2);
  assert.throws(()=>s.change({...meal,group:'아침'}),InputError);
  s.change({...meal,submission:randomUUID()});
  assert.equal(s.list('diet').length,4);
  const health={submission:randomUUID(),action:'create',kind:'health',time,glucose:97};
  s.change(health);s.change(health);
  assert.equal(s.list('health').length,1);
  const edit={...s.list('health')[0],action:'edit',submission:randomUUID(),glucose:98};
  s.change(edit);s.change(edit);
  assert.equal(s.list('health')[0].revision,2);
  assert.equal(s.list('health')[0].submission,undefined);
});
test('goal changes do not overwrite a newer profile in another tab',()=>{
  const s=open(':memory:');
  const input={kind:'settings',action:'create',revision:0,height:175,goal:75};
  s.change(input);
  s.change({...input,revision:1,goal:74});
  assert.throws(()=>s.change({...input,revision:1,goal:70}),InputError);
  assert.equal(s.list('settings')[0].goal,74);
});
test('records reject invalid inputs and stale writes', () => {
  const s = open(':memory:');
  const b = { kind: 'body', group: '인바디', weight: 78, time };
  s.write(b);
  const record = s.list('body')[0];
  s.change({ ...record, weight: 79, action: 'edit' });
  assert.throws(() => s.change({ ...record, action: 'remove' }), InputError);
  s.change({ ...s.list('body')[0], action: 'remove' });
  assert.equal(s.list('body').length, 0);
  for (const input of [
    { ...b, weight: -1 },
    { ...b, time: '2026-02-31T09:00' },
    { kind: 'health', time, sys: 120 },
    { ...b, fatPct: 150 },
    { kind: 'diet', name: 'a', group: '저녁', basis: 0, amount: 50, kcal: 110, time },
  ])
    assert.throws(() => s.write(input), InputError);
});
test('nutrition and blood pressure use actual amounts and paired readings', () => {
  assert.deepEqual(
    totals([
      { basis: 100, amount: 40, kcal: 550, protein: 5 },
      { basis: 20, amount: 10, kcal: 90 },
    ]),
    { kcal: 265, protein: 2 },
  );
  assert.equal(pressure({ sys: 121, sys2: 120 }, 'sys'), 120.5);
  assert.equal(kst('2026-01-01T15:00:00Z'), '2026-01-02T00:00');
});
test('openScale batches are atomic, scoped, idempotent, updateable and soft-deleted', () => {
  const s = open(':memory:');
  const row = {
    userId: 2,
    id: 11,
    date: '2026-02-20T00:00:00.000Z',
    weight: 70,
    values: [
      { name: '공복 혈당', unit: 'mg/dL', value: 99 },
      { key: 'systolic', unit: 'mm[Hg]', value: 121 },
      { key: 'diastolic', unit: 'mm[Hg]', value: 78 },
    ],
  };
  const push = (p) => ingest(s, p, '2');
  assert.throws(() => push({ event: 'insert', measurements: [row, { ...row, userId: 3 }] }), InputError);
  assert.equal(s.list('body').length, 0);
  for (let i = 0; i < 2; i++) push({ ...row, event: 'insert' });
  assert.equal(s.list('body').length, 1);
  assert.equal(s.list('health').length, 0);
  push({ ...row, weight: 71, event: 'update' });
  assert.equal(s.list('body')[0].weight, 71);
  push({ event: 'clear', userId: 2 });
  assert.equal(s.list('body').length, 1);
  push({ event: 'delete', userId: 2, date: row.date });
  assert.equal(s.list('body').length, 0);
  assert.equal(s.list('health').length, 0);
});
test('Access requires separate app audiences for a named owner and a single service', async () => {
  const owner = 'a'.repeat(64),
    sync = 'b'.repeat(64),
    client = 'x.access',
    team = 'test.cloudflareaccess.com',
    email = 'owner@example.invalid';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const verify = accessVerifier(
    {
      CF_ACCESS_TEAM: team,
      FIT_ACCESS_AUD: owner,
      CF_ACCESS_EMAIL: email,
    },
    () => async () => publicKey,
  );
  const sign = (aud, claims) =>
    new SignJWT({ type: 'app', ...claims })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://' + team)
      .setAudience(aud)
      .setExpirationTime('2m')
      .sign(privateKey);
  const user = await sign(owner, { sub: 'owner', email }),
    hook = await sign(sync, { sub: '', common_name: client });
  assert.equal(await verify(user, false), true);
  const link = {audience: sync, client};
  assert.equal(await verify(hook, true, link), true);
  assert.equal(await verify(hook, true), false);
  assert.equal(await verify(hook, true, {...link,client:'other.access'}), false);
  assert.equal(await verify(hook, true, {...link,audience:owner}), false);
  assert.equal(await verify(hook, false), false);
  assert.equal(await verify(user, true, link), false);
  assert.equal(
    await verify(await sign(owner, { sub: 'guest', email: 'guest@example.invalid' }), false),
    false,
  );
  assert.equal(await accessVerifier({})(user, false), false);
});

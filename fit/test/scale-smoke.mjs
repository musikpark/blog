// Run after npm run build. Only a disposable database and local fixture keys are used.
import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {generateKeyPair, SignJWT, exportJWK} from 'jose';

const {version}=JSON.parse(readFileSync('package.json','utf8'));
const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
assert.ok(version && version===lock.version && version===lock.packages[''].version);
const builtAsset=path=>assert.ok(statSync(join('dist/client',path)).size>0,path);
builtAsset('fonts.css');
for(const asset of ['tesseract.min.js','worker.min.js','tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js','kor.traineddata.gz','eng.traineddata.gz'])
  builtAsset('label-v1/'+asset);

const owner='a'.repeat(64), audience='b'.repeat(64), client='testclient.access';
const team='fixture.cloudflareaccess.com', email='test@example.invalid';
const {publicKey,privateKey}=await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
const sign=service=>new SignJWT(service?{type:'app',sub:'',common_name:client}:{type:'app',sub:'user',email})
  .setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuer('https://'+team)
  .setAudience(service?audience:owner).setExpirationTime('2m').sign(privateKey);
const web=await sign(false), phone=await sign(true);
Object.assign(process.env,{HOST:'127.0.0.1',PORT:'4397',FIT_DATA:mkdtempSync(join(tmpdir(),'scale-test-')),
  CF_ACCESS_TEAM:team,CF_ACCESS_EMAIL:email,FIT_ACCESS_AUD:owner});
globalThis.fetch=async url=>{
  assert.equal(String(url),'https://'+team+'/cdn-cgi/access/certs');
  return Response.json({keys:[{...jwk,kid:'fixture',alg:'RS256'}]});
};
await import('../dist/server/entry.mjs');
await new Promise(resolve=>setTimeout(resolve,300));
const send=(path,jwt,post,status=200,origin='https://fit.musik.gallery')=>new Promise((resolve,reject)=>{
  const form=post instanceof URLSearchParams;
  const req=request({host:'127.0.0.1',port:4397,path,method:post?'POST':'GET',
    headers:{host:'fit.musik.gallery','x-forwarded-proto':'https','content-type':form?'application/x-www-form-urlencoded':'application/json',
      ...(jwt===web?{origin}:{}),'cf-access-jwt-assertion':jwt}},res=>{
    let text='';res.setEncoding('utf8');
    res.on('data',c=>text+=c);res.on('end',()=>{
      if(res.statusCode!==status)return reject(new Error(path+' got '+res.statusCode+' expected '+status));
      if(status===200 && jwt===web && !res.headers['cache-control']?.includes('no-store'))
        return reject(new Error(path+' must not cache private records'));
      resolve(status===302 ? res.headers.location : text);
    });
  });
  req.on('error',reject);req.end(form?post.toString():post?JSON.stringify(post):undefined);
});
const hook='/sync/openscale/', setup='/api/openscale/', test={event:'test'};
for(const path of ['/','/body/','/health/','/diet/','/workout/','/medications/','/analytics/','/settings/','/api/'])
  await send(path,'',null,403);
assert.ok((await send('/settings/',web)).includes('FIT v'+version));
await send(hook,phone,test,403);
await send(setup,web,{action:'connect',client,audience,single:true,assumeUnits:true});
await send(setup,phone,{action:'disconnect'},403);
await send(hook,web,test,403);
await send(hook,phone,test);
assert.match(await send('/settings/',web),/테스트 성공/);
const row={event:'insert',date:'2026-04-01T22:00:00.000Z',id:3,userId:4,weight:74,
 values:[{key:'glucose',value:90,unit:'1'}]};
await send(hook,phone,row);await send(hook,phone,row);
await send(hook,phone,{...row,userId:2},400);
await send('/api/',phone,null,403);
const data=JSON.parse(await send('/api/',web));
assert.equal(data.body.length,1);assert.equal(data.health.length,0);
await send('/api/',web,{kind:'health',action:'create',time:'2026-04-02T07:00',glucose:90,waist:85,
 readings:[{sys:124,dia:78,pulse:80},{sys:120,dia:82,pulse:76}]});
const morning=JSON.parse(await send('/api/',web)).health[0];
assert.equal(morning.sys,122);assert.equal(morning.dia,80);assert.equal(morning.pulse,78);
assert.equal(morning.readings.length,2);assert.equal(morning.waist,85);
assert.match(await send('/health/',web),/122\/80/);
assert.match(await send('/body/',web),/상세 체성분/);
const home=await send('/',web);
assert.match(home,/아침 측정/);
assert.doesNotMatch(home,/<footer\b|\/cdn-cgi\/access\/logout|로그아웃/);
for (const page of ['/','/health/','/body/']) {
  const html = await send(page+'?day=2025-01-02',web);
  assert.ok(!html.includes('/morning/'));
  assert.match(html,/<button[^>]*data-new="health"[^>]*data-tape/);
  if (page !== '/body/') assert.match(html,/<button[^>]*data-new="health">\s*(?:<b>)?＋ 아침 측정/);
  const editor = html.match(/<dialog[^>]*id="edit-health"[^>]*>([\s\S]*?)<\/dialog>/)?.[1];
  assert.ok(editor, page+' needs a health editor');
  assert.match(editor,/value="2025-01-02T12:00"/);
  // form.reset() replaces the contents of each output with plain text.
  const reset = editor.replace(/<output\b[^>]*>[\s\S]*?<\/output>/gi,'');
  for (const key of ['sys','dia','pulse'])
    assert.ok(reset.includes('data-avg="'+key+'"'), page+' loses '+key+' on form reset');
}
assert.equal(await send('/morning/',web,null,302),'/health/');
assert.equal(await send('/morning/?day=2025-01-02',web,null,302),'/health/?day=2025-01-02');
await send('/morning/',phone,null,403);
const form=new URLSearchParams({time:'2026-04-03T07:00',glucose:'90'});
await send('/morning/',web,form,403);
await send('/api/',web,form,403);
const payload={kind:'health',action:'create',time:'2026-04-03T07:00',glucose:90};
await send('/morning/',web,payload,404);
await send('/api/',web,payload,403,'https://example.invalid');
assert.equal(JSON.parse(await send('/api/',web)).health.length,1);
assert.match(await send('/diet/',web),/영양표 촬영/);
const food={name:'예시 식품',basis:100,unit:'g',kcal:400,pack:80,barcode:'0123456'};
await send('/api/foods/',phone,{action:'save',food},403);
await send('/api/foods/',web,{action:'save',food});
assert.equal(JSON.parse(await send('/api/foods/',web,{action:'search',barcode:food.barcode})).foods[0].pack,80);
const after=JSON.parse(await send('/api/',web));
assert.equal(after.foods[0].name,food.name);
assert.equal(after.diet.length,0);
const meal={kind:'diet',action:'meal',time:'2026-04-02T12:30',group:'점심',
  items:[{...food,amount:50},{name:'국',amount:100,basis:100,kcal:50,unit:'mL'}]};
await send('/api/',phone,meal,403);
await send('/api/',web,{...meal,items:[...meal.items,{}]},400);
const lunchRequest={...meal,submission:randomUUID()};
await send('/api/',web,lunchRequest);
await send('/api/',web,lunchRequest);
await send('/api/',web,{...lunchRequest,group:'저녁'},400);
assert.equal(JSON.parse(await send('/api/',web)).diet.length,2);
const lunch=await send('/diet/?day=2026-04-02',web);
assert.match(lunch,/250 kcal/);
assert.match(lunch,/data-meal-copy="점심"/);
assert.match(lunch,/data-filter="ingredients"/);
const eggs={name:'달걀, 부침(달걀프라이)',code:'RDA-J0040000009m',basis:100,unit:'g',kcal:206,pieceSize:46,pieces:2,amount:92};
await send('/api/',web,{...meal,items:[{...eggs,amount:2}]},400);
await send('/api/',web,{...meal,items:[eggs]});
const withEggs=await send('/diet/?day=2026-04-02',web);
assert.match(withEggs,/2개 \(약 92 g\)/);
assert.match(withEggs,/농촌진흥청 · 원재료/);
assert.match(withEggs,/439.5 kcal/);
const recall={action:'history',mode:'previous',day:'2026-04-03',group:'점심'};
await send('/api/foods/',phone,recall,403);
await send('/api/foods/',web,{...recall,day:'2026-02-31'},400);
const history=JSON.parse(await send('/api/foods/',web,recall));
assert.equal(history.meals[0].items.length,3);
assert.deepEqual(history.meals[0].items[2],eggs);
for(const [hour,kcal] of [['00:33',10],['06:00',20]]){
  await send('/api/',web,{...meal,time:'2026-01-02T'+hour,group:'간식',
    items:[{name:'경계 확인',amount:100,basis:100,unit:'g',kcal}]});
}
const late=await send('/diet/?day=2026-01-01',web);
assert.match(late,/다음 날 00:33/);
assert.match(late,/10 kcal/);
assert.doesNotMatch(late,/20 kcal/);
const early=await send('/diet/?day=2026-01-02',web);
assert.match(early,/20 kcal/);
assert.doesNotMatch(early,/다음 날 00:33/);
const exported=JSON.parse(await send('/api/',web)).diet;
assert.equal(exported.find(r=>r.time==='2026-01-02T00:33').mealDay,'2026-01-01');
assert.equal(exported.find(r=>r.time==='2026-01-02T06:00').mealDay,'2026-01-02');
const med={action:'create',name:'Test medicine',dose:'1 tablet',frequency:'daily',past:false,start:'2025-05-01'};
await send('/api/medications/',phone,med,403);
await send('/medications/',phone,null,403);
await send('/api/medications/',web,med);
assert.match(await send('/medications/',web),/Test medicine/);
assert.match(await send('/analytics/',web),/Test medicine/);
assert.equal(JSON.parse(await send('/api/',web)).medications.length,1);
const gym='/api/gym/',day=new Date(Date.now()+32400000).toISOString().slice(0,10);
const workout={action:'start',day,revision:0,type:'A'};
await send(gym,phone,workout,403);
const workoutHome=await send('/workout/',web);
assert.match(workoutHome,/전신 A 시작/);
assert.match(workoutHome,/data-open-guide="파워 레그 프레스"/);
assert.match(workoutHome,/data-open-guide="누운 사이클"/);
assert.match(workoutHome,/운동법 종목 선택/);
const {session}=JSON.parse(await send(gym,web,workout));
const oneSet={id:session.id,action:'set',slot:0,load:30,reps:12,rir:4,revision:session.revision};
await send(gym,web,oneSet);
await send(gym,web,oneSet,400);
const activeSessionPage=await send('/workout/',web);
assert.match(activeSessionPage,/data-live/);
assert.match(activeSessionPage,/data-live-help/);
assert.match(activeSessionPage,/data-guide-rest/);
const demoPaths=[...activeSessionPage.matchAll(/data-video="(\/_astro\/[^"]+\.mp4)"/g)].map(m=>m[1]);
assert.equal(new Set(demoPaths).size,21);
for(const path of new Set(demoPaths))builtAsset(path);
assert.match(activeSessionPage,/<video [^>]*preload="none"/);
assert.doesNotMatch(activeSessionPage,/<video [^>]*src=/);
await send(gym,web,{id:session.id,action:'finish',fatigue:3,revision:2});
assert.match(await send('/workout/',web),/종목별 최고 기록/);
const savedGym=JSON.parse(await send('/api/',web));
assert.equal(savedGym.training.sessions.length,1);
assert.equal(savedGym.workout.length,1);
const target={action:'create',kind:'settings',height:172,goal:73,revision:0,submission:randomUUID()};
await send('/api/',web,target);
await send('/api/',web,target);
await send('/api/',web,{...target,goal:74,submission:randomUUID()},400);
const profile=JSON.parse(await send('/api/',web)).settings[0];
assert.equal(profile.goal,73);
assert.match(await send('/settings/',web),/data-revision="1"/);
// Changing the meal boundary must affect past meals consistently, without rewriting times.
await send('/api/',web,{...target,revision:1,mealStart:0,submission:randomUUID()});
assert.doesNotMatch(await send('/diet/?day=2026-01-01',web),/경계 확인/);
assert.match(await send('/diet/?day=2026-01-02',web),/30 kcal/);
const calendar=JSON.parse(await send('/api/',web));
assert.equal(calendar.diet.find(r=>r.time==='2026-01-02T00:33').mealDay,'2026-01-02');
const snacks={...recall,day:'2026-01-03',group:'간식'};
assert.equal(JSON.parse(await send('/api/foods/',web,snacks)).meals[0].items.length,2);
const change={...morning,action:'edit',readings:[{sys:111,dia:75,pulse:74}],submission:randomUUID()};
await send('/api/',web,change);
await send('/api/',web,change);
assert.match(await send('/health/',web),/111\/75/);
await send('/api/',web,{...change,action:'remove',revision:2,submission:randomUUID()});
assert.equal(JSON.parse(await send('/api/',web)).health.length,0);
await send(setup,web,{action:'disconnect'});
await send(hook,phone,test,403);
console.log('PASS: production build, browser setup, token isolation, webhook, user lock, deduplication and disconnect');
process.exit(0);

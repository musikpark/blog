import test from 'node:test';
import assert from 'node:assert/strict';
import {open,InputError} from '../src/lib/store.mjs';
import {searchFoods,saveFood,mealHistory} from '../src/lib/catalog.mjs';
import {parseLabel,reconcileLabel} from '../src/lib/label.mjs';
import {recipe, servingRow, amountText, pieceAmount, foodOrigin, sourceText} from '../src/lib/food.mjs';
import {totals} from '../src/lib/fields.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('meal recall respects the selected date, slot, source, serving and removal',()=>{
  const s=open(':memory:');
  const lunch={day:'2026-04-05',group:'점심',mode:'previous'};
  const previous=()=>mealHistory(s,lunch).meals;
  const frequent=()=>mealHistory(s,{...lunch,mode:'frequent'}).foods;
  const egg={name:'달걀프라이',code:'RDA-J0040000009m',basis:100,unit:'g',amount:46,pieceSize:46,pieces:1,kcal:206};
  const other={...egg,code:'D109-417000000-0001',kcal:200};
  const add=(day,items,group='점심')=>s.change({kind:'diet',action:'meal',group,time:day+'T12:00',items});
  add('2025-12-20',[egg]);
  add('2026-04-01',[{...egg,unit:'개',pieces:null,pieceSize:null},other]);
  add('2026-04-02',[egg,egg]);
  assert.deepEqual(frequent(),[]);
  add('2026-04-03',[egg],'저녁');
  add('2026-04-04',[{...egg,note:'이전 메모'},other]);
  const last=s.list('diet')[1];
  s.change({...last,action:'edit',pieces:2,amount:92});
  const two={...egg,pieces:2,amount:92};
  add('2026-04-05',[other]);
  add('2026-04-06',[egg]);
  assert.deepEqual(previous(),[{date:'2026-04-04',items:[two,other]},{date:'2026-04-02',items:[egg,egg]}]);
  assert.deepEqual(frequent(),[{item:other,count:3},{item:two,count:3}]);
  s.change({...s.list('diet')[2],action:'remove'});
  assert.deepEqual(previous()[0].items,[two]);
  assert.deepEqual(frequent(),[{item:two,count:3},{item:other,count:2}]);
  for(const input of [{day:'2026-02-31'},{group:'전체'},{mode:'invalid'}])
    assert.throws(()=>mealHistory(s,{...lunch,...input}),InputError);
  s.db.close();
});

test('meal recall bounds history and returns the most recent portions first',()=>{
  const s=open(':memory:');
  for(let i=1;i<=8;i++)s.change({kind:'diet',action:'meal',group:'아침',time:'2026-03-0'+i+'T08:00',
    items:Array.from({length:10},(_,j)=>({name:'밥'+j,amount:i*10,basis:100,kcal:150}))});
  const args={day:'2026-03-09',group:'아침'};
  const {meals}=mealHistory(s,{...args,mode:'previous'});
  const {foods}=mealHistory(s,{...args,mode:'frequent'});
  assert.equal(meals.length,5);
  assert.equal(meals[4].date,'2026-03-04');
  assert.equal(foods.length,8);
  assert.ok(foods.every(({item,count})=>item.amount===80&&count===8));
  s.db.close();
});

test('counts use a separate serving conversion and preserve nutrition across saves, copies and edits',()=>{
  const s=open(':memory:');
  const egg={name:'달걀, 부침(달걀프라이)',code:'RDA-J0040000009m',basis:100,unit:'g',kcal:206,protein:15.12};
  const item=servingRow(egg);
  assert.deepEqual([item.pieces,item.pieceSize,item.amount],[1,46,46]);
  const two=servingRow({...egg,pieces:2});
  assert.equal(two.amount,92);
  assert.equal(amountText(two),'2개 (약 92 g)');
  assert.equal(totals([two]).kcal,189.52);
  assert.equal(recipe([two]).kcal,189.52);
  const payload={kind:'diet',action:'meal',group:'점심',time:'2026-05-01T12:00'};
  s.change({...payload,items:[two]});
  const saved=s.list('diet')[0];
  assert.deepEqual(servingRow(saved),two);
  s.change({...saved,action:'edit',pieceSize:'50',amount:'100'});
  assert.equal(totals(s.list('diet')).kcal,206);
  assert.equal(servingRow(searchFoods(s,'','',null).foods[0]).pieceSize,50);
  for(const bad of [{amount:2},{pieces:0},{pieceSize:0},{pieceSize:''},{unit:'개'},{pieceSize:-46,pieces:-2}]){
    assert.throws(()=>s.change({...payload,items:[two,{...two,...bad}]}),InputError);
  }
  assert.equal(s.list('diet').length,1);
  assert.equal(pieceAmount(1.5,60),90);
  assert.equal(servingRow({...egg,amount:80}).pieces,undefined);
  assert.equal(servingRow({...egg,unit:'mL'}).pieces,undefined);
  assert.equal(servingRow({...egg,code:'P101-1234'}).pieces,undefined);
  assert.equal(servingRow({name:'바',unit:'개',basis:1,amount:2,kcal:100}).amount,2);
  s.db.close();
});

test('identical names retain separate sources and unit labels',()=>{
  const first={name:'달걀후라이',code:'D609-449000000-0001',unit:'mL',basis:100,kcal:178};
  const second={...first,code:'D709-449000000-0001',kcal:184};
  assert.equal(sourceText(first),'식약처 · 중고등학교 급식');
  assert.equal(sourceText(second),'식약처 · 산업체 급식');
  assert.ok(sourceText(first,true).includes(first.code));
  assert.equal(foodOrigin({code:'RDA-J0040000009m'}),'농촌진흥청 · 원재료');
  assert.equal(servingRow(first).amount,100);
  assert.equal(servingRow(first).pieces,undefined);
  const s=open(':memory:');
  s.change({kind:'diet',action:'meal',group:'점심',time:'2026-05-01T12:00',items:[servingRow(first),servingRow(second)]});
  assert.equal(searchFoods(s,'계란프라이','',null,'mine').foods.length,2);
  s.db.close();
});

test('Korean aliases and source filters keep raw ingredients distinct from dishes',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'fit-catalog-'));
  const prev=process.env.FIT_DATA;
  process.env.FIT_DATA=dir;
  const s=open(':memory:');
  t.after(()=>{
    if(prev==null)delete process.env.FIT_DATA;else process.env.FIT_DATA=prev;
    s.db.close();rmSync(dir,{recursive:true,force:true});
  });
  const {searchFoods:search}=await import('../src/lib/catalog.mjs?test');
  const rows=['달걀, 부침(달걀프라이)','전복, 둥근전복, 생것','닭고기, 가슴, 삶은것','달걀, 삶은것','멥쌀, 백미, 밥'];
  writeFileSync(join(dir,'ingredients.json'),JSON.stringify(rows.map((name,i)=>({name,code:'RDA-'+i,basis:100,unit:'g',kcal:100}))));
  s.db.exec('CREATE TABLE foods(code TEXT,term TEXT,data TEXT)');
  for(const [code,name] of [['D1','달걀후라이'],['D2','전복죽'],['P3','전복통조림']])
    s.db.prepare('INSERT INTO foods VALUES(?,?,?)').run(code,name,JSON.stringify({code,name}));
  const find=(q,type)=>search(s,q,'',s.db,type).foods.map(f=>f.name);
  for(const q of ['계란후라이','달걀 후라이','달걀프라이','계란 프라이'])
    assert.deepEqual(find(q),[rows[0],'달걀후라이']);
  assert.deepEqual(find('전복','ingredients'),[rows[1]]);
  assert.deepEqual(find('전복','dishes'),['전복죽']);
  assert.deepEqual(find('전복','products'),['전복통조림']);
  assert.deepEqual(find('삶은 닭가슴살'),[rows[2]]);
  assert.equal(find('삶은계란')[0],rows[3]);
  assert.equal(find('공기밥')[0],rows[4]);
});

test('one meal is atomic, retains individual amounts and can be edited independently',()=>{
  const s=open(':memory:');
  const base={kind:'diet',action:'meal',time:'2026-04-02T12:35',group:'점심'};
  const a={name:'예시 A',amount:50,basis:100,unit:'g',kcal:100,protein:7,note:'첫 음식'};
  const b={name:'예시 B',amount:150,basis:100,unit:'mL',kcal:40,kind:'body',group:'아침'};
  for (const items of [[],[a,null],[a,{...b,amount:0}],Array(101).fill(a)])
    assert.throws(()=>s.change({...base,items}),InputError);
  assert.equal(s.list('diet').length,0);
  s.change({...base,items:[a,b]});
  const rows=s.list('diet');
  assert.equal(rows.length,2);
  assert.ok(rows.every(r=>r.group===base.group&&r.time===base.time));
  assert.equal(s.list('body').length,0);
  assert.deepEqual(totals(rows),{kcal:110,protein:3.5});
  s.change({...rows[0],action:'edit',amount:100});
  assert.deepEqual(totals(s.list('diet')),{kcal:90,protein:3.5});
  assert.equal(s.list('diet')[1].note,'첫 음식');
  s.db.close();
});

test('label normalizes mass, per-pack units and percentages without guessing',()=>{
  assert.deepEqual(parseLabel('총 내용량 90g 100g 당 420 kcal 나트륨 340 mg 17% 탄수화물 65g 20% 당류 10g 지방 12g 포화지방 4g 트랜스지방 0g 단백질 13g'),
    {basis:100,unit:'g',pack:90,kcal:420,sodium:340,carb:65,sugar:10,fat:12,saturated:4,trans:0,protein:13});
  assert.deepEqual(parseLabel('총내용량 200mL 총 내용량당 76 kcal 칼슘 0.1g 나트륨 15%'),
    {basis:200,unit:'mL',pack:200,kcal:76,calcium:100});
  assert.deepEqual(parseLabel('Serving size 25 g Calories 100 Total Fat 3g Sodium 1,200 mg Protein 0 g'),
    {basis:25,unit:'g',kcal:100,fat:3,sodium:1200,protein:0});
  assert.deepEqual(parseLabel('포화지방 4g 당류 0g'),{saturated:4,sugar:0});
  assert.equal(parseLabel('탄수화물 10g 당류 5g').basis,undefined);
  assert.equal(parseLabel('나트륨 18%').sodium,undefined);
  const fixed=reconcileLabel('총 내용량 909\n탄수화물 66 9_ 20%\n단백질 13 09 24%','total 90g\ncarb 65g 20%\nprotein 13g 24%');
  assert.deepEqual(parseLabel(fixed),{unit:'g',pack:90,protein:13});
});
test('barcode lookup preserves leading zero, private updates leave past meals intact',()=>{
  const s=open(':memory:');
  const food={name:'예시 음료',barcode:'01234000',pack:350,basis:100,unit:'mL',kcal:60,protein:3,sugar:0};
  assert.ok(saveFood(s,{food,favorite:true}).ok);
  assert.equal(s.list('diet').length,0);
  const found=searchFoods(s,'','01234000',null).foods[0];
  assert.equal(found.favorite,true);
  assert.equal(found.sugar,0);
  assert.equal(found.carb,undefined);
  s.write({...found,amount:175,kind:'diet',time:'2026-12-01T10:00',group:'간식'});
  const replacement={...food,kcal:80};
  assert.equal(saveFood(s,{food:replacement}).conflict,true);
  saveFood(s,{food:replacement,replace:true});
  assert.equal(searchFoods(s,'예시음료','',null).foods[0].kcal,80);
  assert.equal(totals(s.list('diet')).kcal,105);
  assert.equal(s.list('diet')[0].unit,'mL');
  assert.throws(()=>saveFood(s,{food:{...food,unit:'bad'}}),InputError);
});
test('recipe sums known ingredients and does not invent missing nutrients',()=>{
  assert.deepEqual(recipe([{amount:45,basis:100,kcal:420,carb:65,sodium:340},{amount:1,basis:1,kcal:'20',carb:'0',sodium:''}]),{kcal:209,carb:29.25});
});

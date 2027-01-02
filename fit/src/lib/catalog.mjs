import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { directory, checked, requireValue } from './store.mjs';
import { normalizeFood, foodOnly, foodId, isFriedEgg } from './food.mjs';
import { choices } from './fields.mjs';
import {mealsBetween,shiftDay} from './mealDay.mjs';

export function mealHistory(s,{day,group,mode}) {
  requireValue(typeof day==='string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day &&
    choices.diet.includes(group) && ['previous','frequent'].includes(mode));
  const previous=mode==='previous';
  const end=previous?day:shiftDay(day,1);
  const rows=mealsBetween(s,shiftDay(end,-90),end,s.list('settings')[0]?.mealStart);
  const meals=new Map(), foods=new Map();
  for(const row of rows){
    const date=row.mealDay;
    // Never suggest a partial meal or reuse an old, mislabeled egg conversion.
    const invalid=isFriedEgg(row) && row.unit==='개' && row.basis===100;
    const item={...foodOnly(row),amount:row.amount};
    if(row.pieces)item.pieces=row.pieces;
    if(previous){
      if(row.group!==group)continue;
      if(!meals.has(date))meals.set(date,[]);
      const items=meals.get(date);
      if(invalid || items?.length>=100)meals.set(date,null);
      else items?.push(item);
    }else if(!invalid){
      const id=foodId(row)+':'+row.unit;
      if(!foods.has(id))foods.set(id,{item,slots:new Set()});
      foods.get(id).slots.add(date+row.group);
    }
  }
  if(previous)return {meals:[...meals].filter(([,items])=>items).sort(([a],[b])=>b.localeCompare(a)).slice(0,5)
    .map(([date,items])=>({date,items:items.reverse()}))};
  return {foods:[...foods.values()].filter(f=>f.slots.size>=2)
    .sort((a,b)=>b.slots.size-a.slots.size).slice(0,8)
    .map(({item,slots})=>({item,count:slots.size}))};
}
let national;
function nationalDB(){
  const path=join(directory(),'foods.db');
  if(!national && existsSync(path)) national=new DatabaseSync(path,{readOnly:true});
  return national;
}
export function saveFood(s,input) {
  const row=foodOnly(checked({...input.food,kind:'diet',time:'2000-01-01T00:00',group:'간식',amount:1}));
  const id=foodId(row);
  const existing=s.db.prepare('SELECT * FROM my_foods WHERE id=?').get(id);
  if(existing && input.replace!==true) return {conflict:true};
  const favorite=input.favorite==null ? existing?.favorite??0 : Number(input.favorite===true);
  s.db.prepare('INSERT OR REPLACE INTO my_foods VALUES(?,?,?,?)')
    .run(id,JSON.stringify(row),favorite,new Date().toISOString());
  return {ok:true};
}
const canonical = text => normalizeFood(text).replaceAll('계란','달걀').replaceAll('후라이','프라이');
const aliases = [
  ['달걀삶은것','삶은달걀 완숙달걀'], ['달걀생것','생달걀 날달걀'],
  ['달걀난백','달걀흰자'], ['달걀난황','달걀노른자'],
  ['닭고기가슴','닭가슴살'], ['닭고기다리','닭다리살'],
  ['멥쌀백미밥','쌀밥 흰밥 공기밥'], ['멥쌀현미밥','현미밥'],
  ['돼지고기삼겹살','삼겹살'], ['전복북방전복생것','참전복 생전복'],
];
let ingredients;
function ingredientIndex(){
  if(ingredients) return ingredients;
  const path=join(directory(),'ingredients.json');
  const rows=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):[];
  return ingredients=rows.map(food=>{
    const name=canonical(food.name);
    const terms=[name,...aliases.filter(([prefix])=>name.startsWith(prefix)).map(([,alias])=>alias)];
    return {food,name,term:terms.join(' ')};
  });
}
export function searchFoods(s,q='',barcode='',db=nationalDB(),filter='all') {
  requireValue(typeof q==='string' && q.length<=100 && typeof barcode==='string' && barcode.length<=80);
  requireValue(['all','ingredients','dishes','products','mine'].includes(filter));
  const key=canonical(q);
  const result=new Map();
  const add=(f,origin,favorite=false)=>{
    // An old entry with a relabeled unit must not hide the original catalog row.
    const id=foodId(f)+(f.code&&!f.barcode?':'+f.unit:'');
    if(result.has(id)) return;
    if(barcode && barcode!==f.barcode)return;
    result.set(id,{...foodOnly(f),origin,favorite});
  };
  const personal=barcode||filter==='all'||filter==='mine';
  function addPersonal(row,origin){
    const food=JSON.parse(row.data);
    if(barcode || canonical(food.name+' '+(food.maker||'')).includes(key))add(food,origin,!!row.favorite);
  }
  if(personal){
    const mine=s.db.prepare('SELECT * FROM my_foods ORDER BY favorite DESC,updated DESC').all();
    for(const f of mine) addPersonal(f,'내 식품');
  }
  if(barcode) {
    const known=s.food(barcode);
    if(known) add(known,'최근 기록');
  } else if(personal) {
    const last=s.db.prepare(`SELECT data,count(*) n,max(id) last_id FROM entries WHERE kind='diet' AND removed=0
      GROUP BY json_extract(data,'$.name'),json_extract(data,'$.barcode'),json_extract(data,'$.maker'),
        json_extract(data,'$.code'),json_extract(data,'$.unit')
      ORDER BY n DESC, last_id DESC`).all();
    for(const f of last) addPersonal(f,'최근 기록');
  }
  if(key && !barcode && (filter==='all'||filter==='ingredients')){
    const tokens=q.trim().split(/\s+/).map(canonical).filter(Boolean);
    const found=ingredientIndex().filter(({term})=>term.includes(key)||tokens.every(t=>term.includes(t)));
    const rank=({name,term})=>{
      if(name===key||name===key+'생것')return 0;
      if(!key.includes('내장')&&name.includes('내장'))return 6;
      if(term.includes(key)&&name.endsWith('생것'))return name.startsWith(key)?1:2;
      return term.includes(key)?3:4;
    };
    found.sort((a,b)=>rank(a)-rank(b)||a.name.length-b.name.length);
    for(const {food} of found.slice(0,filter==='all'?10:30))add(food,'원재료');
  }
  if(key && !barcode && db && ['all','dishes','products'].includes(filter)){
    const variants=[...new Set([key,key.replaceAll('달걀','계란')].flatMap(k=>[k,k.replaceAll('프라이','후라이')]))];
    const prefix=filter==='products'?'P':filter==='dishes'?'D':'';
    const found=db.prepare(`SELECT data,code FROM foods WHERE code LIKE ? AND (${variants.map(()=>'instr(term,?)>0').join(' OR ')})
      ORDER BY length(term),code LIMIT 30`).all(prefix+'%',...variants);
    for(const f of found)add(JSON.parse(f.data),f.code.startsWith('D')?'음식':'가공식품');
  }
  const foods=[...result.values()];
  if(key && filter==='all' && !barcode){
    const priority=f=>isFriedEgg(f)&&f.unit==='개'&&f.basis===100?8:
      f.favorite?0:f.origin==='내 식품'?1:f.origin==='원재료'?2:
      isFriedEgg(f)&&f.unit==='g'?2:
      canonical(f.name)===key?3:f.origin==='최근 기록'?4:5;
    foods.sort((a,b)=>priority(a)-priority(b));
  }
  return {foods:foods.slice(0,30),connected:!!db||ingredientIndex().length>0};
}

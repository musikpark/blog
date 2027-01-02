import { nutrients } from './fields.mjs';
export const normalizeFood = s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export const units=['g','mL','개','봉','인분'];
export const foodKeys=['name','maker','barcode','basis','unit','pack','pieceSize','code','asOf','report','source',...Object.keys(nutrients)];
export const foodOnly = row=>Object.fromEntries(foodKeys.filter(k=>row[k]!=null && row[k]!=='').map(k=>[k,row[k]]));
export const foodId = row=>row.barcode ? 'b:'+row.barcode : row.code ? 'c:'+row.code :
  'n:'+JSON.stringify([row.name.trim(),row.maker?.trim()||'']);
// A portion estimate is independent of the nutrition reference quantity.
// USDA SR 01128: one large fried egg, cooked weight. Never apply grams to mL.
const friedEggs=['RDA-J0040000009m','D109-417000000-0001'];
export const isFriedEgg = row=>friedEggs.includes(row.code) ||
  /^D[467]09-(417|449)000000-0001$/.test(row.code);
export const pieceDefault = row=>row.pieceSize || (row.unit==='g' && friedEggs.includes(row.code) ? 46 : null);
export const pieceAmount = (count,size)=>Math.round(count*size*1e6)/1e6;
export function servingRow(food){
  const row={...foodOnly(food),amount:food.amount??food.basis,note:food.note};
  if(food.pieces!=null && food.pieces!=='')row.pieces=food.pieces;
  if(food.amount==null && pieceDefault(row)){
    row.pieceSize=pieceDefault(row);
    row.pieces=row.pieces??1;
    row.amount=pieceAmount(row.pieces,row.pieceSize);
  }
  return row;
}
export function amountText(row){
  const amount=row.amount+' '+(row.unit||'g');
  return row.pieces ? row.pieces+'개 (약 '+amount+')' : amount;
}
const origins={D1:'가정식',D2:'외식',D3:'외식',D4:'외식',D5:'초등학교 급식',D6:'중고등학교 급식',D7:'산업체 급식',P1:'가공식품'};
export function foodOrigin(row,detail=false){
  if(row.code?.startsWith('RDA-'))
    return detail && row.source?.includes('농촌진흥청') ? row.source : '농촌진흥청 · 원재료';
  const category=origins[row.code?.slice(0,2)];
  if(category)return '식약처 · '+category;
  return row.source||'직접 입력';
}
export function sourceText(row,detail=false){
  const personal=['내 식품','최근 기록'].includes(row.origin)?row.origin:'';
  return [personal,foodOrigin(row,detail),row.maker,detail&&row.asOf,detail&&row.code].filter(Boolean).join(' · ');
}
export function recipe(items) {
  const sums={};
  for(const key of Object.keys(nutrients)){
    if (items.length && items.every(f=>f[key]!=null && f[key]!=='' && f.basis>0 && f.amount>0))
      sums[key]=Math.round(items.reduce((s,f)=>s+Number(f[key])*f.amount/f.basis,0)*1000)/1000;
  }
  return sums;
}

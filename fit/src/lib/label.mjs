// Extract candidates, never assign daily values (%) or mix volume and mass.
const labels = [
 ['sodium','나트륨|sodium','mg'], ['carb','탄수화물|totalcarbohydrates?|carbohydrates?','g'],
 ['sugar','당류|totalsugars?|sugars?','g'],['fiber','식이섬유|dietaryfi(?:ber|bre)','g'],
 ['trans','트랜스지방(?:산)?|transfat','g'],['saturated','(?<!불)포화지방(?:산)?|(?<!un)saturatedfat','g'],
 ['cholesterol','콜레스테롤|cholesterol','mg'],['protein','단백질|protein','g'],
 ['fat','(?<!트랜스|포화|불포화)지방(?!산)|totalfat','g'],
 ['potassium','칼륨|potassium','mg'],['iron','철분?|iron','mg'],['calcium','칼슘|calcium','mg'],
 ['vitaminC','비타민c|vitaminc','mg'],['vitaminD','비타민d|vitamind','μg'],
 ['vitaminA','비타민a|vitamina','μg']
];
export function parseLabel(text) {
  const t=text.normalize('NFKC').toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g,'$1')
    .replace(/(\d),(?=\d)/g,'$1.').replace(/[ \t\u00a0:|·]/g,'').replace(/㎉/g,'kcal');
  const result={};
  const pack=t.match(/(?:총내용량|총중량|netweight|netwt\.?)(\d+(?:\.\d+)?)(ml|g)/);
  const per=t.match(/(\d+(?:\.\d+)?)(ml|g)\)?(?:당(?!류)|기준)/) ||
    t.match(/(?:per|servingsize(?:\d+(?:pieces?|bars?|cookies?))?\(?|1회(?:제공|섭취)량\(?)(\d+(?:\.\d+)?)(ml|g)/);
  const total=/총(?:내용량|중량)(?:[\d.]+(?:g|ml))?당(?!류)|1봉지?당/.test(t);
  const amount=per || (total && pack);
  if (amount && +amount[1]>0) result.basis=+amount[1];
  const unit=per?.[2] || pack?.[2];
  if(unit) result.unit=unit==='ml'?'mL':'g';
  if(pack && pack[2]===unit && +pack[1]>0) result.pack=+pack[1];
  const kcal=t.match(/(\d+(?:\.\d+)?)kcal/)||t.match(/(?:열량|calories)(\d+(?:\.\d+)?)(?![\d.%])/);
  if(kcal)result.kcal=+kcal[1];
  for(const [k,name,u] of labels) {
    const match=t.match(new RegExp('(?:'+name+')(?:함량)?(?:\\n)?(\\d+(?:\\.\\d+)?)(mg|μg|mcg|ug|g)'));
    if (!match) continue;
    const scale={g:1e6,mg:1e3,μg:1,mcg:1,ug:1};
    const val=+match[1]*scale[match[2]]/scale[u];
    if (Number.isFinite(val) && val<=100000) result[k]=val;
  }
  return result;
}

// Mixed Korean/English OCR often reads a trailing 'g' as '9'.
// Only repair the unit if a second reading agrees on the number and row.
export function reconcileLabel(mixed,english) {
  const lines=t=>t.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const first=lines(mixed),second=lines(english);
  if(first.length!==second.length) return mixed;
  return first.map((line,i)=>{
    const amounts=[...second[i].matchAll(/(\d+(?:[.,]\d+)?)\s*(mg|g|ml)\b/ig)];
    if(amounts.length!==1 || /\d\s*(mg|g|ml)\b/i.test(line))return line;
    const [,number,unit]=amounts[0];
    const at=line.search(/\d/);
    if(at<0 || !line.slice(at).startsWith(number))return line;
    const rest=line.slice(at+number.length);
    const wrong=rest.match(/^\s*(?:09|0|9|49|q|g)_?(?=\s|$|당)/i);
    if(!wrong)return line;
    return line.slice(0,at)+number+unit+rest.slice(wrong[0].length);
  }).join('\n');
}

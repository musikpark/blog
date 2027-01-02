// Import the public JSON export of dataset 15100064. Build a new file offline.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,existsSync } from 'node:fs';
import { normalizeFood } from '../src/lib/food.mjs';
const [target,...files]=process.argv.slice(2);
if (!files.length || existsSync(target)) throw Error('Pass a new DB path followed by public JSON files');
const db=new DatabaseSync(target);
db.exec('CREATE TABLE foods(code TEXT PRIMARY KEY, term TEXT NOT NULL, data TEXT NOT NULL); BEGIN');
const put=db.prepare('INSERT INTO foods VALUES(?,?,?)');
const columns={kcal:'ENERC',carb:'CHOCDF',protein:'PROT',fat:'FATCE',sugar:'SUGAR',fiber:'FIBTG',
 sodium:'NAT',saturated:'FASAT',trans:'FATRN',cholesterol:'CHOLE',potassium:'K',calcium:'CA',iron:'FE',
 vitaminA:'VITA_RAE',vitaminC:'VITC',vitaminD:'VITD'};
for(const file of files) for(const r of JSON.parse(readFileSync(file,'utf8'))) {
  const basis=/^([\d.]+)\s*(g|ml)$/i.exec(r.NUT_CON_SRTR_QUA);
  if(!basis||!r.FOOD_NM||!r.FOOD_CD) throw Error('Unknown schema or unit');
  const name=r.FOOD_NM.replaceAll('_',' '),maker=[r.COMPANY_NM,r.MKR_NM,r.IMPTR_NM]
    .find(v=>v && v!=='해당없음') || '';
  const data={name,maker,basis:+basis[1],unit:basis[2].toLowerCase()==='g'?'g':'mL',
    source:r.TYPE_NM,code:r.FOOD_CD,asOf:r.CRTR_YMD,report:r.ITEM_MNFTR_RPT_NO};
  const pack=/^([\d.]+)\s*(g|ml)$/i.exec(r.FOOD_SIZE);
  if(pack && pack[2].toLowerCase()===basis[2].toLowerCase() && +pack[1]>0) data.pack=+pack[1];
  for(const [k,col] of Object.entries(columns)){
    const v=String(r[col]??'').trim();
    if(v && Number.isFinite(+v) && +v>=0) data[k]=+v;
  }
  put.run(data.code,normalizeFood(name+' '+maker),JSON.stringify(data));
}
db.exec('COMMIT; PRAGMA optimize');
console.log(db.prepare('SELECT count(*) n FROM foods').get(),db.prepare('PRAGMA quick_check').get());
db.close();

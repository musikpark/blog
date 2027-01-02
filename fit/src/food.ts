import {foodKeys, foodOnly, foodId, recipe, servingRow, amountText, pieceDefault, sourceText, isFriedEgg} from './lib/food.mjs';
import {servingControl} from './serving';
import {mealDay} from './lib/mealDay.mjs';
import {nutrients, totals, round} from './lib/fields.mjs';
import {parseLabel} from './lib/label.mjs';
import {picture, recognize, crop} from './label';

type Food=Record<string,any>;
const input=(f:HTMLFormElement,k:string)=>f.elements.namedItem(k) as HTMLInputElement;
const val=(f:HTMLFormElement,k:string)=>input(f,k).value;
const get=(f:HTMLFormElement,key:string)=>f.querySelector<HTMLElement>('[data-'+key+']')!;
const btn=(f:HTMLFormElement,key:string)=>get(f,key) as HTMLButtonElement;
const current=(f:HTMLFormElement)=>Object.fromEntries(new FormData(f)) as Food;
const baskets=new WeakMap<HTMLFormElement,Food[]>();
const draft=(f:HTMLFormElement)=>get(f,'draft') as HTMLFieldSetElement;
const macros=['kcal','carb','protein','fat'];
export function mealItems(f:HTMLFormElement){
  const rows=[...baskets.get(f)!];
  if(!draft(f).disabled) {
    const r=current(f);
    rows.push(servingRow(r));
  }
  return rows;
}
function summarize(f:HTMLFormElement){
  const rows=mealItems(f);
  const summary=get(f,'meal-summary');
  const submit=f.querySelector<HTMLButtonElement>('.primary')!;
  const edit=f.dataset.single==='true';
  submit.textContent=edit?'수정 저장':'식사 저장';
  if(!rows.length){summary.textContent='검색 결과에서 담기를 누르세요.';return}
  if(rows.some(r=>!(r.amount>0 && r.basis>0) || r.kcal==null)){
    summary.textContent='기준량, 먹은 양, 열량을 확인하세요.';return;
  }
  const sum=totals(rows);
  const amount=(k:string)=>sum[k]==null?'—':round(sum[k])+(rows.some(r=>r[k]==null)?'*':'');
  const title=document.createElement('b');
  title.textContent='음식 '+rows.length+'종 · '+amount('kcal')+' kcal';
  const line=document.createElement('small');
  line.textContent='탄 '+amount('carb')+' · 단 '+amount('protein')+' · 지 '+amount('fat')+' g';
  if(line.textContent.includes('*'))line.textContent+=' (* 일부 합산)';
  summary.replaceChildren(title,line);
}
async function api(body:Food){
  const res=await fetch('/api/foods/',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok) throw Error(data.error||'처리하지 못했습니다.');
  return data;
}
function describe(o:Food){
  return Object.entries(nutrients).filter(([k])=>o[k]!=null).map(([k,[label,u]])=>label+' '+o[k]+u).join(' · ');
}
export function portion(f:HTMLFormElement) {
  summarize(f);
  if(draft(f).disabled)return;
  const row=current(f);
  const out=get(f,'portion');
  out.textContent='';
  if(row.amount>0 && row.basis>0 && row.kcal!==''){
    const t=totals([row]);
    out.textContent=macros.filter(k=>row[k]!=='').map(k=>
      nutrients[k][0]+' '+round(t[k])+nutrients[k][1]).join(' · ');
  }
  for(const b of f.querySelectorAll<HTMLButtonElement>('[data-portion-size]'))
    b.disabled=b.dataset.portionSize!=='basis' && !(row.pack>0);
}
function drawDraftAmount(f:HTMLFormElement,row:Food){
  servingControl(get(f,'quantity'),row,'',()=>{
    for(const k of ['amount','pieces','pieceSize'])input(f,k).value=row[k]??'';
    get(f,'portion-hint').textContent= isFriedEgg(row)&&row.unit==='mL'
      ? '부피 기준 급식·외식 자료입니다. 개수로 간단히 기록하려면 원재료에서 달걀프라이를 선택하세요.'
      : isFriedEgg(row)&&row.unit==='개'&&+row.basis===100
        ? '기존에 100개 기준으로 기록됐습니다. 원재료에서 달걀프라이를 다시 선택하고 개수를 확인하세요.'
        : row.pieces?'한 개당 양은 크기에 맞게 조절하세요.':'';
  });
}
function setFood(f:HTMLFormElement,food:Food,visible=true) {
  draft(f).disabled=draft(f).hidden=!visible;
  const row=servingRow({unit:'g',basis:100,...food}) as Food;
  for(const k of foodKeys) input(f,k).value=row[k]??'';
  const unit=f.elements.namedItem('unit') as HTMLSelectElement;
  for(const option of unit.options)option.disabled=!!row.code&&option.value!==row.unit;
  input(f,'basis').readOnly=!!row.code;
  drawDraftAmount(f,row);
  (get(f,'favorite') as HTMLInputElement).checked=!!food.favorite;
  get(f,'source').textContent=sourceText(food,true);
  get(f,'save-status').textContent='';
  get(f,'results').hidden=true;
  get(f,'report').textContent='';
  portion(f);
}
export function resetFood(f:HTMLFormElement,row?:Food,edit=false,items:Food[]=[]) {
  f.dispatchEvent(new Event('clear-food'));
  f.dataset.single=String(edit);
  get(f,'recall').hidden=get(f,'add-food').hidden=get(f,'discard').hidden=edit;
  f.querySelector('h2')!.textContent=edit?'음식 수정':'식사 기록';
  baskets.set(f,items.map(servingRow));
  setFood(f,row||{},!!row);
  f.dispatchEvent(new Event('draw-meal'));
  f.querySelectorAll('details').forEach(el=>el.open=false);
  f.dispatchEvent(new Event('food-ready'));
}
export function setupFood(f:HTMLFormElement){
  const el=(k:string)=>get(f,k), button=(k:string)=>btn(f,k);
  const search=el('search') as HTMLInputElement, results=el('results'), report=el('report');
  const field=(k:string)=>el(k) as HTMLInputElement;
  const saveStatus=el('save-status');
  let seq=0, filter='all';
  const single=()=>f.dataset.single==='true';
  let removed:{row:Food,index:number}|undefined;
  function resetUndo(){
    removed=undefined;
    el('undo-box').hidden=true;
  }
  button('undo').onclick=()=>{
    if(!removed)return;
    baskets.get(f)!.splice(removed.index,0,removed.row);
    resetUndo();drawMeal();
  };
  function drawMeal(){
    const rows=baskets.get(f)!, list=el('items');
    el('meal').hidden=!rows.length;
    list.replaceChildren();
    rows.forEach((r,i)=>{
      const line=document.createElement('div'), name=document.createElement('div');
      const quantity=document.createElement('div');
      const kcal=document.createElement('small'), remove=document.createElement('button');
      line.className='meal-item';
      name.textContent=r.name;
      name.append(kcal);
      servingControl(quantity,r,r.name+' ',()=>{
        kcal.textContent=[+r.amount>0?round(+r.amount*r.kcal/r.basis)+' kcal':'—',sourceText(r)].join(' · ');
      });
      remove.type='button';remove.textContent='빼기';
      remove.setAttribute('aria-label',r.name+' 빼기');
      remove.onclick=()=>{
        removed={row:rows.splice(i,1)[0],index:i};
        report.textContent='';
        f.querySelector('[role=alert]')!.textContent='';
        el('undo-label').textContent='뺀 음식 · '+r.name;
        el('undo-box').hidden=false;
        drawMeal();
        button('undo').scrollIntoView({block:'nearest'});
      };
      line.append(name,quantity,remove);list.append(line);
    });
    summarize(f);
  }
  f.addEventListener('draw-meal',drawMeal);
  function addFoods(foods:Food[],fromDraft=false){
    clearTimeout(timer);seq++;
    const rows=baskets.get(f)!;
    if(rows.length+foods.length+Number(!fromDraft&&!draft(f).disabled)>100){
      f.querySelector('[role=alert]')!.textContent='한 번에 음식 100개까지 저장할 수 있습니다.';return;
    }
    const recalled=!!historyMode;
    f.querySelector('[role=alert]')!.textContent='';
    rows.push(...foods.map(servingRow));
    resetUndo();closeHistory();
    if(fromDraft)discard();
    drawMeal();search.value='';results.hidden=true;
    report.textContent='담았습니다 · '+(foods.length===1?foods[0].name:'음식 '+foods.length+'종');
    if(recalled)el('items').children[rows.length-foods.length].scrollIntoView({block:'nearest'});
    else {search.focus({preventScroll:true});search.scrollIntoView({block:'nearest'})}
  }
  function discard(){
    setFood(f,{},false);input(f,'note').value='';
    f.querySelector('[role=alert]')!.textContent='';
  }
  button('discard').onclick=discard;
  button('add-food').onclick=()=>{if(f.reportValidity())addFoods([current(f)],true)};
  function apply(food:Food){
    clearTimeout(timer);seq++;closeHistory();
    setFood(f,food);
    search.value='';
  }
  function choose(food:Food){
    if(!single()&&!draft(f).disabled&&val(f,'name')&&!el('recipe').hasAttribute('open') &&
        !confirm('아직 담지 않은 음식의 입력값을 바꿀까요?'))return;
    if(!single())input(f,'note').value='';
    if(single()&&food.unit===val(f,'unit')&&+val(f,'amount')>0&&
        (!val(f,'pieces')||foodId(current(f))===foodId(food))){
      food={...food,amount:val(f,'amount'),pieces:val(f,'pieces'),pieceSize:val(f,'pieceSize')||food.pieceSize};
    }else if(single()&&val(f,'unit')==='개'&&pieceDefault(food)&&+val(f,'amount')>0){
      food={...food,pieces:val(f,'amount')};
    }
    apply(food);
    (food.name?el('quantity').querySelector('input')!:input(f,'name')).focus();
    draft(f).scrollIntoView({block:'start'});
  }
  function setFilter(key:string){
    filter=key;
    for(const b of f.querySelectorAll<HTMLElement>('[data-filter]'))b.setAttribute('aria-pressed',String(key===b.dataset.filter));
  }
  const historyList=el('history-list'), historyStatus=el('history-status');
  let historyMode='',historyTurn=0;
  function closeHistory(){
    historyTurn++;historyMode='';
    el('history').hidden=historyList.hidden=true;
    historyList.replaceChildren();
    for(const k of ['previous','frequent'])button(k).setAttribute('aria-pressed','false');
  }
  function historyChoice(title:string,detail:string,items:Food[]){
    const line=document.createElement('div'), add=document.createElement('button');
    const hint=document.createElement('small'),action=document.createElement('b');
    add.type='button';
    action.textContent=items.length>1?'모두 담기':'담기';
    hint.textContent=detail;
    add.append(action,title+' · '+round(totals(items).kcal)+' kcal',hint);
    add.onclick=()=>addFoods(items);
    line.append(add);historyList.append(line);
  }
  async function recall(mode:string){
    const toggle=mode===historyMode;
    closeHistory();
    if(toggle)return;
    clearTimeout(timer);seq++;results.hidden=true;report.textContent='';
    const day=mealDay(val(f,'time'),Number(f.dataset.mealStart),val(f,'mealOverride'));
    const group=val(f,'group'),turn=historyTurn;
    if(!day){input(f,'time').reportValidity();return}
    historyMode=mode;button(mode).setAttribute('aria-pressed','true');
    el('history').hidden=false;
    historyStatus.textContent='기록을 찾고 있습니다…';
    try{
      const data=await api({action:'history',mode,day,group});
      if(turn!==historyTurn)return;
      if(mode==='previous'){
        historyStatus.textContent=data.meals.length?'이전 90일 · '+group+' · 메모 없이 담습니다.':
          '이전 90일 동안 불러올 '+group+' 기록이 없습니다.';
        for(const {date,items} of data.meals){
          historyChoice(date+' '+group,items.map((r:Food)=>r.name+' '+amountText(r)).join(' · '),items);
        }
      }else{
        historyStatus.textContent=data.foods.length?'최근 90일 · 마지막에 먹은 양으로 담습니다.':
          '최근 90일 동안 두 끼 이상 기록한 음식이 없습니다.';
        for(const {item,count} of data.foods){
          historyChoice(item.name,[count+'끼',amountText(item),sourceText(item)].join(' · '),[item]);
        }
      }
      historyList.hidden=!historyList.childElementCount;
      historyList.scrollTop=0;
    }catch{if(turn===historyTurn)historyStatus.textContent='식사 기록을 불러오지 못했습니다. 다시 시도해 주세요.'}
  }
  for(const k of ['previous','frequent'])button(k).onclick=()=>recall(k);
  for(const k of ['time','group','mealOverride'])input(f,k).addEventListener('input',closeHistory);
  async function lookup(mode:string){
    clearTimeout(timer);closeHistory();
    const barcode=mode==='barcode'?val(f,'barcode').trim():'';
    const q=mode==='name'?search.value.trim():'';
    if(mode==='barcode'&&!barcode){report.textContent='바코드 번호를 입력하세요.';return}
    const turn=++seq;
    results.hidden=true;
    report.textContent='검색 중…';
    try{
      const data=await api({action:'search',q,barcode,filter:mode==='library'?'mine':filter});
      if(turn!==seq)return;
      const foods:Food[]=data.foods;
      if(!foods.length){
        report.textContent=barcode?'처음 보는 바코드입니다. 사진 또는 직접 입력으로 등록하세요.':
          q?(data.connected?'일치하는 식품이 없습니다. 짧은 이름으로 검색해 보세요.':'공공 DB 연결 전입니다. 직접 등록할 수 있습니다.'):'저장된 식품이 없습니다.';
        return;
      }
      if(barcode){choose(foods[0]);return}
      results.replaceChildren();
      report.textContent='';
      for(const food of foods){
        const line=document.createElement('div'),item=document.createElement('button'), info=document.createElement('small');
        item.type='button';
        item.textContent=(food.favorite?'★ ':'')+food.name;
        const size=pieceDefault(food);
        const source=document.createElement('small');
        const duplicate=foods.some(other=>other!==food&&other.name===food.name&&sourceText(other)===sourceText(food));
        source.textContent=[sourceText(food),duplicate&&food.code].filter(Boolean).join(' · ');
        source.className='food-origin';
        info.textContent=[food.basis+(food.unit||'g')+'당 '+(food.kcal??'—')+' kcal',
          food.protein!=null?'단백질 '+food.protein+'g':'',food.pack?'총 '+food.pack+food.unit:''].filter(Boolean).join(' · ');
        item.append(source,info);
        if(size&&food.kcal!=null){
          const estimate=document.createElement('small');
          estimate.className='piece-estimate';
          estimate.textContent='1개 ≈ '+size+food.unit+' · '+round(size*food.kcal/food.basis)+' kcal';
          item.append(estimate);
        }
        item.onclick=()=>choose(food);
        line.append(item);
        if(!single() && !f.querySelector<HTMLDetailsElement>('[data-recipe]')!.open && food.kcal!=null){
          const add=document.createElement('button');
          add.type='button';add.textContent=size?'1개 담기':'담기';
          add.setAttribute('aria-label',[food.name,source.textContent,add.textContent].join(' '));
          add.onclick=()=>addFoods([food]);
          line.append(add);
        }
        results.append(line);
      }
      results.hidden=false;
    }catch{if(turn===seq)report.textContent='식품 검색에 실패했습니다. 로그인 상태를 확인하세요.'}
  }
  button('blank').onclick=()=>choose({barcode:val(f,'barcode')});
  for(const b of f.querySelectorAll<HTMLButtonElement>('[data-filter]'))b.onclick=()=>{
    closeHistory();setFilter(b.dataset.filter!);
    if(search.value.trim())lookup('name');
    else {seq++;results.hidden=true;search.focus();report.textContent='검색할 식품명을 입력하세요.'}
  };
  button('lookup').onclick=()=>lookup('name');
  button('library').onclick=()=>{clearTimeout(timer);setFilter('all');search.value='';lookup('library')};
  button('find').onclick=()=>lookup('barcode');
  for(const control of [search,input(f,'barcode')])control.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();lookup(control===search?'name':'barcode')}
  };
  let timer:number;
  search.oninput=()=>{
    clearTimeout(timer);seq++;closeHistory();results.hidden=true;
    if(search.value.trim())timer=window.setTimeout(()=>lookup('name'),300);
    else {results.hidden=true;report.textContent=''}
  };
  if('BarcodeDetector' in window){
    button('scan').hidden=false;
    const camera=field('camera');
    button('scan').onclick=()=>camera.click();
    camera.onchange=async()=>{
      const file=camera.files?.[0];if(!file)return;
      camera.value='';
      try{
        const image=await createImageBitmap(file);
        const [code]=await new (window as any).BarcodeDetector({formats:['ean_8','ean_13','upc_a','upc_e']}).detect(image).finally(()=>image.close());
        if(!code)throw Error();
        input(f,'barcode').value=code.rawValue;
        await lookup('barcode');
      }catch{report.textContent='바코드를 직접 입력해 주세요.'}
    };
  }
  input(f,'unit').oninput=()=>{
    const row=current(f);
    const basis=['g','mL'].includes(row.unit)?100:1;
    if(row.basis==='100'||row.basis==='1')input(f,'basis').value=String(basis);
    drawDraftAmount(f,{unit:row.unit,amount:val(f,'basis'),basis:val(f,'basis')});
  };
  for(const b of f.querySelectorAll<HTMLButtonElement>('[data-portion-size]')) b.onclick=()=>{
    const amount=b.dataset.portionSize==='basis'?val(f,'basis'):String(+val(f,'pack')/(b.dataset.portionSize==='half'?2:1));
    drawDraftAmount(f,{...current(f),amount,pieces:''});
    portion(f);
  };
  const save=button('save-food');
  save.onclick=async()=>{
    const body={action:'save',food:foodOnly(current(f)),favorite:field('favorite').checked};
    save.disabled=true;
    try{
      const res=await api(body);
      if(res.conflict){
        if(!confirm('내 식품의 기존 정보를 교체할까요? 이전 식사 기록은 유지됩니다.'))return;
        await api({...body,replace:true});
      }
      saveStatus.textContent='내 식품에 저장했습니다. 식사 기록은 별도로 저장하세요.';
    }catch(err){saveStatus.textContent=err instanceof Error?err.message:'식품 저장 실패'}
    finally{save.disabled=false}
  };
  const ingredients:Food[]=[];
  const recipeMsg=el('recipe-status');
  function drawRecipe(){
    const list=el('ingredients');
    list.replaceChildren();
    ingredients.forEach((r,i)=>{
      const line=document.createElement('div'), remove=document.createElement('button');
      line.className='line';line.textContent=r.name+' · '+amountText(r);
      remove.type='button';remove.textContent='빼기';
      remove.onclick=()=>{ingredients.splice(i,1);drawRecipe()};
      line.append(remove);list.append(line);
    });
    recipeMsg.textContent=ingredients.length?'합계 '+recipe(ingredients).kcal+' kcal · 모든 재료에 값이 있는 항목만 합산합니다.':'';
  }
  button('add-ingredient').onclick=()=>{
    if(draft(f).disabled){
      recipeMsg.textContent='먼저 검색 결과의 식품명을 누르거나 직접 입력해 주세요.';
      return;
    }
    const r=current(f);
    if(!r.name.trim()||r.kcal===''||!f.checkValidity()){recipeMsg.textContent='식품명, 열량과 사용량을 확인하세요.';return}
    ingredients.push(r);drawRecipe();apply({});input(f,'note').value='';
    if(!single())discard();
    search.focus();
  };
  button('combine').onclick=()=>{
    const name=field('recipe-name').value.trim(), basis=Number(field('yield').value);
    if(!ingredients.length||!name||!(basis>0 && basis<=100000)){recipeMsg.textContent='재료, 레시피 이름과 총량을 확인하세요.';return}
    if(!draft(f).disabled && val(f,'name') && !confirm('입력 중인 식품을 레시피로 바꿀까요? 재료로 추가하지 않은 식품은 합계에 포함되지 않습니다.'))return;
    apply({name,basis,pack:basis,unit:field('yield-unit').value,source:'내 레시피',...recipe(ingredients)});
    recipeMsg.textContent='레시피를 적용했습니다. 내 식품에 저장하면 다시 사용할 수 있습니다.';
    input(f,'name').focus();
  };
  const reader=el('reader'),canvas=el('preview') as HTMLCanvasElement,box=el('rect');
  const message=el('progress'),raw=el('text') as HTMLTextAreaElement,review=el('confirm');
  const read=button('read');
  let job=0, selection:number[]=[],start:number[]=[];
  function clearPhoto(){
    job++;
    reader.hidden=review.hidden=box.hidden=true;
    message.textContent=raw.value='';
    canvas.width=canvas.height=0;
    selection=[];start=[];
  }
  const dialog=f.closest('dialog')!;
  let original='',saved=false;
  const snapshot=()=>JSON.stringify([current(f),ingredients,field('recipe-name').value,field('yield').value,raw.value]);
  const changed=()=>!saved && (!!baskets.get(f)?.length || snapshot()!==original);
  const leave=(e:BeforeUnloadEvent)=>{
    if(dialog.open&&changed()){e.preventDefault();e.returnValue=true}
  };
  f.addEventListener('food-ready',()=>{
    original=snapshot();saved=false;
    window.addEventListener('beforeunload',leave);
  });
  f.addEventListener('meal-saved',()=>{saved=true});
  dialog.addEventListener('cancel',e=>{
    if(f.querySelector<HTMLButtonElement>('.primary')!.disabled ||
      (changed()&&!confirm('저장하지 않은 식사 내용을 버리고 닫을까요?')))e.preventDefault();
  });
  f.addEventListener('clear-food',()=>{
    clearTimeout(timer);seq++;closeHistory();resetUndo();setFilter('all');clearPhoto();ingredients.length=0;drawRecipe();
    window.removeEventListener('beforeunload',leave);
  });
  dialog.addEventListener('close',()=>f.dispatchEvent(new Event('clear-food')));
  button('cancel-photo').onclick=clearPhoto;
  button('whole').onclick=()=>{selection=[];box.hidden=true};
  for(const [b,k] of [['photo','capture'],['album','file']]){
    const pick=field(k);
    button(b).onclick=()=>pick.click();
    pick.onchange=async()=>{
      const image=pick.files?.[0];if(!image)return;
      pick.value='';clearPhoto();
      try{
        await picture(image,canvas);
        reader.hidden=false;
        reader.scrollIntoView({block:'nearest'});
      }catch{report.textContent='사진을 열지 못했습니다. JPG나 PNG를 선택해 주세요.'}
    };
  }
  const point=(e:PointerEvent)=>{
    const r=canvas.getBoundingClientRect();
    return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];
  };
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);start=point(e)};
  canvas.onpointermove=e=>{
    if(!start.length)return;
    const [x,y]=point(e),[a,b]=start,w=Math.abs(x-a),h=Math.abs(y-b),l=Math.min(x,a),t=Math.min(y,b);
    if(w<0.03||h<0.03)return;
    selection=[l*canvas.width,t*canvas.height,w*canvas.width,h*canvas.height];
    box.hidden=false;
    Object.assign(box.style,{left:l*100+'%',top:t*100+'%',width:w*100+'%',height:h*100+'%'});
  };
  canvas.onpointercancel=canvas.onpointerup=()=>{start=[]};
  function preview(){
    const data=parseLabel(raw.value);
    const missing=['kcal','carb','protein','fat'].filter(k=>data[k]==null).map(k=>nutrients[k][0]);
    el('candidates').textContent=[data.basis?'기준 '+data.basis+data.unit:'기준량 직접 확인 필요',
      data.pack?'총 '+data.pack+data.unit:'',describe(data)||'읽힌 영양성분이 없습니다.',missing.length?'직접 확인 필요 — '+missing.join(', '):''].filter(Boolean).join(' · ');
    button('apply').disabled=!describe(data);
  }
  raw.oninput=preview;
  read.onclick=async()=>{
    const id=++job;read.disabled=true;review.hidden=true;
    try{
      const target=document.createElement('canvas');
      crop(canvas,target,selection.length?selection:[0,0,canvas.width,canvas.height]);
      const text=await recognize(target,s=>{if(job===id)message.textContent=s});
      if(job!==id)return;
      raw.value=text;
      preview();review.hidden=false;
      message.textContent='읽은 내용과 포장지를 대조한 뒤 적용하세요.';
      raw.scrollIntoView({block:'nearest'});
    }catch{if(job===id)message.textContent='인식하지 못했습니다. 밝은 곳에서 표를 정면으로 다시 찍어 주세요.'}
    finally{read.disabled=false}
  };
  button('apply').onclick=()=>{
    const data=parseLabel(raw.value);
    apply({name:val(f,'name'),maker:val(f,'maker'),barcode:val(f,'barcode'),source:'포장지',basis:'',...data});
    clearPhoto();
    report.textContent='포장지와 수치를 비교하고 빈 항목을 채워 주세요.';
    if(!val(f,'name'))input(f,'name').focus();
    else input(f,'basis').focus();
  };
}

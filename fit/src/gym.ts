import {move,suggestion,levels,program,isAssisted} from './lib/training.mjs';
import {setupGuide} from './exerciseGuide';
type Row=Record<string,any>;
const root=document.querySelector<HTMLElement>('[data-gym]');
if(root)setupGym(root);
function setupGym(gym:HTMLElement){
const {state,today,stats,training}=JSON.parse(gym.dataset.gym!);
let {plan,session}=state;
let drift=state.now-Date.now(),busy=false,slot=session?.focus??0;
const now=()=>Date.now()+drift;
const find=(key:string)=>gym.querySelector<HTMLElement>('[data-'+key+']')!;
const form=(key:string)=>gym.querySelector<HTMLFormElement>('form[data-task="'+key+'"]')!;
const field=(f:HTMLFormElement,k:string)=>f.elements.namedItem(k) as HTMLInputElement;
const text=(k:string,v:string)=>find(k).textContent=v;
const el=(tag:string,v='')=>{const item=document.createElement(tag);item.textContent=v;return item};
const action=(label:string,click:()=>void)=>{
  const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=click;return b;
};
// Keep unfinished sets separate from saved records, scoped to this tab and session.
const draftKey='fit.gymDraft';
const drafts=new Map<number,Row>();
const liftName=(i:number)=>session.moves[i]?.name??'유산소';
setupGuide(gym,()=>({
  name:session?.moves[slot]?.name??(form('cardio')?field(form('cardio'),'name').value.trim():''),
  canEdit:!!session?.running&&!!session.moves[slot]&&!!find('live'),
  profile:(name:string)=>plan.profiles.find((p:Row)=>p.name===name)?.note||''
}));
const fingerprint=(i:number)=>JSON.stringify([liftName(i),session.logs.filter((r:Row)=>r.gym.slot===i).map((r:Row)=>r.id)]);
function remember(){
  try{
    if(!drafts.size)sessionStorage.removeItem(draftKey);
    else sessionStorage.setItem(draftKey,JSON.stringify({started:session.started,expires:Date.now()+21600000,entries:[...drafts]}));
  }catch{}
}
try{
  const saved=JSON.parse(sessionStorage.getItem(draftKey)||'null');
  if(session&&saved?.started===session.started&&saved.expires>Date.now()){
    for(const [i,draft] of saved.entries){
      if(Number.isInteger(i)&&i>=0&&i<=session.moves.length&&draft.mark===fingerprint(i))drafts.set(i,draft);
    }
  }else sessionStorage.removeItem(draftKey);
}catch{}
function stash(f:HTMLFormElement){
  const values=Object.fromEntries(new FormData(f));
  const pending=f===form('set')?values.reps||values.rir||values.load!==field(f,'load').defaultValue:
    Object.entries(values).some(([k,v])=>v!==field(f,k).defaultValue);
  if(pending)drafts.set(slot,{mark:fingerprint(slot),values});
  else drafts.delete(slot);
  const current=find('lineup').children[slot]?.querySelector('span');
  if(current)current.textContent=liftName(slot)+(pending?' · 입력 중':'');
  remember();
}
function restore(f:HTMLFormElement){
  const draft=drafts.get(slot);
  if(!draft||draft.mark!==fingerprint(slot))return;
  for(const control of f.querySelectorAll<HTMLInputElement>('input[name]')){
    control.value=draft.values[control.name]??'';
  }
}
function message(msg:string){
  const dialog=gym.querySelector('dialog[open] [role=alert]');
  if(dialog){dialog.textContent=msg;return}
  const alert=find('gym-error');
  alert.hidden=!msg;alert.textContent=msg;
}
async function save(task:string,values:Row={}){
  if(busy)return;
  busy=true;message('');
  const buttons=[...gym.querySelectorAll<HTMLButtonElement>('button:enabled')];
  buttons.forEach(b=>b.disabled=true);
  try{
    const res=await fetch('/api/gym/',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...values,action:task,day:today,slot,id:session?.id,revision:session?.revision??plan.revision})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'저장 실패');
    if(['start','finish','plan'].includes(task)){
      drafts.clear();remember();
      if(task==='finish'&&session.day!==today)location.search='?day='+session.day;
      else location.reload();
      return;
    }
    drift=data.now-Date.now();session=data.session;plan=data.plan;
    const messages:Row={profile:'기구 설정을 저장했습니다.',set:'세트를 저장했습니다.',cardio:'유산소 기록을 저장했습니다.',replace:'오늘의 종목을 바꿨습니다.'};
    text('feedback',messages[task]||'');
    if(task==='set'||task==='cardio'||task==='replace'){
      drafts.delete(slot);remember();slot=session.focus;
    }
    if(task==='cardio')form('cardio').reset();
    if(task==='rest')tick();
    else if(task==='profile'){
      text('seat',profile()?.note||'');
      fillGuidance();
      (find('machine') as HTMLDetailsElement).open=false;
    }else if(task==='pause'||task==='resume')showTimer();
    else draw();
    if(task==='set'||task==='cardio')gym.scrollIntoView({block:'start'});
  }catch(err){
    message(err instanceof Error && !(err instanceof TypeError||err instanceof SyntaxError)?err.message:
      '저장 여부를 확인하지 못했습니다. 연결과 로그인을 확인한 뒤 새로고침하세요.');
  }finally{
    buttons.forEach(b=>b.disabled=false);busy=false;
  }
}
const level=find('level') as HTMLSelectElement;
function previewPlan(){
  const preview=gym.querySelector<HTMLElement>('[data-preview-plan]:not([hidden])')!;
  const type=preview.dataset.previewPlan!;
  find('dose').hidden=find('advice').hidden=type==='cardio';
  if(type==='cardio')return;
  const total=(moves:Row[])=>moves.reduce((n,m)=>n+m.sets,0);
  for(const option of level.options){
    const {moves}=program(plan,today,type,option.value);
    option.textContent=levels[option.value]+' · '+total(moves)+'세트'+(option.value===training.level?' (기본)':'');
  }
  const {moves,minutes,rir}=program(plan,today,type,level.value);
  preview.querySelector('[data-total]')!.textContent=moves.length+'종목 · '+total(moves)+'세트 · 유산소 '+minutes+'분';
  preview.querySelector('[data-goal]')!.textContent='RIR '+(rir===4?'4~5':'3')+'회 · '+(
    level.value==='build'?'첫 세 종목은 최대 2세트':level.value==='full'?'루틴에 설정한 세트 수':'각 종목 1세트');
  preview.querySelectorAll('li small').forEach((node,i)=>{
    const m=moves[i];node.textContent=m.sets+'세트 × '+m.min+'~'+m.max+'회';
  });
}
if(level){level.onchange=previewPlan;previewPlan()}
for(const b of gym.querySelectorAll<HTMLButtonElement>('[data-type]'))b.onclick=()=>{
  for(const tab of gym.querySelectorAll<HTMLElement>('[data-type]'))tab.setAttribute('aria-pressed',String(tab===b));
  for(const preview of gym.querySelectorAll<HTMLElement>('[data-preview-plan]'))preview.hidden=preview.dataset.previewPlan!==b.dataset.type;
  previewPlan();
};
for(const b of gym.querySelectorAll<HTMLButtonElement>('[data-begin]'))b.onclick=()=>save('start',{
  type:b.dataset.begin,level:b.dataset.begin==='cardio'?'intro':level.value
});

function addMove(type:string,m:Row){
  const list=find('moves="'+type+'"'),box=el('div');box.className='move-config';
  const header=el('div'),numbers=el('div');
  header.className='actions';numbers.className='settings-grid';
  const name=document.createElement('input');
  name.required=true;name.maxLength=80;name.value=m.name;name.name='name';name.placeholder='종목명';
  name.setAttribute('aria-label','종목명');name.setAttribute('list','movements');
  const up=action('↑',()=>{if(box.previousElementSibling)list.insertBefore(box,box.previousElementSibling)});
  const down=action('↓',()=>{if(box.nextElementSibling)list.insertBefore(box.nextElementSibling,box)});
  up.setAttribute('aria-label','위로');down.setAttribute('aria-label','아래로');
  header.append(name,up,down,action('빼기',()=>box.remove()));
  for(const [key,label,min,max] of [['sets','세트',1,10],['min','최소 회',1,100],['max','최대 회',1,100],['rest','휴식 초',15,600]] as const){
    const wrapper=el('label',label),input=document.createElement('input');
    Object.assign(input,{type:'number',name:key,min,max,value:m[key],required:true,inputMode:'numeric'});
    wrapper.append(input);numbers.append(wrapper);
  }
  box.append(header,numbers);list.append(box);
  if(!m.name)name.focus();
}
if(find('config')){
  find('config').onclick=()=>{
    for(const type of ['A','B']){
      find('moves="'+type+'"').replaceChildren();
      plan.routines[type].forEach((m:Row)=>addMove(type,m));
    }
    field(form('plan'),'anchor').value=plan.anchor;
    const dialog=find('planner') as HTMLDialogElement;
    dialog.showModal();dialog.scrollTop=0;message('');
  };
  for(const b of gym.querySelectorAll<HTMLButtonElement>('[data-append]'))b.onclick=()=>addMove(b.dataset.append!,move(''));
}
function editedPlan(type:string){
  return [...find('moves="'+type+'"').children].map(row=>Object.fromEntries([...row.querySelectorAll('input')].map(i=>[i.name,i.value])));
}
for(const f of gym.querySelectorAll<HTMLFormElement>('[data-task]'))f.onsubmit=e=>{
  e.preventDefault();
  const values:Row=Object.fromEntries(new FormData(f));
  const task=f.dataset.task!;
  if(task==='replace'&&drafts.has(slot)&&!confirm('종목을 바꾸면 이 종목에 입력 중인 값이 사라집니다. 바꿀까요?'))return;
  if(task==='finish')for(const key of ['pain','soreness','clean'])values[key]=field(f,key).checked;
  if(task==='plan')values.routines={A:editedPlan('A'),B:editedPlan('B')};
  save(task,values);
};
const elapsed=()=>session.elapsed+(session.running?Math.max(0,now()-session.running):0);
const left=()=>Math.max(0,Math.ceil((session.restUntil-now())/1000));
const clock=(seconds:number)=>[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
function tick(){
  text('elapsed',clock(Math.floor(elapsed()/1000)));
  const remaining=left();
  find('break').hidden=!remaining;
  find('guide-rest').hidden=!remaining;
  if(remaining)text('guide-rest','휴식 '+clock(remaining));
  if(remaining)text('remaining','휴식 '+clock(remaining));
}
function showTimer(){
  text('pause',session.running?'일시정지':'재개');
  find('paused').hidden=!!session.running;
  find('live').hidden=!session.running;tick();
}
function profile(){
  return plan.profiles.find((p:Row)=>p.name===session.moves[slot]?.name);
}
const records=(index:number)=>session.logs.filter((r:Row)=>r.gym.slot===index);
function fillGuidance(){
  const m=session.moves[slot],last=stats.find((s:Row)=>s.name===m.name)?.last??[];
  const assisted=isAssisted(m.name);
  text('load-title',assisted?'보조 (kg)':'중량 (kg)');
  const recent=last.length===2&&last.every((rows:Row[])=>Date.parse(session.day)-Date.parse(rows[0].day)<=21*86400000);
  const hint=assisted?{load:last[0]?.[0]?.load,text:'보조 무게를 기록하세요. 숫자가 클수록 몸을 더 많이 받쳐 줍니다.'}:
    suggestion(m,session.rir,last,profile()?.increment,recent&&!training.caution);
  text('recommend',hint.text);
  text('last-set',last.length?'직전 운동 · '+last[0].map((r:Row)=>r.load+' kg × '+r.reps+'회'+(r.sets>1?' × '+r.sets+'세트':'')).join(' / '):'첫 기록');
  return hint.load;
}
function quickValues(m:Row){
  const set=form('set');
  const values=[...new Set([m.min,Math.floor((m.min+m.max)/2),m.max])];
  for(const [key,numbers] of [['reps',values],['rir',[1,2,3,4,5]]] as const){
    const host=find(key),input=field(set,key);
    host.replaceChildren(el('small',key==='reps'?'반복':'RIR'));
    for(const n of numbers){
      const b=action(n+(key==='reps'?'회':''),()=>{
        input.value=key==='rir'&&input.value===String(n)?'':String(n);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      b.dataset.value=String(n);
      b.setAttribute('aria-label',(key==='reps'?'반복 ':'RIR ')+n+'회');
      host.append(b);
    }
  }
  markValues();
}
function markValues(){
  for(const key of ['reps','rir']){
    const value=field(form('set'),key).value;
    for(const b of find(key).querySelectorAll<HTMLElement>('button'))b.setAttribute('aria-pressed',String(value===b.dataset.value));
  }
}
function go(i:number){
  slot=i;draw();text('feedback','');gym.scrollIntoView({block:'start'});
}
function draw(){
  showTimer();
  const {moves,logs,rir}=session;
  const m=moves[slot],current=records(slot);
  const sum=logs.filter((r:Row)=>r.group==='근력').length;
  const mins=Number(logs.reduce((n:number,r:Row)=>n+(r.group==='유산소'?r.minutes:0),0).toFixed(3));
  const done=moves.filter((r:Row,i:number)=>records(i).length>=r.sets).length;
  const target=moves.reduce((n:number,m:Row)=>n+m.sets,0);
  const credited=moves.reduce((n:number,m:Row,i:number)=>n+Math.min(m.sets,records(i).length),0);
  const progress=(credited+Math.min(1,mins/session.minutes))/(target+1);
  find('meter').style.width=100*progress+'%';
  text('progress-label',(moves.length?done+'/'+moves.length+'종목 · '+credited+'/'+target+'세트'+(sum>credited?' (추가 '+(sum-credited)+')':'')+' · ':'')+'유산소 '+mins+' / '+session.minutes+'분');
  const latest=logs.at(-1);
  find('latest').hidden=!latest;
  if(latest){
    text('log-label',latest.name+' · '+(latest.group==='근력'?latest.load+' kg × '+latest.reps+'회':latest.minutes+'분'));
    find('fix').dataset.edit=JSON.stringify(latest);
  }
  text('current',m?m.name:'유산소');
  find('next').hidden=!m;
  find('next').onclick=()=>go(slot+1);
  find('lift').hidden=!m;find('aerobic').hidden=!!m;
  const list=find('lineup');
  list.replaceChildren();
  [...moves,{name:'유산소'}].forEach((item:Row,i:number)=>{
    const b=action('',()=>go(i)),a=i===moves.length;
    const n=records(i).length;
    const completed=a?mins>=session.minutes:n>=item.sets;
    b.append(el('b',completed?'✓':String(i+1)),el('span',item.name+(drafts.has(i)?' · 입력 중':'')),
      el('small',a?mins+'/'+session.minutes+'분':n+'/'+item.sets+'세트'));
    b.setAttribute('aria-pressed',String(i===slot));list.append(b);
  });
  if(m){
    const p=profile();
    const previousLoad=fillGuidance();
    text('prescription',m.sets+'세트 × '+m.min+'~'+m.max+'회 · RIR '+(rir===4?'4~5':rir)+'회 · 휴식 '+m.rest+'초');
    text('seat',p?.note||'');
    field(form('profile'),'note').value=p?.note??'';
    field(form('profile'),'increment').value=p?.increment||'';
    for(const k of ['machine','replace'])(find(k) as HTMLDetailsElement).open=false;
    find('replace').hidden=current.length>0;
    form('replace').reset();
    const set=form('set');
    field(set,'load').defaultValue=String(current.at(-1)?.load??previousLoad??'');
    set.reset();
    field(set,'reps').value='';field(set,'reps').placeholder=m.min+'~'+m.max;
    field(set,'rir').value='';
    set.hidden=current.length>=10;
    restore(set);quickValues(m);
    text('complete',current.length>=m.sets?'추가 세트 완료':(current.length+1)+'세트 완료');
  }else{
    form('cardio').reset();
    restore(form('cardio'));
  }
  const log=find('done');
  log.replaceChildren();
  current.forEach((r:Row,i:number)=>{
    const line=el('div'),controls=el('div');line.className='line';controls.className='actions';
    const edit=action('수정',()=>{}),remove=action('삭제',()=>{});
    edit.dataset.edit=JSON.stringify(r);
    remove.dataset.remove=JSON.stringify({kind:'workout',id:r.id,revision:r.revision});
    const detail=m?[(i+1)+'세트',r.load+' kg × '+r.reps+'회',r.rir!=null&&'RIR '+r.rir]:
      [r.name,r.minutes+'분',r.distance!=null&&r.distance+'km',r.speed!=null&&r.speed+'km/h',r.incline!=null&&r.incline+'%',r.level!=null&&'강도 '+r.level];
    controls.append(edit,remove);
    line.append(el('span',detail.filter(Boolean).join(' · ')),controls);log.append(line);
  });
}
if(find('live')){
  for(const f of [form('set'),form('cardio')]){
    f.oninput=()=>{stash(f);if(f===form('set'))markValues()};
    for(const n of f.querySelectorAll<HTMLInputElement>('input[type=number]'))n.onfocus=()=>n.select();
  }
  draw();
  window.setInterval(tick,1000);
  find('pause').onclick=()=>save(session.running?'pause':'resume');
  for(const b of gym.querySelectorAll<HTMLButtonElement>('[data-adjust]'))b.onclick=()=>{
    const delta=Number(b.dataset.adjust);
    save('rest',{seconds:delta?Math.min(900,Math.max(left()+delta,0)):0});
  };
  find('end').onclick=()=>{
    const dialog=find('finish') as HTMLDialogElement;
    const empty=!session.logs.length;
    const pending=[...drafts.keys()];
    find('return').hidden=!pending.length;
    find('return').onclick=()=>{dialog.close();go(pending[0])};
    text('review',empty?'아직 완료한 세트나 유산소 기록이 없습니다. 빈 운동을 취소할까요?':
      find('progress-label').textContent+' · 완료한 운동만 남깁니다.');
    if(pending.length)text('review',find('review').textContent+' 입력 중인 '+pending.map(liftName).join(', ')+' 값은 종료하면 사라집니다.');
    find('condition').hidden=empty;
    text('finish-label',empty?'빈 운동 취소':'운동 종료');
    const aerobic=session.logs.reduce((n:number,r:Row)=>n+(r.group==='유산소'?r.minutes:0),0);
    field(form('finish'),'minutes').value=String(Math.min(1440,Math.max(empty?0:1,Math.ceil(aerobic),Math.round(elapsed()/60000))));
    dialog.showModal();message('');
  };
}
}

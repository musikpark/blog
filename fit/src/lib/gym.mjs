import {kst} from './fields.mjs';
import {requireValue} from './store.mjs';
import {defaultPlan,levels,program} from './training.mjs';

function line(value,limit=80,required=false){
  requireValue(typeof value==='string' && value.length<=limit && (!required||value.trim()),'입력한 이름과 메모를 확인하세요.');
  return value.trim();
}
function number(value,min,max,integer=true){
  requireValue((typeof value==='number'||typeof value==='string'&&value.trim()) &&
    +value>=min && +value<=max && (!integer||Number.isInteger(+value)),'입력 범위를 확인하세요.');
  return +value;
}
function validateMoves(input){
  requireValue(Array.isArray(input)&&input.length>0&&input.length<=20,'종목을 1~20개 등록하세요.');
  const moves=input.map(r=>{
    const min=number(r?.min,1,100);
    return {name:line(r.name,80,true),sets:number(r.sets,1,10),min,max:number(r.max,min,100),rest:number(r.rest,15,600)};
  });
  requireValue(new Set(moves.map(m=>m.name)).size===moves.length,'같은 루틴의 종목명은 서로 다르게 입력하세요.');
  return moves;
}
function unpack(r){return r && {...JSON.parse(r.data),id:r.id,revision:r.revision}}
export function gymPlan(s){
  return unpack(s.db.prepare('SELECT * FROM gym_plan WHERE id=1').get())||{...defaultPlan(),revision:0};
}
function savePlan(s,plan){
  const {revision,id,...data}=plan;
  s.db.prepare('INSERT OR REPLACE INTO gym_plan VALUES(1,?,?)').run(revision+1,JSON.stringify(data));
}
export function sessions(s){
  return s.db.prepare('SELECT * FROM gym_sessions ORDER BY id DESC').all().map(unpack);
}
export function activeSession(s){
  return unpack(s.db.prepare('SELECT * FROM gym_sessions WHERE active=1').get());
}
function sessionRows(s,session){
  return s.list('workout',session.day,session.day+'T99').filter(r=>r.gym?.session===session.id).sort((a,b)=>a.id-b.id);
}
export function gymState(s){
  const session=activeSession(s);
  return {plan:gymPlan(s),session:session?{...session,logs:sessionRows(s,session)}:null,now:Date.now()};
}
export function trainingRows(rows,history){
  const finished=new Map(history.filter(h=>h.ended).map(h=>[h.id,h]));
  return rows.map(r=>{
    const h=finished.get(r.gym?.session);
    const clean=h&&(h.pain||h.soreness||h.fatigue>=4?false:h.verified?.[r.id]===r.revision?true:undefined);
    return {...r,clean};
  });
}
export function gymChange(s,input,now=Date.now()){
  requireValue(input&&typeof input==='object');
  const today=kst(now).slice(0,10);
  const stale='운동 기록이 변경됐습니다. 새로고침 후 확인하세요.';
  s.transaction(()=>{
    const {action}=input,plan=gymPlan(s),session=activeSession(s);
    if(action==='plan'){
      requireValue(!session&&input.revision===plan.revision,stale);
      const anchor=input.anchor;
      requireValue(typeof anchor==='string' && (!anchor||(/^\d{4}-\d\d-\d\d$/.test(anchor) &&
        Number.isFinite(Date.parse(anchor))&&new Date(anchor).toISOString().startsWith(anchor)&&anchor<=today)),
        '시작일은 오늘 또는 이전 날짜를 선택하세요.');
      plan.anchor=anchor;
      plan.routines={A:validateMoves(input.routines?.A),B:validateMoves(input.routines?.B)};
      savePlan(s,plan);
      return;
    }
    if(action==='start'){
      requireValue(!session && input.revision===plan.revision && input.day===today,stale);
      requireValue(['A','B','cardio'].includes(input.type));
      const level=input.level??'intro';
      requireValue(typeof level==='string'&&Object.hasOwn(levels,level));
      const data={...program(plan,today,input.type,level),started:now,running:now,elapsed:0,restUntil:0,focus:0,autoAnchor:!plan.anchor};
      s.db.prepare('INSERT INTO gym_sessions(active,data) VALUES(1,?)').run(JSON.stringify(data));
      if(!plan.anchor)plan.anchor=today;
      savePlan(s,plan);
      return;
    }
    requireValue(session && session.id===input.id && session.revision===input.revision,stale);
    const {id,moves,day}=session;
    const logs=sessionRows(s,session);
    const pause=()=>{
      if(session.running)session.elapsed+=Math.max(0,now-session.running);
      session.running=0;session.restUntil=0;
    };
    const slot=input.slot,m=moves[slot];
    const recorded=i=>logs.filter(r=>r.gym.slot===i);
    const activeMove=()=>requireValue(Number.isInteger(slot)&&m);
    if(action==='pause'){
      requireValue(session.running);
      session.restLeft=Math.max(0,session.restUntil-now);
      pause();
    }else if(action==='resume'){
      requireValue(!session.running);session.running=now;
      session.restUntil=session.restLeft?now+session.restLeft:0;
      delete session.restLeft;
    }else if(action==='finish'){
      pause();
      if(!logs.length){
        s.db.prepare('DELETE FROM gym_sessions WHERE id=?').run(id);
        if(session.autoAnchor){
          plan.anchor='';savePlan(s,plan);
        }
        return;
      }
      session.ended=now;
      delete session.restLeft;
      if(input.fatigue!=null&&input.fatigue!=='')session.fatigue=number(input.fatigue,1,5);
      session.soreness=input.soreness===true;
      session.pain=input.pain===true;
      session.note=line(input.note??'',500);
      if(input.minutes!==undefined)session.elapsed=number(input.minutes,0,1440)*60000;
      const clean=input.clean===true && !session.pain && !session.soreness && !(session.fatigue>=4);
      session.verified=clean?Object.fromEntries(logs.map(r=>[r.id,r.revision])):{};
    }else if(action==='profile'){
      activeMove();
      const profile={name:m.name,note:line(input.note,300),increment:number(input.increment||0,0,100,false)};
      plan.profiles=[profile,...plan.profiles.filter(p=>p.name!==m.name)];
      savePlan(s,plan);
    }else if(action==='rest'){
      requireValue(session.running&&logs.length);
      session.restUntil=now+number(input.seconds,0,900)*1000;
    }else if(action==='replace'){
      activeMove();
      const name=line(input.name,80,true);
      requireValue(!recorded(slot).length && !moves.some(other=>other.name===name),'기록 전의 종목을 목록에 없는 종목으로 바꿔 주세요.');
      m.original=m.original||m.name;m.name=name;session.focus=slot;
    }else if(action==='set'||action==='cardio'){
      requireValue(session.running,'먼저 운동을 재개하세요.');
      const base={kind:'workout',time:day+kst(now).slice(10)};
      if(action==='set'){
        activeMove();
        requireValue(recorded(slot).length<10,'종목당 최대 10세트입니다.');
        const row={...base,name:m.name,group:'근력',sets:1,load:number(input.load,0,2000,false),
          reps:number(input.reps,1,1000),rir:input.rir==null||input.rir===''?undefined:number(input.rir,0,10)};
        s.write(row,null,{session:id,slot});
        session.restUntil=now+m.rest*1000;
        session.focus=slot;
        if(recorded(slot).length+1>=m.sets){
          session.focus=moves.length;
          for(let offset=1;offset<moves.length;offset++){
            const i=(slot+offset)%moves.length;
            if(recorded(i).length<moves[i].sets){session.focus=i;break}
          }
        }
      }else{
        requireValue(logs.filter(r=>r.group==='유산소').length<20);
        const {minutes,distance,speed,incline,level}=input;
        s.write({...base,group:'유산소',name:line(input.name,80,true),minutes:number(minutes,0.1,1440,false),
          distance,speed,incline,level},null,{session:id,slot:moves.length});
        session.focus=moves.length;session.restUntil=0;
      }
    }else requireValue(false);
    const {revision,...data}=session;
    s.db.prepare('UPDATE gym_sessions SET active=?,revision=revision+1,data=? WHERE id=?')
      .run(session.ended?0:1,JSON.stringify(data),id);
  });
  return gymState(s);
}

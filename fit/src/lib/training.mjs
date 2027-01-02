import {round,volume} from './fields.mjs';
import {guideFor} from './guides.mjs';
export const isAssisted=name=>guideFor(name)?.name==='보조 풀업';

export function workoutTotals(rows){
  let sets=0,loadVolume=0,minutes=0,assisted=false;
  for(const r of rows){
    if(r.group==='유산소'){minutes+=r.minutes;continue}
    sets+=r.sets;
    if(isAssisted(r.name))assisted=true;
    else loadVolume+=volume(r);
  }
  return {sets,loadVolume,minutes,assisted};
}

export const titles={A:'전신 A',B:'전신 B',cardio:'유산소',rest:'휴식'};
export const machines=['누운 사이클','일반 사이클','트레드밀 걷기','스텝 머신'];
export const move=(name,min=10,rest=120)=>({name,min,max:15,sets:2,rest});
export function defaultPlan(){
  return {anchor:'',profiles:[],routines:{
    A:[move('파워 레그 프레스',10,150),move('체스트 프레스'),move('랫풀다운'),
      move('시티드 레그 컬',12,90),move('시티드 로우'),move('덤벨 사이드 레터럴 레이즈',12,75),move('케이블 트라이셉스 푸시다운',12,75)],
    B:[move('파워 레그 프레스',10,150),move('시티드 로우'),move('숄더 프레스'),
      move('라잉 레그 컬',12,90),move('펙 덱 플라이',12,90),move('힙 어덕션',12,90),move('덤벨 해머 컬',12,75)]
  }};
}
export function schedule(plan,day,last){
  const weekday=new Date(day).getUTCDay();
  const week=plan.anchor?Math.max(1,1+Math.floor((Date.parse(day)-Date.parse(plan.anchor))/604800000)):1;
  const next=last==='A'?'B':'A';
  const type=weekday===0?'rest':weekday%2?next:'cardio';
  const stage=week===1?0:week===2?1:week<=4?2:3;
  return {type,week,minutes:[10,15,20,20][stage],aerobic:[15,20,30,35][stage]};
}
export const levels={intro:'적응',build:'점진',full:'전체'};
export function program(plan,day,type,level='intro'){
  const {week,minutes,aerobic}=schedule(plan,day);
  const moves=(plan.routines[type]||[]).map((m,i)=>({...m,
    sets:level==='full'?m.sets:level==='build'&&i<3?Math.min(2,m.sets):1}));
  return {day,type,week,level,rir:level==='intro'?4:3,moves,minutes:type==='cardio'?aerobic:minutes};
}

// A conservative UI default, recalculated from actual completed sets, never a clearance to exercise.
export function workload(plan,today,history,rows){
  const days=new Map(),bySession=new Map();
  for(const r of rows){
    if(!r.gym||r.group!=='근력')continue;
    if(!bySession.has(r.gym.session))bySession.set(r.gym.session,[]);
    bySession.get(r.gym.session).push(r);
  }
  const cutoff=Date.parse(today)-20*86400000;
  let caution=false;
  for(const h of history){
    if(!h.ended||!plan.anchor||h.day<plan.anchor||h.day>today||Date.parse(h.day)<cutoff)continue;
    const logs=bySession.get(h.id);
    if(!logs?.length)continue;
    const difficult=h.pain||h.fatigue>=4||h.soreness;
    if(!days.size)caution=!!difficult;
    if(days.has(h.day))continue;
    const complete=!difficult&&h.moves.every((m,i)=>{
      const sets=logs.filter(r=>r.gym.slot===i);
      return sets.length>=m.sets&&sets.every(r=>h.verified?.[r.id]===r.revision&&r.reps>=m.min);
    });
    days.set(h.day,!complete?0:h.moves.some(m=>m.sets>1)?2:1);
  }
  const count=[...days.values()].filter(Boolean).length;
  const higher=[...days.values()].filter(v=>v===2).length;
  const level=caution||count<2?'intro':count>=5&&higher>=3?'full':'build';
  return {level,count,higher,caution};
}

// Rows arrive newest first. Use separate training days, including legacy multi-set entries.
export function liftingStats(rows){
  const byName=new Map();
  for(const row of rows){
    if(row.group!=='근력')continue;
    if(!byName.has(row.name))byName.set(row.name,new Map());
    const days=byName.get(row.name),date=row.time.slice(0,10);
    const assisted=isAssisted(row.name);
    if(!days.has(date))days.set(date,{date,load:row.load,reps:0,sets:0,volume:assisted?null:0,rows:[]});
    const d=days.get(date);
    d.load=assisted?Math.min(d.load,row.load):Math.max(d.load,row.load);
    d.reps=Math.max(d.reps,row.reps);
    d.sets+=row.sets;
    if(!assisted)d.volume+=volume(row);
    d.rows.unshift(row);
  }
  return [...byName].map(([name,days])=>{
    const all=[...days.values()];
    const assisted=isAssisted(name);
    const best={load:all[0].load,reps:0,volume:assisted?null:0};
    for(const d of all){
      best.load=assisted?Math.min(best.load,d.load):Math.max(best.load,d.load);
      best.reps=Math.max(best.reps,d.reps);
      if(!assisted){
        d.volume=round(d.volume);
        best.volume=Math.max(best.volume,d.volume);
      }
    }
    return {name,assisted,best,days:all.map(({rows,...d})=>d),last:all.slice(0,2).map(d=>d.rows)};
  });
}

export function suggestion(m,rir,last,increment,allowIncrease=true){
  const row=last[0]?.[0];
  if(!row)return {text:'가벼운 무게로 자세와 호흡부터 확인하세요.'};
  const load=row.load;
  const ready=allowIncrease&&last.length===2 && last.every(rows=>
    rows.reduce((n,r)=>n+r.sets,0)>=m.sets &&
    rows.every(r=>r.load===load && r.reps>=m.max && r.rir>=rir && r.clean===true));
  if(ready && increment>0 && load>0){
    if(increment>load*0.1)return {load,text:'기구의 한 단계가 현재 중량의 10%를 넘습니다. 현재 무게를 유지하세요.'};
    const target=Math.round((load+increment)*1000)/1000;
    return {load,text:'두 번 연속 목표 달성 · 컨디션이 좋다면 '+target+' kg 시도 가능'};
  }
  if(ready&&load>0)return {load,text:'두 번 연속 목표 달성 · 기구의 최소 증량 단위를 확인하세요.'};
  if(last[0].some(r=>r.reps<m.min || r.rir!=null&&r.rir<rir || r.clean===false))
    return {load,text:'무게를 낮추거나 충분히 쉬고, 불편하면 중단하세요.'};
  return {load,text:'지난 중량으로 여유를 유지하며 '+m.min+'~'+m.max+'회를 목표로 하세요.'};
}

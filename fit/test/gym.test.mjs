import test from 'node:test';
import assert from 'node:assert/strict';
import {open,InputError} from '../src/lib/store.mjs';
import {gymChange,gymState,gymPlan,sessions,trainingRows} from '../src/lib/gym.mjs';
import {schedule,defaultPlan,program,liftingStats,suggestion,workload,workoutTotals} from '../src/lib/training.mjs';
test('assistance is tracked as minimum support and never added as lifted volume',()=>{
  const lift={time:'2026-12-31T10:00',name:'풀업 머신 2번',group:'근력',load:40,reps:10,sets:1};
  const rows=[lift,{...lift,load:35},{...lift,load:50,time:'2026-12-28T10:00'},
    {...lift,name:'체스트 프레스',minutes:5},{group:'유산소',minutes:12}];
  const [a,b]=liftingStats(rows);
  assert.deepEqual(a.best,{load:35,reps:10,volume:null});
  assert.deepEqual(a.days.map(d=>d.load),[35,50]);
  assert.equal(b.best.volume,400);
  assert.deepEqual(workoutTotals(rows),{sets:4,loadVolume:400,minutes:12,assisted:true});
});
import {kst} from '../src/lib/fields.mjs';

const start=Date.parse('2027-01-04T03:00Z');
function fixture(){
  const s=open(':memory:');
  const step=(action,values={},now=start)=>{
    const {session,plan}=gymState(s);
    return gymChange(s,{action,day:kst(now).slice(0,10),revision:session?.revision??plan.revision,id:session?.id,...values},now);
  };
  return {s,step};
}
const set={slot:0,load:20,reps:15,rir:4};
test('8 week progression starts on first session, alternating actual routines',()=>{
  const plan={...defaultPlan(),anchor:'2027-01-04'};
  assert.equal(schedule(plan,'2027-01-04').type,'A');
  assert.equal(schedule(plan,'2027-01-06','A').type,'B');
  assert.equal(schedule(plan,'2027-01-06','B').type,'A');
  assert.equal(schedule(plan,'2027-01-10').type,'rest');
  assert.equal(schedule(plan,'2027-01-05').type,'cardio');
  for(const [week,minutes,aerobic] of [[1,10,15],[2,15,20],[3,20,30],[5,20,35],[9,20,35]]){
    const day=kst(start+(week-1)*604800000).slice(0,10);
    const result=program(plan,day,'B');
    assert.equal(result.week,week);assert.equal(result.moves.length,7);
    assert.equal(result.moves[0].sets,1);assert.equal(result.minutes,minutes);
    assert.equal(program(plan,day,'cardio').minutes,aerobic);
  }
});
test('one active session, revision checks, rest, profiles, pause and resume',()=>{
  const {s,step}=fixture();
  const {session}=step('start',{type:'A'});
  assert.throws(()=>step('start',{type:'B'}),InputError);
  step('profile',{slot:0,note:'좌석 4',increment:2.5});
  assert.equal(gymPlan(s).profiles[0].note,'좌석 4');
  const {session:a}=step('set',set,start+10000);
  assert.equal(a.restUntil,start+160000);assert.equal(a.focus,1);
  assert.throws(()=>step('set',{...set,revision:session.revision}),InputError);
  assert.throws(()=>step('set',{...set,reps:0}),InputError);
  assert.equal(s.list('workout').length,1);
  assert.equal(step('rest',{seconds:15},start+15000).session.restUntil,start+30000);
  step('pause',{},start+21000);
  assert.throws(()=>step('set',set),InputError);
  assert.equal(gymState(s).session.restLeft,9000);
  assert.equal(step('resume',{},start+31000).session.restUntil,start+40000);
  assert.throws(()=>step('replace',{slot:0,name:'다른 기구'}),InputError);
  step('replace',{slot:1,name:'덤벨 프레스'});
  assert.equal(gymState(s).session.moves[1].name,'덤벨 프레스');
  assert.equal(gymPlan(s).routines.A[1].name,'체스트 프레스');
  step('cardio',{name:'사이클',minutes:12,distance:4,level:3,incline:0,speed:20},start+1000000);
  step('finish',{fatigue:2,clean:true},start+1010000);
  assert.equal(gymState(s).session,null);
  assert.equal(sessions(s)[0].elapsed,1000000);
  assert.equal(s.list('workout')[0].speed,20);
  s.db.close();
});
test('set edits retain session links, removed sets disappear, empty cancellation leaves no training history',()=>{
  const {s,step}=fixture();
  step('start',{type:'B'});step('set',set);
  const row=s.list('workout')[0];
  const beforeEdit=gymState(s).session.revision;
  assert.throws(()=>s.change({...row,action:'edit',sets:2}),InputError);
  s.change({...row,action:'edit',reps:11,gym:undefined});
  const edited=gymState(s).session.logs[0];
  assert.throws(()=>step('set',{...set,revision:beforeEdit}),InputError);
  assert.equal(edited.reps,11);
  s.change({...edited,action:'remove'});
  assert.equal(gymState(s).session.logs.length,0);
  step('finish');assert.deepEqual(sessions(s),[]);
  assert.equal(gymPlan(s).anchor,'');
  assert.notEqual(step('start',{type:'A'}).session.id,row.gym.session);
  s.db.close();
});
test('pain, missing RIR and unconfirmed form never trigger a load increase',()=>{
  for(const issue of [{pain:true},{clean:false},{fatigue:4},{soreness:true},{rir:null}]){
    const {s,step}=fixture();
    for(let i=0;i<2;i++){
      const at=start+i*172800000;
      step('start',{type:'A'},at);
      step('set',{...set,...issue},at);
      step('finish',{clean:true,...issue},at+60000);
    }
    const stats=liftingStats(trainingRows(s.list('workout'),sessions(s)))[0];
    assert.doesNotMatch(suggestion({min:10,max:15,sets:1},4,stats.last,2).text,/시도 가능/);
    s.db.close();
  }
});
test('progression uses verified completed days only, separated by machine and weight',()=>{
  const {s,step}=fixture();
  for(let i=0;i<2;i++){
    const at=start+i*172800000;
    step('start',{type:'A'},at);
    step('set',set,at);
    step('finish',{fatigue:2,clean:true},at+60000);
  }
  const stats=()=>liftingStats(trainingRows(s.list('workout'),sessions(s)))[0];
  const m={sets:1,min:10,max:15};
  const guess=()=>suggestion(m,4,stats().last,2);
  assert.deepEqual(stats().best,{load:20,reps:15,volume:300});
  assert.match(guess().text,/22 kg/);
  assert.match(suggestion(m,4,stats().last,2.5).text,/10%/);
  assert.doesNotMatch(suggestion(m,4,stats().last,2,false).text,/시도 가능/);
  assert.doesNotMatch(suggestion({...m,sets:2},4,stats().last,2).text,/시도 가능/);
  assert.doesNotMatch(suggestion(m,5,stats().last,2).text,/시도 가능/);
  s.change({...s.list('workout')[0],action:'edit',load:25});
  assert.doesNotMatch(guess().text,/시도 가능/);
  assert.equal(stats().best.volume,375);
  s.db.close();
});
test('day presets respect custom routines and do not change the template',()=>{
  const {s,step}=fixture();
  assert.throws(()=>step('start',{type:'B',level:'unknown'}),InputError);
  for(const [level,count] of [['intro',7],['build',10],['full',14]]){
    const x=step('start',{type:'B',level}).session;
    assert.equal(x.moves.reduce((n,m)=>n+m.sets,0),count);
    assert.equal(x.rir,level==='intro'?4:3);
    step('finish');
  }
  const plan=gymPlan(s);
  assert.equal(plan.routines.B[0].sets,2);
  plan.routines.B[0].sets=1;
  assert.equal(program(plan,'2027-01-01','B','build').moves[0].sets,1);
  s.db.close();
});
test('progression counts distinct completed days, backs off for discomfort and omits old days',()=>{
  const {s,step}=fixture();
  const at=n=>start+n*86400000;
  function train(n,level,extra={}){
    const session=step('start',{type:'A',level},at(n)).session;
    session.moves.forEach((move,slot)=>{
      for(let i=0;i<move.sets;i++)step('set',{...set,slot},at(n));
    });
    step('finish',{clean:true,...extra},at(n)+3600000);
  }
  const get=n=>workload(gymPlan(s),kst(at(n)).slice(0,10),sessions(s),s.list('workout'));
  train(0,'intro');train(0,'intro');
  assert.equal(get(1).count,1);
  train(2,'intro');assert.equal(get(3).level,'build');
  train(4,'build');train(6,'build');train(8,'build');
  assert.equal(get(9).level,'full');
  s.change({...s.list('workout')[0],action:'remove'});
  assert.equal(get(9).level,'build');
  train(10,'build',{pain:true});
  assert.equal(get(11).level,'intro');
  assert.equal(get(33).count,0);
  s.db.close();
});
test('after using a different machine, continue forward then return to the skipped one',()=>{
  const {s,step}=fixture();
  step('start',{type:'A',level:'build'});
  assert.equal(step('set',{...set,slot:1}).session.focus,1);
  assert.equal(step('set',{...set,slot:1}).session.focus,2);
  assert.equal(step('set',{...set,slot:6}).session.focus,0);
  s.db.close();
});
test('routine changes validate duplicates, rest range, dates and snapshots',()=>{
  const {s,step}=fixture();
  const plan=defaultPlan();
  plan.routines.A.reverse();
  step('plan',plan);
  const first=plan.routines.A[0];
  assert.throws(()=>step('plan',{...plan,anchor:'2027-02-01'}),InputError);
  plan.routines.A.push(first);
  assert.throws(()=>step('plan',plan),InputError);
  plan.routines.A.pop();first.rest=-1;
  assert.throws(()=>step('plan',plan),InputError);
  assert.equal(step('start',{type:'A'}).session.moves[0].name,first.name);
  assert.throws(()=>step('plan',defaultPlan()),InputError);
  s.db.close();
});

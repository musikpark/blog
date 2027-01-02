import test from 'node:test';
import assert from 'node:assert/strict';
import {guides,guideFor} from '../src/lib/guides.mjs';
import {readFileSync} from 'node:fs';
import {demos} from '../src/lib/demos.mjs';
import {defaultPlan,machines} from '../src/lib/training.mjs';

test('each guide has a distinct local MP4, cue and attribution',()=>{
  const ids=new Set();
  for(const guide of guides){
    const [id,credit,cue]=demos[guide.name];
    assert.ok(cue.trim() && ['FIT','OpenReps','Open Exercises Dataset'].includes(credit));
    const clip=readFileSync(new URL('../src/motions/'+id+'.mp4',import.meta.url));
    assert.equal(clip.toString('ascii',4,8),'ftyp');
    assert.ok(clip.includes('avc1')&&!clip.includes('soun'));
    ids.add(id);
  }
  assert.equal(ids.size,guides.length);
});

test('guides cover routines, alternative movements and cardio machines',()=>{
  const all=[...Object.values(defaultPlan().routines).flat().map(m=>m.name),...machines,
    '보조 풀업','핵 스쿼트','백 익스텐션','케이블 로우','덤벨 컬'];
  assert.equal(new Set(all).size,21);
  for(const name of all)assert.equal(guideFor(name)?.name,name);
  for(const item of guides){
    for(const label of [item.name,...item.aliases])assert.equal(guideFor(label),item);
    for(const k of ['setup','move','avoid','target'])assert.ok(item[k].trim(),item.name+' '+k);
    assert.equal(new URL(item.source[1]).protocol,'https:');
  }
});

test('match station numbers and spacing but do not guess opposing or ambiguous movements',()=>{
  assert.equal(guideFor('체스트프레스 머신 2번')?.name,'체스트 프레스');
  assert.equal(guideFor('랫 풀 다운 #4')?.name,'랫풀다운');
  assert.equal(guideFor('리컴번트 바이크')?.name,'누운 사이클');
  assert.equal(guideFor('풀업 머신')?.name,'보조 풀업');
  assert.equal(guideFor('사레레')?.name,'덤벨 사이드 레터럴 레이즈');
  for(const name of ['풀업','힙 어브덕션','레그 컬','바벨 컬','벤치 프레스','<img>','',null])
    assert.equal(guideFor(name),undefined);
});

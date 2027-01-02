// Values kept in the displayed units. Missing values stay absent.
export const nutrients = {
  kcal: ['열량', 'kcal'],
  carb: ['탄수화물', 'g'],
  protein: ['단백질', 'g'],
  fat: ['지방', 'g'],
  sugar: ['당류', 'g'],
  sodium: ['나트륨', 'mg'],
  fiber: ['식이섬유', 'g'],
  saturated: ['포화지방', 'g'],
  trans: ['트랜스지방', 'g'],
  cholesterol: ['콜레스테롤', 'mg'],
  potassium: ['칼륨','mg'],
  calcium: ['칼슘','mg'],
  iron: ['철분','mg'],
  vitaminA: ['비타민 A','μg RAE'],
  vitaminC: ['비타민 C','mg'],
  vitaminD: ['비타민 D','μg'],
};
export const fields = {
  body: {
    weight: ['체중', 'kg'],
    smm: ['골격근량', 'kg'],
    fatMass: ['체지방량', 'kg'],
    fatPct: ['체지방률', '%'],
    muscle: ['근육 비율', '%'],
    water: ['체수분율', '%'],
    waist: ['허리둘레', 'cm'],
    bone: ['골량', 'kg'],
    lbm: ['제지방량', 'kg'],
    visceral: ['내장지방 지수', ''],
    impedance: ['임피던스', 'Ω'],
    bmi: ['BMI', ''],
    bmr: ['기초대사량', 'kcal'],
    tdee: ['일일 에너지 소비량', 'kcal'],
    whtr: ['허리둘레 신장비', ''],
  },
  health: {
    glucose: ['공복혈당', 'mg/dL'],
    sys: ['수축기', 'mmHg'],
    dia: ['이완기', 'mmHg'],
    pulse: ['맥박', 'bpm'],
    waist: ['허리둘레', 'cm'],
  },
  diet: { basis: ['표시 기준량', 'g'], amount: ['먹은 양', 'g'], ...nutrients },
  workout: {
    load: ['중량', 'kg'],
    reps: ['반복', '회'],
    sets: ['세트', '세트'],
    rir: ['여유 반복', '회'],
    minutes: ['운동 시간', '분'],
    distance: ['거리', 'km'],
    speed: ['속도', 'km/h'],
    incline: ['경사', '%'],
    level: ['기구 강도', '단계'],
  },
  settings: {
    height: ['키', 'cm'],
    goal: ['목표 체중', 'kg'],
    kcal: ['하루 열량', 'kcal'],
    carb: ['탄수화물', 'g'],
    protein: ['단백질', 'g'],
    fat: ['지방', 'g'],
  },
};
export const choices = {
  body: ['가정용', '인바디'],
  diet: ['아침', '점심', '저녁', '간식'],
  workout: ['근력', '유산소'],
};
export const labels = {
  body: '신체',
  health: '건강',
  workout: '운동',
  diet: '식단',
  analytics: '분석',
  settings: '설정',
};
export const kst = (time = Date.now()) =>
  new Date(+new Date(time) + 32400000).toISOString().slice(0, 16);
export const round = (n) => Math.round(n * 10) / 10;
export function totals(rows) {
  const result = {};
  for (const row of rows)
    for (const key of Object.keys(nutrients)) {
      if (row[key] != null) result[key] = (result[key] ?? 0) + (row[key] * row.amount) / row.basis;
    }
  return result;
}
export const volume = (r) => r.load * r.reps * r.sets;
export const readingKeys = ['sys', 'dia', 'pulse'];
export const meanReadings = (rows) => Object.fromEntries(readingKeys.flatMap(k => {
  const values = rows.map(r => r[k]).filter(v => Number.isFinite(v) && v > 0);
  return values.length ? [[k, round(values.reduce((a,b) => a+b, 0) / values.length)]] : [];
}));
export function readingsFor(row) {
  if (Array.isArray(row.readings)) return row.readings;
  return [row, {sys:row.sys2,dia:row.dia2,pulse:row.pulse2}]
    .filter(r => readingKeys.some(k => r[k] != null && r[k] !== ''));
}
export const pressure = (r, k) => r[k+'2'] != null ? round((r[k]+r[k+'2'])/2) : r[k];
export const displayMetric = (key, value) => Number.isFinite(value)
  ? value.toLocaleString('ko-KR',{maximumFractionDigits:key === 'whtr' ? 3 : 2}) : '—';

// Prefer typed values per metric on the same KST day. Retain original rows for edits and exports.
export function measurementViews(body, health, height) {
  const waistRows = health.filter(r=>r.waist).map(r=>({
    time:r.time, waist:r.waist, group:'직접 입력', synced:r.synced
  }));
  const bodies = [...body, ...waistRows].sort((a,b)=>b.time.localeCompare(a.time));
  const vitals = [...health, ...body.filter(r=>r.waist).map(r=>({
    time:r.time, waist:r.waist, synced:r.synced
  }))].sort((a,b)=>b.time.localeCompare(a.time));
  const dates = rows => new Set(rows.filter(r=>!r.synced && r.waist).map(r=>r.time.slice(0,10)));
  const directWaist = dates(bodies);
  const direct = Object.fromEntries(['glucose',...readingKeys].map(k=>[k,
    new Set(health.filter(r=>!r.synced && r[k]).map(r=>r.time.slice(0,10))) ]));
  function visible(row) {
    const r = {...row}, day = r.time.slice(0,10);
    if (r.synced) {
      if (directWaist.has(day)) { delete r.waist; delete r.whtr; }
      for (const k of Object.keys(direct)) if (direct[k].has(day)) delete r[k];
    }
    if (r.waist && !r.whtr && height > 0) r.whtr = Math.round(r.waist/height*1000)/1000;
    return r;
  }
  return {bodies:bodies.map(visible),vitals:vitals.map(visible)};
}

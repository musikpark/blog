// FIT stores Korean local timestamps without an offset. Use UTC arithmetic
// only for stepping between calendar dates, independent of the host timezone.
export const defaultMealStart=6;
export const shiftDay=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
export const hourText=h=>String(h).padStart(2,'0')+':00';
export function mealDay(time,start=defaultMealStart,override=''){
  if(!time)return '';
  const day=time.slice(0,10);
  const previous=override==='previous'||(!override&&Number(time.slice(11,13))<start);
  return previous?shiftDay(day,-1):day;
}
export function mealSlot(time,start=defaultMealStart){
  const h=Number(time.slice(11,13));
  return h<start||h>=22?'간식':h<11?'아침':h<15?'점심':h<17?'간식':'저녁';
}
export function mealEntryTime(now,day,group,start=defaultMealStart){
  if(!day||day===mealDay(now,start)||day===now.slice(0,10))return now;
  const hour={'아침':8,'점심':12,'저녁':19,'간식':15}[group]??12;
  return day+'T'+hourText(hour);
}
export function mealWindow(start){
  return start===0?'00:00 ~ 23:59':hourText(start)+' ~ 다음 날 '+hourText(start-1).slice(0,2)+':59';
}
export function withMealDay(row,start){
  return {...row,mealDay:mealDay(row.time,start,row.mealOverride)};
}
// An entry can count toward its calendar date or the preceding one.
// Keep the indexed time query bounded, then resolve overrides per entry.
export function mealsBetween(s,from,until,start=defaultMealStart){
  return s.list('diet',from,shiftDay(until,1))
    .map(row=>withMealDay(row,start))
    .filter(row=>row.mealDay>=from&&row.mealDay<until);
}

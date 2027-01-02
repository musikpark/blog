import {medicationList} from '../../lib/medications.mjs';
import {withMealDay} from '../../lib/mealDay.mjs';
import {gymPlan,sessions} from '../../lib/gym.mjs';
import { searchFoods } from '../../lib/catalog.mjs';
import { InputError, store } from '../../lib/store.mjs';
export async function POST({ request }) {
  try {
    const input = await request.json();
    store().change(input);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof InputError || e instanceof SyntaxError)
      return Response.json(
        { error: e instanceof InputError ? e.message : '잘못된 형식입니다.' },
        { status: 400 },
      );
    return Response.json({ error: '기록 저장 실패. 잠시 후 다시 시도해 주세요.' }, { status: 500 });
  }
}
export function GET({ url }) {
  const s = store();
  if (url.searchParams.has('barcode'))
    return Response.json({ food: searchFoods(s,'',url.searchParams.get('barcode')!.slice(0,80),null).foods[0] });
  const data = Object.fromEntries(
    ['settings', 'body', 'health', 'workout', 'diet'].map((k) => [k, s.list(k)]),
  );
  data.diet=data.diet.map(row=>withMealDay(row,data.settings[0]?.mealStart));
  data.medications = medicationList(s);
  data.training = {plan:gymPlan(s),sessions:sessions(s)};
  data.foods = s.db.prepare('SELECT data, favorite FROM my_foods ORDER BY updated DESC').all()
    .map(r => ({...JSON.parse(r.data), favorite:!!r.favorite}));
  return Response.json(data, {
    headers: { 'Content-Disposition': 'attachment; filename="fit-export.json"' },
  });
}

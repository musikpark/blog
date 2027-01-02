import { searchFoods,saveFood,mealHistory } from '../../lib/catalog.mjs';
import { InputError,store } from '../../lib/store.mjs';
export async function POST({request}) {
  try {
    const input=await request.json(),s=store();
    if(input.action==='history') return Response.json(mealHistory(s,input));
    if(input.action==='search') return Response.json(searchFoods(s,input.q,input.barcode,undefined,input.filter));
    if(input.action==='save') return Response.json(saveFood(s,input));
    return Response.json({error:'지원하지 않는 요청입니다.'},{status:400});
  } catch(e) {
    return Response.json({error:e instanceof InputError ? e.message:'식품 정보를 처리할 수 없습니다.'},{status:e instanceof InputError?400:500});
  }
}

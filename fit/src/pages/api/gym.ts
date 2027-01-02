import {InputError,store} from '../../lib/store.mjs';
import {gymChange} from '../../lib/gym.mjs';
export async function POST({request}){
  try{
    return Response.json(gymChange(store(),await request.json()));
  }catch(err){
    const invalid=err instanceof InputError || err instanceof SyntaxError;
    return Response.json({error:err instanceof InputError?err.message:'운동을 저장하지 못했습니다. 새로고침 후 확인하세요.'},
      {status:invalid?400:500});
  }
}

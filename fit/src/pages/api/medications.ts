import {store, InputError} from '../../lib/store.mjs';
import {recordMedication} from '../../lib/medications.mjs';
export async function POST({request}) {
  try {
    recordMedication(store(),await request.json());
    return Response.json({ok:true});
  } catch(err) {
    return Response.json({error:err instanceof InputError?err.message:'복약 기록 저장에 실패했습니다.'},
      {status:err instanceof InputError?400:500});
  }
}

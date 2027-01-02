import { store, InputError } from '../../lib/store.mjs';
import { configureScale } from '../../lib/link.mjs';

// The owner-only route accepts two public identifiers, never the client secret.
export async function POST({ request }) {
  try {
    configureScale(store(), await request.json(), process.env.FIT_ACCESS_AUD);
    return Response.json({ok:true});
  } catch (err) {
    if (err instanceof InputError) return Response.json({error:err.message},{status:400});
    return Response.json({error:'설정을 저장하지 못했습니다.'},{status:500});
  }
}

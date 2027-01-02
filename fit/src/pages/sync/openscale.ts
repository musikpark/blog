import { store, InputError } from '../../lib/store.mjs';
import { receiveScale } from '../../lib/link.mjs';
export async function POST({ request, locals }) {
  try {
    const data = await request.json();
    return Response.json({ received: receiveScale(store(), data, locals.scaleLink) });
  } catch (e) {
    return new Response(null, {
      status: e instanceof InputError || e instanceof SyntaxError ? 400 : 500,
    });
  }
}

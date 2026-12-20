import { jsonAction } from '../../lib/json-action';
import { changeQuote, changeSchema } from '../../lib/quotes.mjs';

export const POST = jsonAction(changeSchema, '원문과 출처 주소 형식을 확인하세요. 주소는 http 또는 https로 시작해야 합니다.',
  '명언을 저장하지 못했습니다. 원본 파일과 쓰기 권한을 확인하세요.', changeQuote);

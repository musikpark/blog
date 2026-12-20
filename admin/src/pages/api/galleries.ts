import { jsonAction } from '../../lib/json-action';
import { changeGallery, galleryChange } from '../../lib/galleries.mjs';

export const POST = jsonAction(galleryChange, '슬러그, 제목과 관련 사이트 주소(http 또는 https)를 확인하세요.',
  '갤러리를 저장하지 못했습니다. 원본 파일과 쓰기 권한을 확인하세요.', changeGallery);

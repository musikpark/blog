import { requireValue, InputError } from './store.mjs';
import { ingest } from './webhook.mjs';

export function scaleLink(s) {
  return s.db.prepare('SELECT * FROM scale_link WHERE id=1').get();
}

export function configureScale(s, input, ownerAudience) {
  if (input?.action === 'disconnect') {
    s.db.exec('DELETE FROM scale_link');
    return;
  }
  requireValue(input?.action === 'connect');
  const audience = String(input.audience ?? '').trim();
  const client = String(input.client ?? '').trim();
  const profile = String(input.profile ?? '').trim();
  requireValue(/^[a-f0-9]{64}$/.test(audience) && audience !== ownerAudience,
    '동기화 전용 Access 앱의 AUD를 확인해 주세요.');
  requireValue(/^[a-z0-9_-]{8,96}\.access$/i.test(client),
    '끝이 .access인 서비스 토큰 Client ID만 입력해 주세요.');
  requireValue(profile ? /^(0|[1-9]\d{0,9})$/.test(profile) : input.single === true,
    '프로필이 하나일 때만 자동 선택을 사용하세요. 여러 개라면 사용자 번호를 입력하세요.');
  // Keep an existing binding across token rotations unless explicitly disconnected.
  const current = scaleLink(s);
  const selected = profile || current?.profile || null;
  requireValue(!current?.profile || selected === current.profile, '다른 프로필로 바꾸려면 먼저 연결을 해제하세요.');
  if(current?.audience===audience && current.client===client && selected===current.profile){
    if(typeof input.assumeUnits==='boolean')
      s.db.prepare('UPDATE scale_link SET assume_units=? WHERE id=1').run(Number(input.assumeUnits));
    return;
  }
  s.db.prepare('INSERT OR REPLACE INTO scale_link(id,audience,client,profile,assume_units) VALUES(1,?,?,?,?)')
    .run(audience,client,selected,input.assumeUnits === true ? 1 : 0);
}

export function receiveScale(s, payload, authorized) {
  const link = scaleLink(s);
  requireValue(link && link.audience === authorized?.audience && link.client === authorized?.client);
  const now = new Date().toISOString();
  if (payload?.event === 'test') {
    s.db.prepare('UPDATE scale_link SET tested=? WHERE id=1').run(now);
    return 0;
  }
  try {
    const rows = payload?.measurements ?? [payload];
    requireValue(Array.isArray(rows) && rows.length > 0 && rows.length <= 2000);
    const ids = new Set(rows.map(row => row?.userId));
    if (ids.size !== 1 || (link.profile && String(rows[0]?.userId) !== link.profile)) {
      throw new InputError('profile');
    }
    if (!link.profile && !['insert','update'].includes(payload?.event)) throw new InputError('profile');
    const profile = link.profile || String(rows[0]?.userId);
    return s.transaction(() => {
      const count = ingest(s, payload, profile);
      s.db.prepare('UPDATE scale_link SET profile=?,synced=?,last_count=?,problem=NULL WHERE id=1')
        .run(profile,now,count);
      return count;
    });
  } catch (err) {
    const reason = err instanceof InputError && err.message === 'profile'
      ? '사용자 번호가 다르거나 여러 프로필이 섞여 있습니다. openScale 프로필을 확인하세요.'
      : '수신한 측정값의 형식이나 단위를 확인하세요.';
    s.db.prepare('UPDATE scale_link SET problem=? WHERE id=1').run(reason);
    throw err;
  }
}

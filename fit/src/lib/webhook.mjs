import { kst, round } from './fields.mjs';
import { requireValue } from './store.mjs';
const metrics = {
  body_fat: ['fatPct', '%'],
  water: ['water', '%'],
  muscle: ['muscle', '%'],
  bone: ['bone','kg'],
  lbm: ['lbm','kg'],
  visceral_fat: ['visceral',''],
  impedance: ['impedance','ohm'],
  bmi: ['bmi',''],
  bmr: ['bmr','kcal'],
  tdee: ['tdee','kcal'],
  waist: ['waist','cm'],
  whtr: ['whtr',''],
};
const unit = u => String(u ?? '').toLowerCase().replace(/[\s[\]]/g,'')
  .replace(/^ω$/, 'ohm').replace(/^(1|none)$/, '');
function scaleBody(m, historical) {
  const body = {kind:'body',group:'가정용',time:kst(m.date),weight:m.weight,
    fatPct:m.body_fat, muscle:m.muscle, water:m.water};
  for (const v of m.values ?? []) {
    if (!v || !Number.isFinite(v.value) || v.value <= 0 || v.value > 100000) continue;
    const name = [v.key,v.name].map(n=>String(n).trim().toLowerCase())
      .find(n=>Object.hasOwn(metrics,n));
    if (!name) continue;
    const [key, expected] = metrics[name];
    if (!historical && ['waist','whtr'].includes(key)) continue;
    if (unit(v.unit) === expected) body[key] = v.value;
  }
  for (const key of ['fatPct','water','muscle']) {
    if (!Number.isFinite(body[key]) || body[key] <= 0 || body[key] > 100) delete body[key];
  }
  if (body.fatPct) body.fatMass = round(body.weight * body.fatPct / 100);
  return body;
}
// Enrich active snapshots only. Never replay events or change timestamps, link state or removals.
export function backfill(s) {
  return s.transaction(() => {
    s.db.exec('CREATE TABLE IF NOT EXISTS fit_migrations (name TEXT PRIMARY KEY)');
    const name = 'openscale-body-v2';
    if (s.db.prepare('SELECT 1 FROM fit_migrations WHERE name=?').get(name))
      return {matched:0,updated:0};
    const rows = s.db.prepare(`SELECT e.origin,e.data,l.key,l.payload FROM entries e
      JOIN sync_log l ON e.origin=l.key||':body'
      WHERE e.kind='body' AND e.removed=0 AND l.key LIKE 'os:%:id:%'`).all();
    let updated=0;
    for (const r of rows) {
      const m=JSON.parse(r.payload), prior=JSON.parse(r.data);
      requireValue(r.key === 'os:'+m.userId+':id:'+m.id && prior.time===kst(m.date));
      const body=scaleBody(m,true);
      const additions=Object.keys(body).filter(k=>prior[k]==null && body[k]!=null);
      if (!additions.length) continue;
      for (const k of additions) prior[k]=body[k];
      s.write(prior,r.origin);
      updated++;
    }
    requireValue(rows.length === s.db.prepare("SELECT count(*) n FROM entries WHERE removed=0 AND kind='body' AND origin LIKE 'os:%'").get().n);
    s.db.prepare('INSERT INTO fit_migrations VALUES(?)').run(name);
    return {matched:rows.length,updated};
  });
}
export function ingest(s, p, owner) {
  requireValue(!!p && typeof p === 'object');
  if (p.event === 'test') return 0;
  requireValue(['insert', 'update', 'delete', 'clear'].includes(p.event));
  const rows = p.measurements ?? [p];
  requireValue(
    owner != null &&
      String(owner) !== '' &&
      Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 2000,
  );
  return s.transaction(() => {
    for (const m of rows) {
      requireValue(Number.isSafeInteger(m?.userId) && String(m.userId) === String(owner));
      const date = Date.parse(m.date);
      const base = 'os:' + m.userId + ':';
      const record = (key) =>
        s.db
          .prepare('INSERT OR REPLACE INTO sync_log VALUES(?,?,?)')
          .run(key, JSON.stringify(m), new Date().toISOString());
      // A remote clear is a notification only. Never erase this archive in bulk.
      if (p.event === 'clear') {
        record(base + 'clear');
        continue;
      }
      requireValue(typeof m.date === 'string' && Number.isFinite(date) && m.date.endsWith('Z'));
      if (p.event === 'delete') {
        const match = s.db
          .prepare("SELECT key FROM sync_log WHERE key LIKE ? AND json_extract(payload,'$.date')=?")
          .all(base + 'id:%', m.date);
        requireValue(match.length <= 1);
        if (match.length)
          s.db
            .prepare('UPDATE entries SET removed=1,revision=revision+1 WHERE origin IN (?,?)')
            .run(match[0].key + ':body', match[0].key + ':health');
        continue;
      }
      requireValue(
        Number.isSafeInteger(m.id) &&
          Number.isFinite(m.weight) &&
          m.weight > 0 &&
          Array.isArray(m.values ?? []),
      );
      const key = base + 'id:' + m.id;
      const body = scaleBody(m,false);
      // A resync of an old measurement must keep the original tape measurement and vitals.
      const previous = s.db.prepare("SELECT data FROM entries WHERE origin=? AND removed=0").get(key+':body');
      if (previous) {
        const old = JSON.parse(previous.data);
        for (const field of ['waist','whtr']) if (old[field]!=null) body[field]=old[field];
      }
      record(key);
      s.write(body, key + ':body');
    }
    return rows.length;
  });
}

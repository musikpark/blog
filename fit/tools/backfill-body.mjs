import { open } from '../src/lib/store.mjs';
import { backfill } from '../src/lib/webhook.mjs';
const s=open();
try {
  console.log(backfill(s));
  const rows=s.list('body').filter(r=>r.synced);
  const keys=['weight','fatPct','fatMass','muscle','water','waist','bone','lbm','visceral','impedance','bmi','bmr','tdee','whtr'];
  console.log(Object.fromEntries(keys.map(k=>[k,rows.filter(r=>r[k]!=null).length])));
  console.log({syncedHealth:s.list('health').filter(r=>r.synced).length,integrity:s.db.prepare('PRAGMA quick_check').get().quick_check});
} finally {
  s.db.close();
}

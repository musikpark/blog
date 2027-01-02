// Read the owner's measurements from stdin only. Never bundle them with the application.
import { readFileSync } from 'node:fs';
import { open, requireValue } from '../src/lib/store.mjs';
const input = JSON.parse(readFileSync(0, 'utf8'));
const s = open();
try {
  s.transaction(() => {
    requireValue(!s.db.prepare('SELECT 1 FROM entries LIMIT 1').get(), '이미 데이터가 있습니다.');
    s.write({ ...input.profile, kind: 'settings' });
    s.write({ ...input.first, kind: 'body', group: '인바디' });
  });
} finally {
  s.db.close();
}

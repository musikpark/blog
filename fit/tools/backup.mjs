import { backup } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { directory, open } from '../src/lib/store.mjs';
const folder = join(directory(), 'backup');
mkdirSync(folder, { recursive: true, mode: 0o700 });
const { db } = open();
try {
  await backup(db, join(folder, new Date().toISOString().replaceAll(':', '-') + '.db'));
} finally {
  db.close();
}

import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { privateRoot, keyPath } from './paths.mjs';

await mkdir(privateRoot, { recursive: true, mode: 0o700 });
try {
  await writeFile(keyPath, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
console.log((await readFile(keyPath, 'utf8')).trim());

import { lstat, mkdir, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { privateRoot, releasesRoot } from '../../paths.mjs';
import { DraftError } from './library.mjs';

const bridge = join(privateRoot, 'backup');
const request = join(bridge, 'request');
const status = join(bridge, 'status.json');

export async function backupStatus() {
  if (!releasesRoot) throw new DraftError('서버에서만 백업할 수 있습니다.', 403);
  const link = join(releasesRoot, 'html');
  try {
    const [text, file, info, slot, pending] = await Promise.all([
      readFile(status, 'utf8'), lstat(status), lstat(link, { bigint: true }), readlink(link),
      lstat(request).catch(error => { if (error.code !== 'ENOENT') throw error; }),
    ]);
    const { phase, latest } = JSON.parse(text);
    if (!['idle', 'offline', 'running', 'failed'].includes(phase) ||
        (latest && !Number.isSafeInteger(latest.saved))) throw new Error('Invalid backup status');
    const stale = Date.now() - file.mtimeMs > (phase === 'running' ? 900000 : 180000);
    const state = stale ? 'stale' : pending && !['running', 'offline'].includes(phase) ? 'queued' : phase;
    return {
      state,
      saved: latest?.saved ?? null,
      matches: latest ? latest.release === [info.ino, info.mtimeNs, slot].join(':') : null,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error);
    return { state: 'unavailable', saved: null, matches: null };
  }
}

export async function requestBackup() {
  const current = await backupStatus();
  if (!['idle', 'failed'].includes(current.state)) {
    throw new DraftError('현재 백업을 요청할 수 없습니다. 상태를 다시 확인하세요.', 409);
  }
  // Atomic across simultaneous requests. The host accepts no paths or commands.
  try {
    await mkdir(request, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new DraftError('이미 백업을 요청했습니다.', 409);
    throw error;
  }
  return { ...current, state: 'queued' };
}

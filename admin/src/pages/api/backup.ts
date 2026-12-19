import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { releasesRoot } from '../../../paths.mjs';
import { backupStatus, requestBackup } from '../../lib/backup.mjs';
import { jsonAction } from '../../lib/json-action';

export const GET: APIRoute = async () => releasesRoot
  ? Response.json(await backupStatus())
  : new Response(null, { status: 403 });

export const POST = jsonAction(z.strictObject({ action: z.literal('backup') }),
  '잘못된 백업 요청입니다.', '백업을 요청하지 못했습니다.', requestBackup);

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// npm --prefix admin runs both Astro and the standalone server in admin/.
export const contentRoot = resolve(process.env.MUSIK_CONTENT_DIR || '../src/content');
export const privateRoot = resolve(process.env.MUSIK_ADMIN_DATA || join(homedir(), '.musik-admin'));
export const keyPath = process.env.MUSIK_ADMIN_KEY_FILE || join(privateRoot, 'access-key');
export const draftsRoot = join(privateRoot, 'drafts');
export const trashRoot = join(privateRoot, 'trash');
export const uploadsRoot = join(privateRoot, 'uploads');
export const imagesRoot = resolve(contentRoot, '../assets/imgs');
export const releasesRoot = process.env.MUSIK_RELEASES;

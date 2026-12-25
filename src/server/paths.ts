import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENV_APP_ROOT = process.env.DUOS_APP_ROOT?.trim() || '';

if (ENV_APP_ROOT && !fs.existsSync(path.resolve(ENV_APP_ROOT))) {
  throw new Error(
    `DUOS_APP_ROOT does not exist: "${ENV_APP_ROOT}" (resolved: "${path.resolve(ENV_APP_ROOT)}")`
  );
}

/**
 * Single cwd-independent application root.
 * - Uses explicit DUOS_APP_ROOT when provided (e.g. from Natify/desktop launcher copying server files).
 * - Otherwise derives the repository root directly from this module's location (src/server/paths.ts -> ../..).
 */
export const APP_ROOT = ENV_APP_ROOT
  ? path.resolve(ENV_APP_ROOT)
  : path.resolve(MODULE_DIR, '..', '..');

export const APP_ROOT_SOURCE: 'DUOS_APP_ROOT' | 'module-root' = ENV_APP_ROOT
  ? 'DUOS_APP_ROOT'
  : 'module-root';

export const DIST_DIR = path.join(APP_ROOT, 'dist');
export const DATA_DIR = path.join(APP_ROOT, 'data');
export const PROJECTS_ROOT = path.join(APP_ROOT, 'projects');
export const ENV_FILE_PATH = path.join(APP_ROOT, '.duos-env.json');
export const DOTENV_PATH = path.join(APP_ROOT, '.env');

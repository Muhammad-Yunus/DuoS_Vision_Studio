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

function resolveAppRoot(): { root: string; source: string } {
  if (ENV_APP_ROOT) {
    return { root: path.resolve(ENV_APP_ROOT), source: 'DUOS_APP_ROOT' };
  }
  const base = path.basename(MODULE_DIR);
  const parentBase = path.basename(path.dirname(MODULE_DIR));
  // Unbundled source: <root>/src/server/paths.ts
  if (base === 'server' && parentBase === 'src') {
    return { root: path.resolve(MODULE_DIR, '..', '..'), source: 'src/server' };
  }
  // Natify bundled entry: <root>/native/server.{js,mjs,cjs}
  if (base === 'native') {
    return { root: path.resolve(MODULE_DIR, '..'), source: 'native' };
  }
  // Bundled directly at <root>/server.{js,mjs,cjs}
  return { root: MODULE_DIR, source: 'module-dir' };
}

const resolved = resolveAppRoot();

/**
 * Single cwd-independent application root.
 * Uses explicit DUOS_APP_ROOT when provided; otherwise derives deterministically
 * from the module's own directory layout without guessing or falling back.
 */
export const APP_ROOT = resolved.root;
export const APP_ROOT_SOURCE = resolved.source;

export const DIST_DIR = path.join(APP_ROOT, 'dist');
export const DATA_DIR = path.join(APP_ROOT, 'data');
export const PROJECTS_ROOT = path.join(APP_ROOT, 'projects');
export const ENV_FILE_PATH = path.join(APP_ROOT, '.duos-env.json');
export const DOTENV_PATH = path.join(APP_ROOT, '.env');

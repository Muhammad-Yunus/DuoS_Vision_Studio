import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { desc, eq } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'duos_studio.db');
const sqlite = new Database(DB_PATH);
sqlite.pragma('journal_mode = WAL');

// Drizzle ORM schema
export const projectsTable = sqliteTable('projects', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  folderPath: text('folder_path').notNull(),
  targetOs: text('target_os').notNull().default('Buildroot SDK V2'),
  board: text('board').notNull().default('Milk-V Duo S (SG2000)'),
  activeMode: text('active_mode').notNull().default('big_core'),
  boardIp: text('board_ip').notNull().default('192.168.42.1'),
  updatedAt: text('updated_at').notNull(),
});

export const buildsTable = sqliteTable('builds', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectSlug: text('project_slug').notNull(),
  target: text('target').notNull(),
  mode: text('mode').notNull(), // 'real' | 'simulation'
  success: integer('success').notNull(), // 0 | 1
  durationMs: integer('duration_ms').notNull(),
  artifactPath: text('artifact_path').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

export const boardProfilesTable = sqliteTable('board_profiles', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  ipAddress: text('ip_address').notNull(),
  sshUser: text('ssh_user').notNull().default('root'),
  sshPort: integer('ssh_port').notNull().default(22),
  baudRate: integer('baud_rate').notNull().default(115200),
  rtspUrl: text('rtsp_url').notNull().default('rtsp://192.168.42.1:554/live'),
  updatedAt: text('updated_at').notNull(),
});

export const toolchainSettingsTable = sqliteTable('toolchain_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// Ensure schema exists
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    folder_path TEXT NOT NULL,
    target_os TEXT NOT NULL DEFAULT 'Buildroot SDK V2',
    board TEXT NOT NULL DEFAULT 'Milk-V Duo S (SG2000)',
    active_mode TEXT NOT NULL DEFAULT 'big_core',
    board_ip TEXT NOT NULL DEFAULT '192.168.42.1',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS builds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_slug TEXT NOT NULL,
    target TEXT NOT NULL,
    mode TEXT NOT NULL,
    success INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    artifact_path TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS board_profiles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    ssh_user TEXT NOT NULL DEFAULT 'root',
    ssh_port INTEGER NOT NULL DEFAULT 22,
    baud_rate INTEGER NOT NULL DEFAULT 115200,
    rtsp_url TEXT NOT NULL DEFAULT 'rtsp://192.168.42.1:554/live',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS toolchain_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

export const db = drizzle(sqlite);

export function seedDefaultBoardProfile(): void {
  const existing = db
    .select()
    .from(boardProfilesTable)
    .where(eq(boardProfilesTable.id, 'default-duos'))
    .get();
  if (!existing) {
    db.insert(boardProfilesTable)
      .values({
        id: 'default-duos',
        label: 'Milk-V Duo S (USB-RNDIS)',
        ipAddress: '192.168.42.1',
        sshUser: 'root',
        sshPort: 22,
        baudRate: 115200,
        rtspUrl: 'rtsp://192.168.42.1:554/live',
        updatedAt: new Date().toISOString(),
      })
      .run();
  }
}

export function upsertProjectIndex(row: {
  slug: string;
  name: string;
  description: string;
  folderPath: string;
  targetOs: string;
  board: string;
  activeMode: string;
  boardIp: string;
  updatedAt: string;
}): void {
  db.insert(projectsTable)
    .values(row)
    .onConflictDoUpdate({
      target: projectsTable.slug,
      set: {
        name: row.name,
        description: row.description,
        folderPath: row.folderPath,
        targetOs: row.targetOs,
        board: row.board,
        activeMode: row.activeMode,
        boardIp: row.boardIp,
        updatedAt: row.updatedAt,
      },
    })
    .run();
}

export function listProjectsIndex() {
  return db.select().from(projectsTable).orderBy(desc(projectsTable.updatedAt)).all();
}

export function recordBuild(entry: {
  projectSlug: string;
  target: string;
  mode: string;
  success: boolean;
  durationMs: number;
  artifactPath: string;
}): void {
  db.insert(buildsTable)
    .values({
      projectSlug: entry.projectSlug,
      target: entry.target,
      mode: entry.mode,
      success: entry.success ? 1 : 0,
      durationMs: entry.durationMs,
      artifactPath: entry.artifactPath,
      createdAt: new Date().toISOString(),
    })
    .run();
}

export function listRecentBuilds(projectSlug?: string) {
  if (projectSlug) {
    return db
      .select()
      .from(buildsTable)
      .where(eq(buildsTable.projectSlug, projectSlug))
      .orderBy(desc(buildsTable.id))
      .limit(20)
      .all();
  }
  return db.select().from(buildsTable).orderBy(desc(buildsTable.id)).limit(20).all();
}

export function deleteProjectIndex(slug: string): void {
  db.delete(buildsTable).where(eq(buildsTable.projectSlug, slug)).run();
  db.delete(projectsTable).where(eq(projectsTable.slug, slug)).run();
}

export function closeDb(): void {
  sqlite.close();
}

seedDefaultBoardProfile();

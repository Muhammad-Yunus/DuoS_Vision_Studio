import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { and, desc, eq, gte, like } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';

import { DATA_DIR } from './paths.ts';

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

export const detectionEventsTable = sqliteTable('detection_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectSlug: text('project_slug').notNull(),
  label: text('label').notNull(),
  classId: integer('class_id').notNull().default(0),
  score: text('score').notNull().default('0'),
  boxJson: text('box_json').notNull().default('{}'),
  fps: text('fps').notNull().default('0'),
  boxCount: integer('box_count').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const uiDashboardsTable = sqliteTable('ui_dashboards', {
  projectSlug: text('project_slug').primaryKey(),
  layoutJson: text('layout_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const uiDashboardVariantsTable = sqliteTable('ui_dashboard_variants', {
  id: text('id').primaryKey(),
  projectSlug: text('project_slug').notNull(),
  name: text('name').notNull(),
  layoutJson: text('layout_json').notNull(),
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
  CREATE TABLE IF NOT EXISTS detection_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_slug TEXT NOT NULL,
    label TEXT NOT NULL,
    class_id INTEGER NOT NULL DEFAULT 0,
    score TEXT NOT NULL DEFAULT '0',
    box_json TEXT NOT NULL DEFAULT '{}',
    fps TEXT NOT NULL DEFAULT '0',
    box_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_detection_events_slug_time
    ON detection_events (project_slug, id DESC);
  CREATE TABLE IF NOT EXISTS ui_dashboards (
    project_slug TEXT PRIMARY KEY,
    layout_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ui_dashboard_variants (
    id TEXT PRIMARY KEY,
    project_slug TEXT NOT NULL,
    name TEXT NOT NULL,
    layout_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ui_variants_slug
    ON ui_dashboard_variants (project_slug, updated_at DESC);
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
  db.delete(detectionEventsTable).where(eq(detectionEventsTable.projectSlug, slug)).run();
  db.delete(uiDashboardsTable).where(eq(uiDashboardsTable.projectSlug, slug)).run();
  db.delete(uiDashboardVariantsTable).where(eq(uiDashboardVariantsTable.projectSlug, slug)).run();
  db.delete(projectsTable).where(eq(projectsTable.slug, slug)).run();
}

let lastPruneCheck = 0;

export function recordDetectionEvent(entry: {
  projectSlug: string;
  label: string;
  classId: number;
  score: number;
  box: Record<string, unknown>;
  fps: number;
  boxCount: number;
}): void {
  db.insert(detectionEventsTable)
    .values({
      projectSlug: entry.projectSlug || 'default',
      label: String(entry.label || 'object').slice(0, 64),
      classId: Number.isFinite(entry.classId) ? Math.round(entry.classId) : 0,
      score: Number.isFinite(entry.score) ? entry.score.toFixed(3) : '0',
      boxJson: JSON.stringify(entry.box ?? {}),
      fps: Number.isFinite(entry.fps) ? entry.fps.toFixed(1) : '0',
      boxCount: Number.isFinite(entry.boxCount) ? Math.round(entry.boxCount) : 0,
      createdAt: new Date().toISOString(),
    })
    .run();

  const now = Date.now();
  if (now - lastPruneCheck > 60_000) {
    lastPruneCheck = now;
    try {
      sqlite
        .prepare(
          `DELETE FROM detection_events WHERE id NOT IN (SELECT id FROM detection_events ORDER BY id DESC LIMIT 5000)`
        )
        .run();
    } catch {
      // non-fatal prune error
    }
  }
}

export function queryDetectionEvents(params: {
  projectSlug: string;
  label?: string;
  sinceIso?: string;
  limit?: number;
}) {
  const safeLimit = Math.max(1, Math.min(200, Math.round(params.limit ?? 50)));
  const conditions = [eq(detectionEventsTable.projectSlug, params.projectSlug)];
  if (params.label && params.label.trim()) {
    conditions.push(like(detectionEventsTable.label, `%${params.label.trim()}%`));
  }
  if (params.sinceIso && !Number.isNaN(Date.parse(params.sinceIso))) {
    conditions.push(gte(detectionEventsTable.createdAt, params.sinceIso));
  }
  const rows = db
    .select()
    .from(detectionEventsTable)
    .where(and(...conditions))
    .orderBy(desc(detectionEventsTable.id))
    .limit(safeLimit)
    .all();

  const summaryMap = new Map<string, number>();
  for (const r of rows) {
    summaryMap.set(r.label, (summaryMap.get(r.label) ?? 0) + 1);
  }
  return {
    rows: rows.map((r) => ({
      id: r.id,
      projectSlug: r.projectSlug,
      label: r.label,
      classId: r.classId,
      score: Number(r.score),
      box: (() => {
        try {
          return JSON.parse(r.boxJson) as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
      fps: Number(r.fps),
      boxCount: r.boxCount,
      createdAt: r.createdAt,
    })),
    countsByLabel: Object.fromEntries(summaryMap.entries()),
    totalReturned: rows.length,
  };
}

export function listWebUiVariants(projectSlug: string): Array<{
  id: string;
  projectSlug: string;
  name: string;
  widgets: unknown[];
  updatedAt: string;
}> {
  const rows = db
    .select()
    .from(uiDashboardVariantsTable)
    .where(eq(uiDashboardVariantsTable.projectSlug, projectSlug))
    .orderBy(desc(uiDashboardVariantsTable.updatedAt))
    .all();

  return rows.map((r) => {
    let widgets: unknown[] = [];
    try {
      const parsed = JSON.parse(r.layoutJson);
      widgets = Array.isArray(parsed) ? parsed : [];
    } catch {
      widgets = [];
    }
    return {
      id: r.id,
      projectSlug: r.projectSlug,
      name: r.name,
      widgets,
      updatedAt: r.updatedAt,
    };
  });
}

export function saveWebUiVariant(
  projectSlug: string,
  input: { id: string; name: string; widgets: unknown[] }
): { id: string; projectSlug: string; name: string; widgets: unknown[]; updatedAt: string } {
  const updatedAt = new Date().toISOString();
  const safeName = String(input.name || 'Untitled Web UI').trim().slice(0, 80) || 'Untitled Web UI';
  const layoutJson = JSON.stringify(Array.isArray(input.widgets) ? input.widgets : []);
  db.insert(uiDashboardVariantsTable)
    .values({
      id: input.id,
      projectSlug,
      name: safeName,
      layoutJson,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: uiDashboardVariantsTable.id,
      set: {
        name: safeName,
        layoutJson,
        updatedAt,
      },
    })
    .run();
  return {
    id: input.id,
    projectSlug,
    name: safeName,
    widgets: Array.isArray(input.widgets) ? input.widgets : [],
    updatedAt,
  };
}

export function deleteWebUiVariant(projectSlug: string, id: string): boolean {
  const info = db
    .delete(uiDashboardVariantsTable)
    .where(and(eq(uiDashboardVariantsTable.projectSlug, projectSlug), eq(uiDashboardVariantsTable.id, id)))
    .run();
  return info.changes > 0;
}

export function getWebUiLayout(projectSlug: string): { widgets: unknown[]; updatedAt: string } | null {
  const first = listWebUiVariants(projectSlug)[0];
  if (first) return { widgets: first.widgets, updatedAt: first.updatedAt };
  const row = db
    .select()
    .from(uiDashboardsTable)
    .where(eq(uiDashboardsTable.projectSlug, projectSlug))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.layoutJson) as unknown[];
    return { widgets: Array.isArray(parsed) ? parsed : [], updatedAt: row.updatedAt };
  } catch {
    return null;
  }
}

export function saveWebUiLayout(projectSlug: string, widgets: unknown[]): { updatedAt: string } {
  const updatedAt = new Date().toISOString();
  db.insert(uiDashboardsTable)
    .values({
      projectSlug,
      layoutJson: JSON.stringify(widgets),
      updatedAt,
    })
    .onConflictDoUpdate({
      target: uiDashboardsTable.projectSlug,
      set: {
        layoutJson: JSON.stringify(widgets),
        updatedAt,
      },
    })
    .run();
  return { updatedAt };
}

export function closeDb(): void {
  sqlite.close();
}

seedDefaultBoardProfile();

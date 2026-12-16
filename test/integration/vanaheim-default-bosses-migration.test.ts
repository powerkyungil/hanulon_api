import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { runMigrations } from '../../src/infrastructure/db/migration-runner';
import {
  BOSS_CATALOG_VERSION,
  DEFAULT_BOSS_DEFINITIONS,
} from '../../src/modules/bosses/bosses.constants';
import { BossesRepository } from '../../src/modules/bosses/bosses.repository';
import { BossesService } from '../../src/modules/bosses/bosses.service';

const MIGRATION_DIRECTORY = join(process.cwd(), 'src/infrastructure/db/migrations');
const VANAHEIM_MIGRATION = '031_vanaheim_default_bosses.sql';
const CATALOG_SYNC_MIGRATION = '032_boss_catalog_sync_state.sql';
const VANAHEIM_BOSSES = ['엘디르', '안나르엘디르', '스쿨드', '스카디', '에기르'];

const openDatabases: Database.Database[] = [];
const tempDirectories: string[] = [];

afterEach(() => {
  openDatabases.splice(0).forEach((db) => db.close());
  tempDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true }));
});

// Builds a database as it looked before the Vanaheim migration shipped.
const createLegacyDatabase = () => {
  const directory = mkdtempSync(join(tmpdir(), 'odin-vanaheim-migration-'));
  tempDirectories.push(directory);
  readdirSync(MIGRATION_DIRECTORY)
    .filter((fileName) => fileName.endsWith('.sql') && fileName < VANAHEIM_MIGRATION)
    .forEach((fileName) =>
      copyFileSync(join(MIGRATION_DIRECTORY, fileName), join(directory, fileName)),
    );

  const db = new Database(':memory:');
  openDatabases.push(db);
  db.pragma('foreign_keys = ON');
  runMigrations(db, directory);

  const applyVanaheimMigration = () => {
    copyFileSync(
      join(MIGRATION_DIRECTORY, VANAHEIM_MIGRATION),
      join(directory, VANAHEIM_MIGRATION),
    );
    runMigrations(db, directory);
  };
  // Applies the catalog sync migration and every later migration the current
  // repositories depend on.
  const applyCatalogSyncMigration = () => {
    readdirSync(MIGRATION_DIRECTORY)
      .filter((fileName) => fileName.endsWith('.sql') && fileName >= CATALOG_SYNC_MIGRATION)
      .forEach((fileName) =>
        copyFileSync(join(MIGRATION_DIRECTORY, fileName), join(directory, fileName)),
      );
    runMigrations(db, directory);
  };
  return { db, directory, applyVanaheimMigration, applyCatalogSyncMigration };
};

const defaultsAfter031 = DEFAULT_BOSS_DEFINITIONS.filter(
  ({ boss }) => boss !== '프레이' && boss !== '길드 쟁탈전',
);
const legacyDefaults = defaultsAfter031.filter(({ region }) => region !== '바나하임');

const createGuild = (db: Database.Database, id: number, seeded: boolean) => {
  db.prepare('INSERT INTO guilds (id, name) VALUES (?, ?)').run(id, `길드 ${id}`);
  if (!seeded) return;
  db.prepare('INSERT INTO boss_definition_seed_state (guild_id) VALUES (?)').run(id);
  const insert = db.prepare(
    `
      INSERT INTO boss_definitions (
        guild_id, type, region, boss, cooldown_hours, time_text, days, color, sort_order
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
  );
  legacyDefaults.forEach((definition, index) =>
    insert.run(
      id,
      definition.type,
      definition.region,
      definition.boss,
      definition.cooldownHours,
      definition.timeText,
      definition.days,
      definition.color,
      index,
    ),
  );
};

const orderedKeys = (db: Database.Database, guildId: number) =>
  (
    db
      .prepare(
        'SELECT type, region, boss FROM boss_definitions WHERE guild_id = ? ORDER BY sort_order, id',
      )
      .all(guildId) as Array<{ type: string; region: string; boss: string }>
  ).map(({ type, region, boss }) => `${type}|${region}|${boss}`);

const vanaheimRows = (db: Database.Database, guildId: number) =>
  db
    .prepare(
      `
        SELECT type, boss, cooldown_hours AS cooldownHours
        FROM boss_definitions
        WHERE guild_id = ? AND region = '바나하임'
        ORDER BY sort_order, id
      `,
    )
    .all(guildId) as Array<{ type: string; boss: string; cooldownHours: number }>;

const expectedOrder = DEFAULT_BOSS_DEFINITIONS.map(
  ({ type, region, boss }) => `${type}|${region}|${boss}`,
);

interface PreviewSummary {
  guild_id: number;
  migration_031_add_rows: number;
  sync_add_rows: number;
  sync_delete_rows: number;
  sync_value_change_rows: number;
  sync_order_only_rows: number;
  delete_current_schedules: number;
  move_current_schedules: number;
}

const readImpactReport = (db: Database.Database) => {
  const statements = readFileSync('ops/sql/boss-catalog-sync-impact.sql', 'utf8')
    .replace(/^(?:--|\.).*$/gm, '')
    .split(';')
    .map((sql) => sql.trim())
    .filter(Boolean);
  return statements.flatMap((sql) => {
    const statement = db.prepare(sql);
    if (statement.reader) return [statement.all()];
    statement.run();
    return [];
  });
};

describe('vanaheim default boss migration', () => {
  it('adds Vanaheim bosses right after Niflheim for each type in seeded guilds', () => {
    const { db, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 10, true);

    applyVanaheimMigration();

    expect(orderedKeys(db, 10)).toEqual(
      defaultsAfter031.map(({ type, region, boss }) => `${type}|${region}|${boss}`),
    );
    expect(vanaheimRows(db, 10)).toEqual(
      (['침공', '본섭'] as const).flatMap((type) =>
        VANAHEIM_BOSSES.map((boss) => ({
          type,
          boss,
          cooldownHours: boss === '에기르' ? 120 : 60,
        })),
      ),
    );
  });

  it('keeps a guild custom order and places Vanaheim after its Niflheim bosses', () => {
    const { db, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 11, true);
    // Move 본섭 니플하임 to the very end of the list.
    db.prepare(
      `UPDATE boss_definitions SET sort_order = sort_order + 1000
       WHERE guild_id = 11 AND type = '본섭' AND region = '니플하임'`,
    ).run();
    const before = orderedKeys(db, 11);

    applyVanaheimMigration();

    const after = orderedKeys(db, 11);
    expect(after.filter((key) => !key.includes('|바나하임|'))).toEqual(before);
    expect(after.slice(-5)).toEqual(VANAHEIM_BOSSES.map((boss) => `본섭|바나하임|${boss}`));
    const invasionNiflheimEnd = after.lastIndexOf('침공|니플하임|이미르');
    expect(after.slice(invasionNiflheimEnd + 1, invasionNiflheimEnd + 6)).toEqual(
      VANAHEIM_BOSSES.map((boss) => `침공|바나하임|${boss}`),
    );
  });

  it('skips bosses a manager already added by hand', () => {
    const { db, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 12, true);
    db.prepare(
      `INSERT INTO boss_definitions (guild_id, type, region, boss, cooldown_hours, sort_order)
       VALUES (12, '본섭', '바나하임', '엘디르', 48, 999)`,
    ).run();

    applyVanaheimMigration();

    const rows = vanaheimRows(db, 12);
    expect(rows.filter((row) => row.type === '본섭' && row.boss === '엘디르')).toEqual([
      { type: '본섭', boss: '엘디르', cooldownHours: 48 },
    ]);
    expect(rows).toHaveLength(10);
  });

  it('leaves unseeded guilds to the catalog sync without duplicates', () => {
    const { db, applyVanaheimMigration, applyCatalogSyncMigration } = createLegacyDatabase();
    createGuild(db, 13, false);

    applyVanaheimMigration();
    expect(orderedKeys(db, 13)).toEqual([]);

    applyCatalogSyncMigration();
    new BossesService(new BossesRepository(db)).ensureDefinitions(13);
    expect(orderedKeys(db, 13)).toEqual(expectedOrder);
  });

  it('preserves both existing Freya IDs and applies the new fixed event and legacy removals', () => {
    const { db, applyVanaheimMigration, applyCatalogSyncMigration } = createLegacyDatabase();
    createGuild(db, 30, true);
    createGuild(db, 31, true);
    const insert = db.prepare(`
      INSERT INTO boss_definitions
        (guild_id, type, region, boss, cooldown_hours, time_text, days, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 999)
    `);
    const invasionId = insert.run(30, '침공', '니플하임', '프레이', 72, null, null).lastInsertRowid;
    const mainnetId = insert.run(30, '본섭', '니플하임', '프레이', 60, null, null).lastInsertRowid;
    db.prepare('UPDATE boss_definitions SET sort_order = 900 WHERE id = ?').run(invasionId);
    const removedIds = [
      insert.run(30, '본섭', '공통', '거점', 12, null, null).lastInsertRowid,
      insert.run(31, '고정', '공통', '길드 쟁탈전&길던', 0, '21:30:00', '월').lastInsertRowid,
      insert.run(31, '고정', '공통', '서버이전권 오픈', 0, '22:00:00', '월').lastInsertRowid,
    ];
    const [preview, removals, scheduleActions, valueChanges] = readImpactReport(db);
    expect((preview as PreviewSummary[]).filter((row) => row.guild_id >= 30)).toMatchObject([
      { guild_id: 30, migration_031_add_rows: 10, sync_add_rows: 1, sync_delete_rows: 1 },
      { guild_id: 31, migration_031_add_rows: 10, sync_add_rows: 3, sync_delete_rows: 2 },
    ]);
    expect(removals).toEqual(
      removedIds.map((id) =>
        expect.objectContaining({ boss_definition_id: id, reason: 'NOT_IN_CATALOG' }),
      ),
    );
    expect(scheduleActions).toEqual([]);
    expect(valueChanges).toEqual([
      expect.objectContaining({
        boss_definition_id: invasionId,
        cooldown_hours: 72,
        new_cooldown_hours: 60,
      }),
    ]);

    applyVanaheimMigration();
    // 031 anchors on the maximum existing Niflheim position, including custom Freya.
    const anchorPositions = db
      .prepare(
        `SELECT sort_order FROM boss_definitions
      WHERE guild_id = 30 AND type = ? AND boss IN ('프레이', '엘디르')
      ORDER BY sort_order`,
      )
      .pluck();
    for (const type of ['침공', '본섭']) {
      const [freya, eldir] = anchorPositions.all(type) as number[];
      expect(eldir).toBe(freya! + 1);
    }
    applyCatalogSyncMigration();
    const synced = new BossesService(new BossesRepository(db)).syncAllGuilds();
    expect(synced.find(({ guildId }) => guildId === 30)).toMatchObject({
      addedCount: 1,
      deletedCount: 1,
    });
    expect(synced.find(({ guildId }) => guildId === 31)).toMatchObject({
      addedCount: 3,
      deletedCount: 2,
    });
    expect(orderedKeys(db, 30)).toEqual(expectedOrder);
    expect(orderedKeys(db, 31)).toEqual(expectedOrder);
    expect(
      db
        .prepare(
          `SELECT id, type, cooldown_hours FROM boss_definitions
        WHERE guild_id = 30 AND region = '니플하임' AND boss = '프레이' ORDER BY sort_order`,
        )
        .all(),
    ).toEqual([
      { id: invasionId, type: '침공', cooldown_hours: 60 },
      { id: mainnetId, type: '본섭', cooldown_hours: 60 },
    ]);
    expect(
      db
        .prepare(
          `SELECT type, region, time_text, days FROM boss_definitions
        WHERE guild_id = 30 AND boss = '길드 쟁탈전'`,
        )
        .get(),
    ).toEqual({ type: '고정', region: '공통', time_text: '21:30:00', days: '월' });
    expect(readImpactReport(db)).toEqual([[], [], [], []]);
  });

  it('reports the same additions, changes, and schedule actions as migration and startup sync', () => {
    const { db, applyVanaheimMigration, applyCatalogSyncMigration } = createLegacyDatabase();
    createGuild(db, 20, true);
    createGuild(db, 21, false);
    createGuild(db, 22, false);
    db.exec(`INSERT INTO boss_definition_seed_state (guild_id) VALUES (22);
      UPDATE boss_definitions SET cooldown_hours = 7, sort_order = 999
      WHERE guild_id = 20 AND type = '본섭' AND boss = '파르바'`);
    const parba = db
      .prepare(
        `SELECT id FROM boss_definitions
      WHERE guild_id = 20 AND type = '본섭' AND boss = '파르바'`,
      )
      .pluck()
      .get();
    const insertBoss = db.prepare(`INSERT INTO boss_definitions
      (guild_id, type, region, boss, cooldown_hours, sort_order)
      VALUES (20, '본섭', ?, ?, ?, 990)`);
    const duplicate = insertBoss.run('요툰하임', '파르바', 12).lastInsertRowid;
    const custom = insertBoss.run('사용자 지역', '사용자 보스', 1).lastInsertRowid;
    insertBoss.run('바나하임', '엘디르', 1);
    const insertSchedule = db.prepare(`INSERT INTO boss_schedules
      (guild_id, boss_definition_id, spawn_time, created_by, created_at)
      VALUES (20, ?, ?, 1, ?)`);
    const older = insertSchedule.run(
      parba,
      1_990_000_000_000,
      '2026-12-06 00:00:00',
    ).lastInsertRowid;
    const latest = insertSchedule.run(
      duplicate,
      1_980_000_000_000,
      '2026-12-07 00:00:00',
    ).lastInsertRowid;
    const outOfCatalog = insertSchedule.run(
      custom,
      1_970_000_000_000,
      '2026-12-07 00:00:00',
    ).lastInsertRowid;
    const [pre031, removedDefinitions, scheduleActions] = readImpactReport(db);

    const [seeded, unseeded, emptySeeded] = (pre031 as PreviewSummary[]).filter(
      (row) => row.guild_id >= 20,
    );
    expect([seeded, unseeded, emptySeeded].map((row) => row?.migration_031_add_rows)).toEqual([
      9, 0, 10,
    ]);
    expect(seeded).toMatchObject({
      sync_delete_rows: 2,
      delete_current_schedules: 2,
      move_current_schedules: 1,
    });
    expect(removedDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          boss_definition_id: duplicate,
          kept_definition_id: parba,
          reason: 'DUPLICATE',
        }),
        expect.objectContaining({ boss_definition_id: custom, reason: 'NOT_IN_CATALOG' }),
      ]),
    );
    expect(scheduleActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ schedule_id: older, action: 'DELETE_OLDER_DUPLICATE' }),
        expect.objectContaining({
          schedule_id: latest,
          kept_definition_id: parba,
          action: 'MOVE_LATEST_TO_KEPT_DEFINITION',
        }),
        expect.objectContaining({ schedule_id: outOfCatalog, action: 'DELETE_NOT_IN_CATALOG' }),
      ]),
    );

    const countVanaheim = (id: number) => vanaheimRows(db, id).length;
    const countsBefore031 = [20, 21, 22].map(countVanaheim);
    applyVanaheimMigration();
    expect([20, 21, 22].map((id, index) => countVanaheim(id) - countsBefore031[index]!)).toEqual([
      9, 0, 10,
    ]);
    const [post031] = readImpactReport(db);
    expect(post031).toEqual(
      (pre031 as PreviewSummary[]).map((row) => ({ ...row, migration_031_add_rows: 0 })),
    );

    applyCatalogSyncMigration();
    expect(readImpactReport(db)[0]).toEqual(post031);
    const repository = new BossesRepository(db);
    repository.syncCatalog(21, DEFAULT_BOSS_DEFINITIONS, BOSS_CATALOG_VERSION);
    db.exec(
      "UPDATE boss_definitions SET cooldown_hours = 7 WHERE guild_id = 21 AND boss = '파르바'",
    );
    expect(readImpactReport(db)[0]).toEqual(
      (post031 as PreviewSummary[]).filter((row) => row.guild_id !== 21),
    );

    const actual = new BossesService(repository).syncAllGuilds();
    expect(actual).toEqual(
      (post031 as PreviewSummary[])
        .filter((row) => row.guild_id !== 21)
        .map((row) => ({
          guildId: row.guild_id,
          addedCount: row.sync_add_rows,
          updatedCount: row.sync_value_change_rows + row.sync_order_only_rows,
          deletedCount: row.sync_delete_rows,
        })),
    );
    expect(
      db.prepare('SELECT id, boss_definition_id FROM boss_schedules WHERE guild_id = 20').all(),
    ).toEqual([{ id: latest, boss_definition_id: parba }]);
    expect(readImpactReport(db)).toEqual([[], [], [], []]);
  });

  // The migration itself runs once. Restoring deleted catalog bosses is now the
  // job of the server catalog sync (see boss-catalog-sync.test.ts).
  it('runs once and does not reinsert a Vanaheim boss deleted afterwards', () => {
    const { db, directory, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 14, true);
    applyVanaheimMigration();

    db.prepare(
      `DELETE FROM boss_definitions
       WHERE guild_id = 14 AND type = '침공' AND region = '바나하임' AND boss = '스카디'`,
    ).run();
    runMigrations(db, directory);

    const rows = vanaheimRows(db, 14);
    expect(rows).toHaveLength(9);
    expect(rows.some((row) => row.type === '침공' && row.boss === '스카디')).toBe(false);
    expect(
      db
        .prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version = ?')
        .get(VANAHEIM_MIGRATION.replace(/\.sql$/, '')),
    ).toEqual({ count: 1 });
  });
});

import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { runMigrations } from '../../src/infrastructure/db/migration-runner';
import { DEFAULT_BOSS_DEFINITIONS } from '../../src/modules/bosses/bosses.constants';
import { BossesRepository } from '../../src/modules/bosses/bosses.repository';

const MIGRATION_DIRECTORY = join(process.cwd(), 'src/infrastructure/db/migrations');
const VANAHEIM_MIGRATION = '031_vanaheim_default_bosses.sql';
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
    .filter((fileName) => fileName.endsWith('.sql') && fileName !== VANAHEIM_MIGRATION)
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
  return { db, directory, applyVanaheimMigration };
};

const legacyDefaults = DEFAULT_BOSS_DEFINITIONS.filter(
  (definition) => definition.region !== '바나하임',
);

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

describe('vanaheim default boss migration', () => {
  it('adds Vanaheim bosses right after Niflheim for each type in seeded guilds', () => {
    const { db, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 10, true);

    applyVanaheimMigration();

    expect(orderedKeys(db, 10)).toEqual(expectedOrder);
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

  it('leaves unseeded guilds to ensureDefaults without duplicates', () => {
    const { db, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 13, false);

    applyVanaheimMigration();
    expect(orderedKeys(db, 13)).toEqual([]);

    new BossesRepository(db).ensureDefaults(13);
    expect(orderedKeys(db, 13)).toEqual(expectedOrder);
  });

  it('runs once and never restores a Vanaheim boss deleted afterwards', () => {
    const { db, directory, applyVanaheimMigration } = createLegacyDatabase();
    createGuild(db, 14, true);
    applyVanaheimMigration();

    db.prepare(
      `DELETE FROM boss_definitions
       WHERE guild_id = 14 AND type = '침공' AND region = '바나하임' AND boss = '스카디'`,
    ).run();
    runMigrations(db, directory);
    new BossesRepository(db).ensureDefaults(14);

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

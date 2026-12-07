import fs from 'node:fs';
import path from 'node:path';

import Database from 'better-sqlite3';

import type { AppConfig } from '../../config/env';
import { ensureDefaultMemberInvites } from './default-member-invites';
import { runMigrations } from './migration-runner';

export interface DatabaseContext {
  db: Database.Database;
  migrationsApplied: number;
}

const busyTimeoutMs = 5000;

const enableWal = (db: Database.Database): void => {
  const deadline = Date.now() + busyTimeoutMs;
  const retrySignal = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      db.pragma('journal_mode = WAL');
      return;
    } catch (error) {
      if (!(error instanceof Database.SqliteError) || error.code !== 'SQLITE_BUSY') throw error;
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw error;
      // The first WAL transition can return BUSY immediately despite busy_timeout.
      Atomics.wait(retrySignal, 0, 0, Math.min(25, remainingMs));
    }
  }
};

export const openDatabase = (config: AppConfig): DatabaseContext => {
  fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });

  const db = new Database(config.databasePath);
  try {
    db.pragma(`busy_timeout = ${busyTimeoutMs}`);
    db.pragma('foreign_keys = ON');
    enableWal(db);

    const migrationsDirectory = path.resolve(__dirname, 'migrations');
    const migrationsApplied = runMigrations(db, migrationsDirectory);
    ensureDefaultMemberInvites(db);
    return { db, migrationsApplied };
  } catch (error) {
    db.close();
    throw error;
  }
};

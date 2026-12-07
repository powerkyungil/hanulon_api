-- Boss definitions are managed by the server catalog (bosses.constants.ts).
-- Each guild keeps its own boss_definitions rows because schedules reference
-- them by id, and the server synchronizes those rows to the catalog. This
-- table records which catalog version each guild was last synchronized to and
-- what the synchronization changed.
CREATE TABLE boss_catalog_sync_state (
    guild_id INTEGER PRIMARY KEY REFERENCES guilds(id) ON DELETE CASCADE,
    catalog_version TEXT NOT NULL,
    added_count INTEGER NOT NULL DEFAULT 0 CHECK (added_count >= 0),
    updated_count INTEGER NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
    deleted_count INTEGER NOT NULL DEFAULT 0 CHECK (deleted_count >= 0),
    synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

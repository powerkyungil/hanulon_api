DROP INDEX IF EXISTS idx_invites_guild_role;
DROP INDEX IF EXISTS idx_invites_guild_role_unique;

ALTER TABLE invites RENAME TO invites_legacy;

CREATE TABLE invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL CHECK (role IN ('ADMIN', 'MEMBER', 'DEPUTY')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO invites (id, guild_id, code, role, created_at)
SELECT id, guild_id, code, role, created_at
FROM invites_legacy;

DROP TABLE invites_legacy;

CREATE INDEX idx_invites_guild_role ON invites (guild_id, role);
CREATE UNIQUE INDEX idx_invites_guild_role_unique ON invites (guild_id, role);

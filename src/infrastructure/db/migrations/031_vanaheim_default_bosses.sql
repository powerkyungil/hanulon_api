-- Add the Vanaheim region bosses to guilds that already received the default
-- boss list. Guilds without a seed marker get the full list (including
-- Vanaheim) from BossesRepository.ensureDefaults on first lookup, so they are
-- skipped here. The migration runner records this file in schema_migrations,
-- so a boss a guild manager deletes afterwards is never inserted again.
--
-- New rows go right after the same type's Niflheim bosses. Rows ordered after
-- that point move down by the number of inserted rows to keep the list stable.

CREATE TEMP TABLE vanaheim_seed (
    boss TEXT NOT NULL,
    cooldown_hours REAL NOT NULL,
    position INTEGER NOT NULL
);

INSERT INTO vanaheim_seed (boss, cooldown_hours, position) VALUES
    ('엘디르', 60, 1),
    ('안나르엘디르', 60, 2),
    ('스쿨드', 60, 3),
    ('스카디', 60, 4),
    ('에기르', 120, 5);

CREATE TEMP TABLE vanaheim_pending (
    guild_id INTEGER NOT NULL,
    boss TEXT NOT NULL,
    cooldown_hours REAL NOT NULL,
    position INTEGER NOT NULL
);

CREATE TEMP TABLE vanaheim_anchor (
    guild_id INTEGER PRIMARY KEY,
    anchor INTEGER NOT NULL,
    inserted_count INTEGER NOT NULL
);

-- 침공
INSERT INTO vanaheim_pending (guild_id, boss, cooldown_hours, position)
SELECT seeded.guild_id, seed.boss, seed.cooldown_hours, seed.position
FROM boss_definition_seed_state AS seeded
CROSS JOIN vanaheim_seed AS seed
WHERE NOT EXISTS (
    SELECT 1 FROM boss_definitions AS existing
    WHERE existing.guild_id = seeded.guild_id
      AND existing.type = '침공'
      AND existing.region = '바나하임'
      AND existing.boss = seed.boss
);

INSERT INTO vanaheim_anchor (guild_id, anchor, inserted_count)
SELECT
    pending.guild_id,
    COALESCE(
        (SELECT MAX(sort_order) FROM boss_definitions
            WHERE guild_id = pending.guild_id AND type = '침공' AND region = '니플하임'),
        (SELECT MAX(sort_order) FROM boss_definitions
            WHERE guild_id = pending.guild_id AND type = '침공'),
        (SELECT MAX(sort_order) FROM boss_definitions WHERE guild_id = pending.guild_id),
        -1
    ),
    COUNT(*)
FROM vanaheim_pending AS pending
GROUP BY pending.guild_id;

UPDATE boss_definitions
SET sort_order = sort_order + (
    SELECT inserted_count FROM vanaheim_anchor WHERE guild_id = boss_definitions.guild_id
)
WHERE sort_order > (
    SELECT anchor FROM vanaheim_anchor WHERE guild_id = boss_definitions.guild_id
);

INSERT INTO boss_definitions (guild_id, type, region, boss, cooldown_hours, sort_order)
SELECT
    pending.guild_id,
    '침공',
    '바나하임',
    pending.boss,
    pending.cooldown_hours,
    anchor.anchor + ROW_NUMBER() OVER (PARTITION BY pending.guild_id ORDER BY pending.position)
FROM vanaheim_pending AS pending
JOIN vanaheim_anchor AS anchor ON anchor.guild_id = pending.guild_id
ORDER BY pending.guild_id, pending.position;

DELETE FROM vanaheim_pending;
DELETE FROM vanaheim_anchor;

-- 본섭 (runs after 침공 so its anchor reflects the rows shifted above)
INSERT INTO vanaheim_pending (guild_id, boss, cooldown_hours, position)
SELECT seeded.guild_id, seed.boss, seed.cooldown_hours, seed.position
FROM boss_definition_seed_state AS seeded
CROSS JOIN vanaheim_seed AS seed
WHERE NOT EXISTS (
    SELECT 1 FROM boss_definitions AS existing
    WHERE existing.guild_id = seeded.guild_id
      AND existing.type = '본섭'
      AND existing.region = '바나하임'
      AND existing.boss = seed.boss
);

INSERT INTO vanaheim_anchor (guild_id, anchor, inserted_count)
SELECT
    pending.guild_id,
    COALESCE(
        (SELECT MAX(sort_order) FROM boss_definitions
            WHERE guild_id = pending.guild_id AND type = '본섭' AND region = '니플하임'),
        (SELECT MAX(sort_order) FROM boss_definitions
            WHERE guild_id = pending.guild_id AND type = '본섭'),
        (SELECT MAX(sort_order) FROM boss_definitions WHERE guild_id = pending.guild_id),
        -1
    ),
    COUNT(*)
FROM vanaheim_pending AS pending
GROUP BY pending.guild_id;

UPDATE boss_definitions
SET sort_order = sort_order + (
    SELECT inserted_count FROM vanaheim_anchor WHERE guild_id = boss_definitions.guild_id
)
WHERE sort_order > (
    SELECT anchor FROM vanaheim_anchor WHERE guild_id = boss_definitions.guild_id
);

INSERT INTO boss_definitions (guild_id, type, region, boss, cooldown_hours, sort_order)
SELECT
    pending.guild_id,
    '본섭',
    '바나하임',
    pending.boss,
    pending.cooldown_hours,
    anchor.anchor + ROW_NUMBER() OVER (PARTITION BY pending.guild_id ORDER BY pending.position)
FROM vanaheim_pending AS pending
JOIN vanaheim_anchor AS anchor ON anchor.guild_id = pending.guild_id
ORDER BY pending.guild_id, pending.position;

DROP TABLE vanaheim_seed;
DROP TABLE vanaheim_pending;
DROP TABLE vanaheim_anchor;

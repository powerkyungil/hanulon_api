-- BOSS-03 배포 영향 확인. 운영 DB의 백업 사본에서 실행한다.
-- sqlite3 "file:/path/odin-guild-backup.sqlite?mode=ro" < ops/sql/boss-catalog-sync-impact.sql
-- main은 URI로 읽기 전용으로 열고, 보고서용 스키마와 테이블은 메모리에만 만든다.
-- 032·033 이전에는 해당 빈 fallback 테이블을 읽는다. SQLite는 같은 이름의 main 테이블을 우선한다.
.bail on
.headers on
.mode column

ATTACH DATABASE ':memory:' AS preview_fallback;
CREATE TABLE preview_fallback.boss_catalog_sync_state (guild_id INTEGER, catalog_version TEXT);
CREATE TABLE preview_fallback.guild_dungeon_schedule_revisions (boss_definition_id INTEGER);
BEGIN;

CREATE TEMP TABLE preview_release AS
SELECT '4dcb50fa455ef3f4' AS catalog_version,
       NOT EXISTS (
           SELECT 1 FROM main.schema_migrations WHERE version = '031_vanaheim_default_bosses'
       ) AS apply_031;

CREATE TEMP TABLE preview_catalog AS
WITH catalog(type, region, boss, cooldown_hours, time_text, days, color, sort_order) AS (
    VALUES
        ('공통', '던전', '4층분노의모네가름', 12, NULL, NULL, NULL, 0),
        ('공통', '던전', '7층나태의드라우그', 24, NULL, NULL, NULL, 1),
        ('공통', '던전', '10층다인홀로크', 36, NULL, NULL, NULL, 2),
        ('공통', '던전', '최하층강글', 36, NULL, NULL, NULL, 3),
        ('공통', '던전', '최하층굴베', 36, NULL, NULL, NULL, 4),
        ('공통', '던전', '최하층스네르', 72, NULL, NULL, NULL, 5),
        ('침공', '요툰하임', '파르바', 12, NULL, NULL, NULL, 6),
        ('침공', '요툰하임', '흐니르', 12, NULL, NULL, NULL, 7),
        ('침공', '요툰하임', '셀로비아', 12, NULL, NULL, NULL, 8),
        ('침공', '요툰하임', '니드호그', 12, NULL, NULL, NULL, 9),
        ('침공', '요툰하임', '바우티', 12, NULL, NULL, NULL, 10),
        ('침공', '요툰하임', '페티', 12, NULL, NULL, NULL, 11),
        ('침공', '요툰하임', '야른', 12, NULL, NULL, NULL, 12),
        ('침공', '요툰하임', '티르', 72, NULL, NULL, NULL, 13),
        ('침공', '니다벨리르', '라이노르', 12, NULL, NULL, NULL, 14),
        ('침공', '니다벨리르', '라타토스크', 12, NULL, NULL, NULL, 15),
        ('침공', '니다벨리르', '비요른', 12, NULL, NULL, NULL, 16),
        ('침공', '니다벨리르', '헤르모드', 12, NULL, NULL, NULL, 17),
        ('침공', '니다벨리르', '스칼라니르', 12, NULL, NULL, NULL, 18),
        ('침공', '니다벨리르', '브륀힐드', 12, NULL, NULL, NULL, 19),
        ('침공', '니다벨리르', '수드리', 12, NULL, NULL, NULL, 20),
        ('침공', '니다벨리르', '토르', 72, NULL, NULL, NULL, 21),
        ('침공', '알브하임', '스바르트', 24, NULL, NULL, NULL, 22),
        ('침공', '알브하임', '모네가름', 24, NULL, NULL, NULL, 23),
        ('침공', '알브하임', '두라스로르', 24, NULL, NULL, NULL, 24),
        ('침공', '알브하임', '드라우그', 24, NULL, NULL, NULL, 25),
        ('침공', '알브하임', '굴베이그', 24, NULL, NULL, NULL, 26),
        ('침공', '알브하임', '오딘', 72, NULL, NULL, NULL, 27),
        ('침공', '무스펠', '신마라', 36, NULL, NULL, NULL, 28),
        ('침공', '무스펠', '메기르', 36, NULL, NULL, NULL, 29),
        ('침공', '무스펠', '헤르가름', 36, NULL, NULL, NULL, 30),
        ('침공', '무스펠', '탕그리스니르', 36, NULL, NULL, NULL, 31),
        ('침공', '무스펠', '엘드룬', 36, NULL, NULL, NULL, 32),
        ('침공', '무스펠', '우로보로스', 36, NULL, NULL, NULL, 33),
        ('침공', '무스펠', '수르트', 72, NULL, NULL, NULL, 34),
        ('침공', '아스가르드', '발리', 48, NULL, NULL, NULL, 35),
        ('침공', '아스가르드', '노트', 48, NULL, NULL, NULL, 36),
        ('침공', '아스가르드', '샤무크', 48, NULL, NULL, NULL, 37),
        ('침공', '아스가르드', '스칼드메르', 48, NULL, NULL, NULL, 38),
        ('침공', '아스가르드', '그로아', 48, NULL, NULL, NULL, 39),
        ('침공', '아스가르드', '미미르', 72, NULL, NULL, NULL, 40),
        ('침공', '니플하임', '히로킨', 60, NULL, NULL, NULL, 41),
        ('침공', '니플하임', '호드', 60, NULL, NULL, NULL, 42),
        ('침공', '니플하임', '헤이드', 60, NULL, NULL, NULL, 43),
        ('침공', '니플하임', '프레이', 60, NULL, NULL, NULL, 44),
        ('침공', '니플하임', '이미르', 120, NULL, NULL, NULL, 45),
        ('침공', '바나하임', '엘디르', 60, NULL, NULL, NULL, 46),
        ('침공', '바나하임', '안나르엘디르', 60, NULL, NULL, NULL, 47),
        ('침공', '바나하임', '스쿨드', 60, NULL, NULL, NULL, 48),
        ('침공', '바나하임', '스카디', 60, NULL, NULL, NULL, 49),
        ('침공', '바나하임', '에기르', 120, NULL, NULL, NULL, 50),
        ('본섭', '요툰하임', '파르바', 12, NULL, NULL, NULL, 51),
        ('본섭', '요툰하임', '흐니르', 12, NULL, NULL, NULL, 52),
        ('본섭', '요툰하임', '셀로비아', 12, NULL, NULL, NULL, 53),
        ('본섭', '요툰하임', '니드호그', 12, NULL, NULL, NULL, 54),
        ('본섭', '요툰하임', '바우티', 12, NULL, NULL, NULL, 55),
        ('본섭', '요툰하임', '페티', 12, NULL, NULL, NULL, 56),
        ('본섭', '요툰하임', '야른', 12, NULL, NULL, NULL, 57),
        ('본섭', '요툰하임', '티르', 72, NULL, NULL, NULL, 58),
        ('본섭', '니다벨리르', '라이노르', 12, NULL, NULL, NULL, 59),
        ('본섭', '니다벨리르', '라타토스크', 12, NULL, NULL, NULL, 60),
        ('본섭', '니다벨리르', '비요른', 12, NULL, NULL, NULL, 61),
        ('본섭', '니다벨리르', '헤르모드', 12, NULL, NULL, NULL, 62),
        ('본섭', '니다벨리르', '스칼라니르', 12, NULL, NULL, NULL, 63),
        ('본섭', '니다벨리르', '브륀힐드', 12, NULL, NULL, NULL, 64),
        ('본섭', '니다벨리르', '수드리', 12, NULL, NULL, NULL, 65),
        ('본섭', '니다벨리르', '토르', 72, NULL, NULL, NULL, 66),
        ('본섭', '알브하임', '스바르트', 24, NULL, NULL, NULL, 67),
        ('본섭', '알브하임', '모네가름', 24, NULL, NULL, NULL, 68),
        ('본섭', '알브하임', '두라스로르', 24, NULL, NULL, NULL, 69),
        ('본섭', '알브하임', '드라우그', 24, NULL, NULL, NULL, 70),
        ('본섭', '알브하임', '굴베이그', 24, NULL, NULL, NULL, 71),
        ('본섭', '알브하임', '오딘', 72, NULL, NULL, NULL, 72),
        ('본섭', '무스펠', '신마라', 36, NULL, NULL, NULL, 73),
        ('본섭', '무스펠', '메기르', 36, NULL, NULL, NULL, 74),
        ('본섭', '무스펠', '헤르가름', 36, NULL, NULL, NULL, 75),
        ('본섭', '무스펠', '탕그리스니르', 36, NULL, NULL, NULL, 76),
        ('본섭', '무스펠', '엘드룬', 36, NULL, NULL, NULL, 77),
        ('본섭', '무스펠', '우로보로스', 36, NULL, NULL, NULL, 78),
        ('본섭', '무스펠', '수르트', 72, NULL, NULL, NULL, 79),
        ('본섭', '아스가르드', '발리', 48, NULL, NULL, NULL, 80),
        ('본섭', '아스가르드', '노트', 48, NULL, NULL, NULL, 81),
        ('본섭', '아스가르드', '샤무크', 48, NULL, NULL, NULL, 82),
        ('본섭', '아스가르드', '스칼드메르', 48, NULL, NULL, NULL, 83),
        ('본섭', '아스가르드', '그로아', 48, NULL, NULL, NULL, 84),
        ('본섭', '아스가르드', '미미르', 72, NULL, NULL, NULL, 85),
        ('본섭', '니플하임', '히로킨', 60, NULL, NULL, NULL, 86),
        ('본섭', '니플하임', '호드', 60, NULL, NULL, NULL, 87),
        ('본섭', '니플하임', '헤이드', 60, NULL, NULL, NULL, 88),
        ('본섭', '니플하임', '프레이', 60, NULL, NULL, NULL, 89),
        ('본섭', '니플하임', '이미르', 120, NULL, NULL, NULL, 90),
        ('본섭', '바나하임', '엘디르', 60, NULL, NULL, NULL, 91),
        ('본섭', '바나하임', '안나르엘디르', 60, NULL, NULL, NULL, 92),
        ('본섭', '바나하임', '스쿨드', 60, NULL, NULL, NULL, 93),
        ('본섭', '바나하임', '스카디', 60, NULL, NULL, NULL, 94),
        ('본섭', '바나하임', '에기르', 120, NULL, NULL, NULL, 95),
        ('고정', '공통', '월드 보스', 0, '12:00:00', '월,화,수,목,금,토,일', NULL, 96),
        ('고정', '공통', '월드 보스', 0, '20:00:00', '월,화,수,목,금,토,일', NULL, 97),
        ('고정', '공통', '정예몬스터', 0, '19:00:00', '월,화,수,목,금,토,일', NULL, 98),
        ('고정', '공통', '니다 닻', 0, '18:30:00', '수', NULL, 99),
        ('고정', '공통', '알브 닻', 0, '20:30:00', '수', NULL, 100),
        ('고정', '공통', '성채보스', 0, '21:30:00', '화,목', NULL, 101),
        ('고정', '공통', '무스펠 닻', 0, '22:30:00', '수', NULL, 102),
        ('고정', '공통', '지옥성채보스', 0, '22:30:00', '목', NULL, 103),
        ('고정', '공통', '길드 쟁탈전', 0, '21:30:00', '월', NULL, 104)
)
SELECT *, CASE WHEN type = '고정' THEN COALESCE(time_text, '') ELSE '' END AS fixed_time_key
FROM catalog;

CREATE TEMP TABLE preview_guilds AS
SELECT g.id, g.name
FROM main.guilds AS g
CROSS JOIN preview_release AS release
WHERE NOT EXISTS (
    SELECT 1 FROM boss_catalog_sync_state AS state
    WHERE state.guild_id = g.id AND state.catalog_version = release.catalog_version
);

-- 031은 침공을 먼저 추가하고, 바뀐 순서를 기준으로 본섭을 추가한다.
-- 새 행 키는 기존 행과 겹치지 않으며 연결된 일정도 없으므로 가상 행의 id는 NULL이다.
CREATE TEMP TABLE preview_vanaheim_pending AS
WITH types(type) AS (VALUES ('침공'), ('본섭')),
seed(boss, cooldown_hours, position) AS (
    VALUES ('엘디르', 60, 1), ('안나르엘디르', 60, 2), ('스쿨드', 60, 3),
           ('스카디', 60, 4), ('에기르', 120, 5)
)
SELECT g.id AS guild_id, t.type, '바나하임' AS region, s.boss, s.cooldown_hours, s.position
FROM preview_guilds AS g
JOIN main.boss_definition_seed_state AS seeded ON seeded.guild_id = g.id
CROSS JOIN preview_release AS release
CROSS JOIN types AS t
CROSS JOIN seed AS s
WHERE release.apply_031
  AND NOT EXISTS (
      SELECT 1 FROM main.boss_definitions AS existing
      WHERE existing.guild_id = g.id AND existing.type = t.type
        AND existing.region = '바나하임' AND existing.boss = s.boss
  );

CREATE TEMP TABLE preview_after_031 AS
WITH
existing AS (
    SELECT d.id, d.guild_id, d.type, d.region, d.boss, d.cooldown_hours, d.time_text,
           d.days, d.color, d.sort_order
    FROM main.boss_definitions AS d
    JOIN preview_guilds AS g ON g.id = d.guild_id
    WHERE NOT EXISTS (
        SELECT 1 FROM guild_dungeon_schedule_revisions AS r WHERE r.boss_definition_id = d.id
    )
),
invasion_anchor AS (
    SELECT p.guild_id, p.inserted_count,
           COALESCE(
               MAX(e.sort_order) FILTER (WHERE e.type = '침공' AND e.region = '니플하임'),
               MAX(e.sort_order) FILTER (WHERE e.type = '침공'),
               MAX(e.sort_order), -1
           ) AS anchor
    FROM (
        SELECT guild_id, COUNT(*) AS inserted_count
        FROM preview_vanaheim_pending WHERE type = '침공' GROUP BY guild_id
    ) AS p
    LEFT JOIN existing AS e ON e.guild_id = p.guild_id
    GROUP BY p.guild_id
),
after_invasion AS (
    SELECT e.id, e.guild_id, e.type, e.region, e.boss, e.cooldown_hours, e.time_text,
           e.days, e.color,
           e.sort_order + CASE WHEN e.sort_order > a.anchor THEN a.inserted_count ELSE 0 END
               AS sort_order
    FROM existing AS e
    LEFT JOIN invasion_anchor AS a ON a.guild_id = e.guild_id
    UNION ALL
    SELECT NULL, p.guild_id, p.type, p.region, p.boss, p.cooldown_hours, NULL, NULL,
           NULL, a.anchor + ROW_NUMBER() OVER (PARTITION BY p.guild_id ORDER BY p.position)
    FROM preview_vanaheim_pending AS p
    JOIN invasion_anchor AS a ON a.guild_id = p.guild_id
    WHERE p.type = '침공'
),
mainnet_anchor AS (
    SELECT p.guild_id, p.inserted_count,
           COALESCE(
               MAX(e.sort_order) FILTER (WHERE e.type = '본섭' AND e.region = '니플하임'),
               MAX(e.sort_order) FILTER (WHERE e.type = '본섭'),
               MAX(e.sort_order), -1
           ) AS anchor
    FROM (
        SELECT guild_id, COUNT(*) AS inserted_count
        FROM preview_vanaheim_pending WHERE type = '본섭' GROUP BY guild_id
    ) AS p
    LEFT JOIN after_invasion AS e ON e.guild_id = p.guild_id
    GROUP BY p.guild_id
)
SELECT e.id, e.guild_id, e.type, e.region, e.boss, e.cooldown_hours, e.time_text,
       e.days, e.color,
       e.sort_order + CASE WHEN e.sort_order > a.anchor THEN a.inserted_count ELSE 0 END AS sort_order
FROM after_invasion AS e
LEFT JOIN mainnet_anchor AS a ON a.guild_id = e.guild_id
UNION ALL
SELECT NULL, p.guild_id, p.type, p.region, p.boss, p.cooldown_hours, NULL, NULL,
       NULL, a.anchor + ROW_NUMBER() OVER (PARTITION BY p.guild_id ORDER BY p.position)
FROM preview_vanaheim_pending AS p
JOIN mainnet_anchor AS a ON a.guild_id = p.guild_id
WHERE p.type = '본섭';

CREATE TEMP TABLE preview_definitions AS
WITH keyed AS (
    SELECT *, CASE WHEN type = '고정' THEN COALESCE(time_text, '') ELSE '' END AS fixed_time_key
    FROM preview_after_031
), ranked AS (
    SELECT *,
           FIRST_VALUE(id) OVER boss_key AS kept_id,
           ROW_NUMBER() OVER boss_key AS key_rank
    FROM keyed
    WINDOW boss_key AS (PARTITION BY guild_id, type, region, boss, fixed_time_key ORDER BY id)
)
SELECT r.*, c.type IS NOT NULL AS in_catalog,
       c.cooldown_hours AS new_cooldown_hours, c.time_text AS new_time_text,
       c.days AS new_days, c.color AS new_color, c.sort_order AS new_sort_order,
       c.type IS NOT NULL AND r.key_rank = 1 AND (
           r.cooldown_hours IS NOT c.cooldown_hours OR r.time_text IS NOT c.time_text
           OR r.days IS NOT c.days OR r.color IS NOT c.color
       ) AS value_change
FROM ranked AS r
LEFT JOIN preview_catalog AS c USING (type, region, boss, fixed_time_key);

CREATE TEMP TABLE preview_schedules AS
WITH ranked AS (
    SELECT d.guild_id, d.type, d.region, d.boss, d.kept_id, d.in_catalog,
           s.id AS schedule_id, s.boss_definition_id, s.spawn_time, s.created_at,
           ROW_NUMBER() OVER (
               PARTITION BY d.guild_id, d.type, d.region, d.boss, d.fixed_time_key
               ORDER BY s.created_at DESC, s.id DESC
           ) AS schedule_rank
    FROM preview_definitions AS d
    JOIN main.boss_schedules AS s ON s.guild_id = d.guild_id AND s.boss_definition_id = d.id
)
SELECT *, CASE
    WHEN NOT in_catalog THEN 'DELETE_NOT_IN_CATALOG'
    WHEN schedule_rank > 1 THEN 'DELETE_OLDER_DUPLICATE'
    WHEN boss_definition_id <> kept_id THEN 'MOVE_LATEST_TO_KEPT_DEFINITION'
    ELSE 'KEEP'
END AS action
FROM ranked;

-- 1) 길드별 031 추가와 이후 카탈로그 동기화 영향. 최신 버전 길드는 제외한다.
WITH migration_additions AS (
    SELECT guild_id, COUNT(*) AS added FROM preview_vanaheim_pending GROUP BY guild_id
), sync_additions AS (
    SELECT g.id AS guild_id, COUNT(*) AS added
    FROM preview_guilds AS g
    CROSS JOIN preview_catalog AS c
    WHERE NOT EXISTS (
        SELECT 1 FROM preview_definitions AS d
        WHERE d.guild_id = g.id AND d.type = c.type AND d.region = c.region
          AND d.boss = c.boss AND d.fixed_time_key = c.fixed_time_key
    )
    GROUP BY g.id
), sync_changes AS (
    SELECT guild_id,
           SUM(NOT in_catalog OR key_rank > 1) AS deleted,
           SUM(value_change) AS value_changes,
           SUM(in_catalog AND key_rank = 1 AND NOT value_change
               AND sort_order IS NOT new_sort_order) AS order_only_changes
    FROM preview_definitions
    GROUP BY guild_id
), schedule_changes AS (
    SELECT guild_id,
           SUM(action IN ('DELETE_NOT_IN_CATALOG', 'DELETE_OLDER_DUPLICATE')) AS deleted,
           SUM(action = 'MOVE_LATEST_TO_KEPT_DEFINITION') AS moved
    FROM preview_schedules
    GROUP BY guild_id
)
SELECT g.id AS guild_id, g.name AS guild_name,
       COALESCE(m.added, 0) AS migration_031_add_rows,
       COALESCE(a.added, 0) AS sync_add_rows,
       COALESCE(c.deleted, 0) AS sync_delete_rows,
       COALESCE(c.value_changes, 0) AS sync_value_change_rows,
       COALESCE(c.order_only_changes, 0) AS sync_order_only_rows,
       COALESCE(s.deleted, 0) AS delete_current_schedules,
       COALESCE(s.moved, 0) AS move_current_schedules
FROM preview_guilds AS g
LEFT JOIN migration_additions AS m ON m.guild_id = g.id
LEFT JOIN sync_additions AS a ON a.guild_id = g.id
LEFT JOIN sync_changes AS c ON c.guild_id = g.id
LEFT JOIN schedule_changes AS s ON s.guild_id = g.id
ORDER BY g.id;

-- 2) 삭제될 보스 정의와 중복 시 남길 정의.
SELECT guild_id, id AS boss_definition_id, type, region, boss, cooldown_hours, time_text,
       CASE WHEN in_catalog THEN 'DUPLICATE' ELSE 'NOT_IN_CATALOG' END AS reason,
       CASE WHEN in_catalog THEN kept_id END AS kept_definition_id
FROM preview_definitions
WHERE NOT in_catalog OR key_rank > 1
ORDER BY guild_id, type, region, boss, id;

-- 3) 옮기거나 삭제할 현재 일정. 중복이 있으면 등록 시각과 ID가 가장 큰 일정을 남긴다.
SELECT guild_id, type, region, boss, schedule_id, boss_definition_id,
       CASE WHEN in_catalog THEN kept_id END AS kept_definition_id, spawn_time, created_at, action
FROM preview_schedules
WHERE action <> 'KEEP'
ORDER BY guild_id, type, region, boss, schedule_id;

-- 4) 순서 외의 값이 바뀔 보스 정의.
SELECT guild_id, id AS boss_definition_id, type, region, boss,
       cooldown_hours, new_cooldown_hours, time_text, new_time_text,
       days, new_days, color, new_color
FROM preview_definitions
WHERE value_change
ORDER BY guild_id, type, region, boss, id;

ROLLBACK;
DETACH DATABASE preview_fallback;

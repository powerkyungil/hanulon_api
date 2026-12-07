# BOSS-03a 배포 절차 초안

BOSS-01부터 BOSS-03b까지의 API를 한 번에 전환한다. 031만 먼저 배포하면 일부 길드에서 수동 등록한 바나하임 보스가 기존 위치에 남아 새 항목과 떨어져 표시될 수 있다. 031은 각 유형에서 기존 니플하임의 마지막 순서를 기준으로 바나하임을 추가하며, 전체 배포에서는 카탈로그 동기화가 프레이를 포함한 서버 순서를 적용한다.

아래 예시는 운영 확인용이다. `DB_FILE`은 운영 `DB_PATH`를 해석한 절대 경로, `BACKUP_FILE`은 접근이 제한된 디렉터리의 새 백업 경로, `API_UNIT`은 운영 Fastify systemd 유닛 이름이다. PM2로 API를 운영한다면 해당 단계의 시작·중지·로그 명령을 `pm2 restart "$API_PROCESS" --update-env`, `pm2 stop "$API_PROCESS"`, `pm2 logs "$API_PROCESS" --nostream --lines 100`으로 적용한다.

## 1. 운영 DB 백업

```bash
test ! -e "$BACKUP_FILE" &&
  sqlite3 -readonly "$DB_FILE" ".backup '$BACKUP_FILE'" &&
  sqlite3 -readonly "$BACKUP_FILE" 'PRAGMA integrity_check;'
sqlite3 "file:$BACKUP_FILE?mode=ro" < ops/sql/boss-catalog-sync-impact.sql
```

무결성 검사에서 `ok`를 확인한다. 영향 SQL에서 031의 추가 건수와 카탈로그 동기화 건수를 각각 확인한다. 현재 일정 상세의 `MOVE_LATEST_TO_KEPT_DEFINITION`, `DELETE_OLDER_DUPLICATE`, `DELETE_NOT_IN_CATALOG`를 확인한다.

한울의 본섭·침공 프레이가 삭제 상세에 나오지 않고, 침공 프레이의 쿨타임 변경이 72→60으로 표시되는지 확인한다. `거점`, `길드 쟁탈전&길던`, `서버이전권 오픈`은 카탈로그 밖 항목으로 삭제 대상에 포함된다.

## 2. 구 API와 FCM 중지

```bash
sudo systemctl stop hanulon-boss-push.timer
sudo systemctl stop hanulon-boss-push.service "$API_UNIT"
systemctl is-active "$API_UNIT" hanulon-boss-push.service hanulon-boss-push.timer
curl --silent --show-error --fail http://127.0.0.1:3001/api/v1/health/live
```

세 유닛에 `inactive`가 표시되고 로컬 API에 연결할 수 없는지 확인한다. 처음 백업한 뒤 중지하기까지 쓰기가 들어왔을 수 있으므로 이 시점에 새 `BACKUP_FILE` 경로로 1단계의 백업·검사를 한 번 더 실행한다. 이 최종 백업을 복구 기준으로 삼는다.

## 3. 새 API 시작과 동기화 완료 확인

준비한 API 빌드와 031·032 SQL 파일을 운영 경로에 반영한 다음 실행한다.

```bash
sudo systemctl start "$API_UNIT"
curl --fail --silent --show-error http://127.0.0.1:3001/api/v1/health/ready
journalctl -u "$API_UNIT" --since '10 minutes ago' --no-pager
sqlite3 -readonly "$DB_FILE" <<'SQL'
SELECT version FROM schema_migrations
WHERE version IN ('031_vanaheim_default_bosses', '032_boss_catalog_sync_state')
ORDER BY version;

SELECT g.id AS pending_guild_id
FROM guilds AS g
LEFT JOIN boss_catalog_sync_state AS s ON s.guild_id = g.id
WHERE s.catalog_version IS NOT '4dcb50fa455ef3f4';

SELECT guild_id, added_count, updated_count, deleted_count
FROM boss_catalog_sync_state
WHERE catalog_version = '4dcb50fa455ef3f4'
ORDER BY guild_id;
SQL
```

HTTP 200과 `data.status = ready`, 마이그레이션 2행, 미동기화 길드 0행을 확인한다. 이번 시작에서 동기화했다면 로그의 `Synchronized guild boss definitions to the server catalog`와 길드별 건수를 최종 백업의 영향 SQL에 대조한다. 실제 `updated_count`는 예상표의 값 변경 건수와 순서만 변경된 건수를 합한 값이다.

## 4. FCM 재개

```bash
sudo systemctl start hanulon-boss-push.timer
systemctl is-active hanulon-boss-push.timer
systemctl list-timers hanulon-boss-push.timer --no-pager
journalctl -u hanulon-boss-push.service --since '5 minutes ago' --no-pager
```

타이머의 `active`와 다음 실행 시각을 확인한다. 다음 실행이 끝나면 로그에서 dispatcher 결과 JSON과 서비스의 정상 종료를 확인한다.

## 5. Web 배포

준비한 Web 릴리스를 기존 배포 절차로 반영한다. 배포 로그에서 새 릴리스 활성화를 확인한다. 로그인한 Web에서 침공·본섭의 헤이드와 이미르 사이에 프레이가 표시되는지, 니플하임 다음에 바나하임 보스 5종이 표시되는지, 월요일 21:30(한국 시각)에 길드 쟁탈전이 표시되는지 확인한다. 보스 목록 편집 UI 제거와 일정·투표 조회도 점검한다. 구버전 App에서는 보스 목록 쓰기가 `409 BOSS_CATALOG_MANAGED`로 거절된다는 점을 운영진에게 공지한다.

3단계 검증에 실패하면 FCM과 Web 배포를 보류한다. DB 복구가 필요하면 쓰기 프로세스를 모두 중지하고, 실패한 DB와 WAL 파일을 별도로 보관한 뒤 2단계 최종 백업과 이전 API 릴리스를 사용해 복구한다. 복구한 DB의 무결성과 이전 API의 준비 상태를 확인한 뒤 FCM을 재개한다.

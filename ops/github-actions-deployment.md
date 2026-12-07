# GitHub Actions 운영 배포

`main` 대상 PR과 `main` push에서 Node.js 22로 설치, 린트, 타입 검사, 테스트, 빌드를 실행한다. 자동 배포를 활성화하면 `main` push 또는 Actions의 **Run workflow**로 최신 `main`을 배포할 수 있다.

## GitHub 설정

저장소 **Settings → Environments**에서 `production` 환경을 만들고 배포 브랜치로 `main`을 지정한다. 운영 서버에서 실제로 사용하는 값으로 다음 항목을 설정한다.

| 위치                   | 이름                        | 값                                                                                                                         |
| ---------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| production 환경 변수   | `DEPLOY_HOST`               | 운영 SSH 서버 주소                                                                                                         |
| production 환경 변수   | `DEPLOY_PORT`               | SSH 포트. 생략하면 `22`                                                                                                    |
| production 환경 변수   | `DEPLOY_USER`               | SSH 배포 계정                                                                                                              |
| production 환경 변수   | `DEPLOY_APP_DIR`            | 기존 API 작업 디렉터리. 예시 `/var/www/html/hanulon_api`                                                                   |
| production 환경 변수   | `DEPLOY_API_UNIT`           | 실제 API systemd 유닛 이름. `.service` 포함                                                                                |
| production 환경 변수   | `DEPLOY_NODE_BIN_DIR`       | 기존 서비스의 Node.js 22 및 npm 경로. 예시 `/opt/node22/bin`                                                               |
| production 환경 시크릿 | `DEPLOY_SSH_KEY`            | 배포 계정에 등록한 전용 SSH 개인키                                                                                         |
| production 환경 시크릿 | `DEPLOY_KNOWN_HOSTS`        | 운영 콘솔이나 기존 신뢰 경로로 확인한 서버 공개키의 OpenSSH known_hosts 항목. 포트가 22가 아니면 `[호스트]:포트` 형식 사용 |
| 저장소 Actions 변수    | `PRODUCTION_DEPLOY_ENABLED` | 운영 설정을 마치면 `true`                                                                                                  |

운영 서버에는 Bash, `flock`, `sqlite3`, `curl`이 필요하다. SSH 배포 계정은 로그인 셸로 Bash를 사용하며 API 디렉터리와 기존 DB 백업에 필요한 읽기·쓰기 권한이 있어야 한다. API 서비스와 FCM 타이머는 같은 작업 디렉터리와 `.env`를 사용하고, API 서비스는 `dist/server.js`를 실행해야 한다. DB 경로와 포트를 서비스에서 별도로 덮어쓰는 경우에는 배포 스크립트에서도 동일한 값을 읽도록 맞춘다.

배포 계정에 비대화형 `sudo` 권한이 필요한 명령은 FCM 타이머 중지·시작, FCM 서비스와 API 유닛 동시 중지, API 유닛 시작이다. 유닛 이름과 명령 인자는 [배포 스크립트](deploy-api.sh)에서 확인할 수 있다.

## 배포와 복구

1. 운영 데이터 변환이 예정되어 있으면 활성화 전에 해당 배포 문서의 사전 검증을 수행한다.
2. 검증된 빌드에 운영 의존성을 설치한 뒤 API와 FCM 타이머를 중지한다. SQLite 백업과 무결성 검사를 완료하고 `dist`를 새 빌드로 전환한다.
3. API를 시작하고 로컬 `/api/v1/health/ready`의 성공 응답을 확인한다. 기존에 활성화되어 있던 FCM 타이머를 재개한다.

릴리스 경로는 배포 로그에 표시된다. 새 API 시작 이후 실패하면 스크립트가 API와 타이머를 중지한다. 운영 로그를 확인한 뒤 DB 복구가 필요하면 쓰기 프로세스를 모두 중지한 상태에서 실패한 DB와 WAL을 별도 보관한다. 릴리스의 `backup/database.sqlite`를 기존 DB 경로에 복구하고 기존 소유자와 권한을 적용한다. 현재 `dist` 링크를 옮기고 릴리스의 `previous-dist`를 API 디렉터리의 원래 `dist` 경로로 되돌린 뒤, API 준비 상태를 확인하고 이전에 사용 중이던 타이머를 재개한다.

릴리스와 백업은 `DEPLOY_APP_DIR/.deploy` 아래에 보관된다. 운영 디스크 사용량을 확인하고 현재 및 복구용 이전 빌드가 가리키는 릴리스와 필요한 백업을 남겨 관리한다.

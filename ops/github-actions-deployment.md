# GitHub Actions 운영 배포

`main` 대상 PR과 `main` push에서 Node.js 22로 린트, 타입 검사, 테스트, 빌드를 실행한다. 검증이 끝난 `main` 빌드는 Actions 아티팩트에 보관된다.

## AWS와 GitHub 설정

AWS 서울 리전의 EC2 Instance Connect Endpoint를 경유한다. AWS IAM은 GitHub OIDC의 `repo:powerkyungil@92499273/hanulon_api@1332520718:environment:production` 클레임을 가진 실행에만 임시 권한을 주며, 대상 인스턴스 한 대와 `hanulon-deploy` 계정의 SSH 연결만 허용한다. 엔드포인트 보안 그룹은 대상 보안 그룹으로 보내는 TCP 22만 허용한다.

GitHub 저장소 **Settings → Environments → production**에서 배포 브랜치를 `main`으로 지정하고, 환경 변수 `DEPLOY_TARGET`에 다음 키를 가진 JSON을 등록한다.

| 키            | 값                                             |
| ------------- | ---------------------------------------------- |
| `role`        | 배포용 AWS IAM 역할 ARN                        |
| `endpoint`    | EC2 Instance Connect Endpoint ID               |
| `endpointDns` | 해당 엔드포인트 DNS 이름                       |
| `instance`    | 운영 EC2 인스턴스 ID                           |
| `privateIp`   | 운영 EC2의 사설 IPv4 주소                      |
| `hostKey`     | 운영 서버에서 지문을 확인한 ED25519 SSH 공개키 |

**Actions → API CI/CD → Run workflow**에서 `main`과 `check`를 선택해 인증, SSH 터널과 서버 준비 상태를 확인한다. 검증이 끝나면 저장소 Actions 변수 `PRODUCTION_DEPLOY_ENABLED`를 `true`로 바꾼다. 이후 `main` push로 자동 배포하거나 Actions에서 `deploy`를 실행할 수 있다.

## 서버 설정과 복구

배포 진입점은 root 소유의 `/usr/local/bin/hanulon-ci-ssh`와 `/usr/local/sbin/hanulon-ci-deploy`이며 각각 저장소의 `ops/deploy-ssh.sh`, `ops/deploy-api.sh`에서 설치한다. 서버에서 스크립트를 업데이트할 때는 배포할 커밋의 파일과 체크섬을 확인한다. SSH의 `hanulon-deploy` 계정은 강제 명령으로 진입점만 실행하며, 해당 배포 스크립트에만 비대화형 sudo 권한을 갖는다. 패키지 설치와 빌드 파일 압축 해제는 배포 계정 권한으로 실행한다.

작업 디렉터리는 `/opt/hanulon-api/current`다. 새 빌드는 `/opt/hanulon-api/releases` 아래에 준비한다. API와 FCM 타이머를 멈추고 `/var/lib/hanulon-api/hanulon.sqlite`를 백업한 뒤, 무결성 검사를 통과하면 활성 릴리스 링크를 전환한다. API를 시작하고 내부 포트 3002에서 `/api/v1/health/ready`가 성공하면 기존에 활성화돼 있던 FCM 타이머를 재개한다.

새 API 시작 이후 실패하면 API와 타이머를 중지한다. 복구 위치는 배포 로그에 표시된다. 필요하면 실패 당시 DB와 WAL을 별도 보관하고 `/var/lib/hanulon-api/ci-backups` 안의 `database.sqlite`를 기존 소유자와 권한으로 복구한다. 같은 디렉터리의 `previous-release`를 기준으로 `current` 링크를 되돌린 뒤 API 준비 상태를 확인하고 타이머를 재개한다. 데이터 변환이 포함된 릴리스는 배포 전에 해당 마이그레이션의 운영 절차를 확인한다.

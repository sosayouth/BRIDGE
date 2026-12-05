# 어랍쇼 BRIDGE

[![BRIDGE Quality Gate](https://github.com/sosayouth/BRIDGE/actions/workflows/bridge-checks.yml/badge.svg)](https://github.com/sosayouth/BRIDGE/actions/workflows/bridge-checks.yml)

부천여성청소년재단 청소년기관 현장실습 운영 플랫폼입니다. 2027년 청소년지도사 2급 현장실습 운영에 대비하여 기관별 실습 준비, 출석, 일지·보고서 제출, 지도자 검토와 운영 현황 확인을 지원합니다.

- 운영 홈페이지: https://sosayouth.github.io/BRIDGE/
- 직원·기관 공간: https://sosayouth.github.io/BRIDGE/admin.html
- 실습생 공간: https://sosayouth.github.io/BRIDGE/trainee.html
- 운영 현황 조회: https://sosayouth.github.io/BRIDGE/admin.html?mode=observer
- 가상 업무 체험: https://sosayouth.github.io/BRIDGE/trainee.html?mode=observer

## 서비스 범위

| 구분 | 주요 기능 |
| --- | --- |
| 직원·기관 | 기관·차수·실습생 관리, 출석·제출 현황 확인, 일지·보고서 검토, 매뉴얼 편집 |
| 실습생 | 출석·퇴근 기록, 실습일지와 보고서 작성·제출, 보완 및 피드백 확인 |
| 운영 점검 | 기관·차수·기간별 현황 조회와 역할별 가상 업무 체험 |
| 공통 자료 | 현장실습 매뉴얼 23개 장, 표준 서식 목록 43종, HWPX 내려받기 11종 |

## 기술 구성

- 프런트엔드: 정적 HTML, CSS, JavaScript
- 배포: GitHub Pages
- 인증·데이터베이스·파일: Supabase
- 데이터베이스 변경: `backend/`의 SQL 마이그레이션
- 품질검증: Node.js, Playwright, axe-core, Lighthouse CI와 Headless Chrome 기반 회귀검증

브라우저에는 Supabase publishable key만 제공합니다. 관리자 권한 키, 개인 비밀번호, 백업 파일과 실제 실습생 개인정보는 저장소에 등록하지 않습니다.

## 저장소 구조

| 경로 | 용도 |
| --- | --- |
| `index.html`, `portal-entry.js` | 서비스 입구와 직원·기관 안내서 진입 |
| `admin.html`, `admin.js` | 직원·기관 운영 화면 |
| `trainee.html`, `trainee.js` | 실습생 화면 |
| `practicum-*.js` | 출석, 명단, 검토, 옵저버와 공통 실습 기능 |
| `manual-*`, `staff-guide-*` | 매뉴얼·서식 콘텐츠와 읽기 화면 |
| `backend/` | Supabase 스키마, 함수와 Edge Function 소스 |
| `assets/forms/` | 승인된 HWPX 서식 |
| `_tests/` | 정적·기능·모바일 브라우저 검증 |
| `docs/` | 구조, 운영, 콘텐츠 관리 기준 |

## 변경 및 검증

기능 변경은 한 가지 목적 단위로 분리하고, 커밋 메시지는 `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `content`, `design`, `security` 유형을 사용합니다.

```bash
npm ci
npm run test
npm run test:lighthouse
```

검증은 GitHub Actions의 **BRIDGE Quality Gate**에서도 실행됩니다. 운영 데이터가 필요한 확인에는 실제 개인정보가 아닌 연습 자료를 사용합니다. DB 권한 계약은 데이터가 없는 Supabase 검증환경에서 pgTAP으로 확인합니다.

## 운영 원칙

1. 확인되지 않은 기관·대학·협약·제도 정보는 공개하지 않습니다.
2. DB 변경은 별도 SQL 파일로 기록하고 적용 전 백업과 복구 절차를 확인합니다.
3. 권한 변경과 삭제 기능은 역할별 접근제어 및 감사기록을 함께 검토합니다.
4. 배포 후 PC와 모바일에서 입구, 로그인, 출석, 제출, 검토, 인쇄 흐름을 확인합니다.
5. 장애 시 직전 정상 커밋과 DB 백업을 기준으로 복구합니다.

## 관리 문서
- [무료 운영환경 유지관리 및 인수인계 기준](docs/PHASE-D-MAINTENANCE-HANDOVER-20261206.md)
- [운영 인수검증 오프라인 종합 확인](docs/PHASE-D-ACCEPTANCE-SUMMARY-20261206.md)
- [무료 환경 현장 사전연습 및 기관 검수표](docs/PHASE-D-FREE-TIER-FIELD-REHEARSAL-2027.md)
- [D단계 기술검증 및 잔여과제](docs/PHASE-D-TECHNICAL-ACCEPTANCE-20261206.md)
- [저장 오류 후 업무 복귀](docs/EDITOR-RECOVERY-20261205.md)
- [기관관리자 마감 업무 지원](docs/MANAGER-CLOSEOUT-WORKFLOW-20261205.md)
- [기관별 집계 출력 및 운영 기준선 후보](docs/PHASE-C-OPERATIONS-BASELINE-20261206.md)
- [5차 현장 인수검증 계획](docs/PHASE5-FIELD-ACCEPTANCE-PLAN-2027.md)
- [기관별 시범운영 준비](docs/PHASE5-INSTITUTION-READINESS-2027.md)
- [시범운영 통합 검수 실행 패키지](docs/PHASE5-PILOT-EXECUTION-PACKAGE-2027.md)
- [4차 실사용 개선 운영 기준선 후보](docs/PHASE4-RELEASE-BASELINE-20261205.md)
- [2027년 직원 교육 시나리오](docs/STAFF-TRAINING-SCENARIO-2027.md)
- [2027년 현장실습 시범운영 사용자 매뉴얼](docs/PILOT-USER-MANUAL-2027.md)

- [시스템 구조](docs/ARCHITECTURE.md)
- [운영·배포 기준](docs/OPERATIONS.md)
- [콘텐츠 등록 기준](docs/CONTENT-STANDARD.md)
- [자동검증 기준](docs/TESTING.md)
- [인증 보안 1차 적용안](docs/AUTH-HARDENING.md)
- [변경 참여 기준](CONTRIBUTING.md)
- [보안 원칙](SECURITY.md)
- [제3자 소프트웨어 및 라이선스](THIRD_PARTY_NOTICES.md)
- [변경 이력](CHANGELOG.md)

# 어랍쇼 BRIDGE · 독립 GoTrue 실제 인증 흐름 검증 (3차)

기준일: 2026-12-05. 목표는 기존 가상 Auth 응답만으로는 발견하기 어려운 실제 Supabase Auth(GoTrue)의 링크 수명주기 오류를 확인하는 것이다.

## 1. 테스트 환경 및 안전 경계

- GitHub Actions `BRIDGE Isolated GoTrue Auth Gate`는 일회성 `postgres:17.11` 및 `supabase/auth:v2.197.0` 컨테이너를 **CI runner 로컬 루프백**에 구성한다.
- 외부 Supabase 프로젝트, 운영 DB, OAuth, 실제 사용자, 실제 이메일 주소, 문자 발송, 실제 인증 앱은 사용하지 않는다. 메일 발송 기능은 사용하지 않으며 SMTP는 닫힌 로컬 포트로 설정한다.
- GitHub Actions 실행 중에만 테스트용 이메일(`@test.invalid`), 암호, 임시 JWT 서명키를 사용한다. JWT 키는 운영 프로젝트의 비밀키와 무관하며, 테스트 로그에 비밀번호·링크 해시·액세스 토큰을 출력하지 않는다.
- 테스트 종료 시 컨테이너를 폐기하고, PostgreSQL 작업 공간은 일회성 runner와 함께 폐기된다. 추가 Supabase 클라우드 프로젝트/유료 브랜치는 만들지 않는다.
- 프런트엔드에서 실제 인증요청을 보내는 호스트를 반드시 `127.0.0.1`, `localhost`, `::1` 중 하나로 제한한다. 실제 운영 `SUPABASE_URL`로 향하는 테스트는 즉시 오류로 처리한다.

## 2. 검사 대상

| 흐름 | 연결 환경 | 검사 내용 |
| --- | --- | --- |
| 초대 링크 생성 | 실제 로컬 GoTrue `/admin/generate_link` | 실습생 초대 링크의 해시 토큰 발급 |
| 가입 | 실제 로컬 GoTrue `/verify`, `/user` | 1회용 링크 검증 및 비밀번호 설정 |
| 로그인 | 실제 로컬 GoTrue `/token?grant_type=password` | 신규 비밀번호 인증, 사용자 JWT 및 기본 AAL1 확인 |
| 중복 사용 | 실제 로컬 GoTrue | 사용한 가입·재설정 토큰 재사용 차단 |
| 비밀번호 복구 | 실제 로컬 GoTrue | 복구 링크 소비 후 새 암호로 로그인, 기존 암호 거부 |
| 소속 확인 | 로컬 모의 `practicum_home` | 실제 GoTrue가 확인한 사용자라도 차수 연결이 없으면 403, 비밀번호 변경 불가 |
| 직원 발급 권한 | 로컬 모의 관리 RPC | 권한이 제거된 담당자는 링크 발급/재설정 불가 |

**중요:** `backend/practicum-invite/index.js`의 실제 서버 로직을 시험하지만, `practicum_issue_invite`, `practicum_account_link_target`, `practicum_home` 등 PostgREST 업무권한 RPC는 합성 모형이다. **이 테스트 통과는 실계정 E2E-01~08의 완료가 아니다.** 130시간 이수정보, 실습일지, 타 기관 RLS 및 실제 SMTP 발송은 검증하지 않는다.

## 3. 운영 적용 전 남은 검증

1. 운영과 물리적으로 분리된 Supabase Auth+PostgREST 환경에서 실습생·지도자·기관관리자·참관자 역할별 RLS 실증
2. 전용 시험 메일함을 이용한 실제 링크 전달과 만료·재발급 확인
3. 최고관리자 2개 이상의 복구 가능한 MFA 인증수단 등록, 인증 앱 분실 복구 실증 및 담당자 입회 확인
4. 중요 서버 RPC에 실제 AAL2 적용 전, 기배포 SQL과 검토용 SQL의 일치·백업·롤백·승인 확인
5. `qa/auth-acceptance-template.json`의 각 시험을 기관 내부 증빙으로 채우고 `--strict` 게이트 통과

운영 데이터베이스의 현재 영구 삭제 기능에는 AAL2가 강제되지 않는다. 격리 GoTrue 테스트가 성공하더라도 운영 MFA를 자동 활성화하거나 고위험 RPC의 서버 정책을 변경하지 않는다.

# 어랍쇼 BRIDGE · 실제 GoTrue·PostgREST 기관별 RLS 통합검증

기준일: 2026-12-05. 목적은 앞서 완성한 실제 GoTrue 링크·복구 검사에 **검증된 JWT를 직접 받는 PostgREST 및 PostgreSQL RLS**를 추가하여, 기관·역할별 인가와 계정 연동을 격리 테스트한다.

## 1. 격리 실행 구성

- 일회성 GitHub Actions runner 안에 `postgres:17.11`, `supabase/auth:v2.197.0`, `postgrest/postgrest:v12.2.12`를 실행한다.
- 로컬 포트: PostgreSQL 55432, GoTrue 9999, PostgREST 3000. 외부 Supabase URL·운영 JWT 서명키·운영 사용자 계정·실습기록을 사용하지 않는다.
- `supabase/tests/isolated/gotrue-postgrest-rls-fixture.sql`은 `current_database() = 'bridge_auth_fixture'` 가드가 있는 **테스트 전용 SQL**이며 운영 마이그레이션 대상이 아니다.
- GoTrue가 발급한 실제 JWT를 PostgREST가 검증한다. PostgREST는 JWT의 `role`에 따라 `anon`·`authenticated` 권한과 RLS 정책을 적용한다. 검증되지 않은 JWT의 사용자 ID만 임의로 주입하는 가상 RLS 시험과 다르다.
- 고유한 `@test.invalid` 가상 이메일과 임시 비밀번호만 사용하고 로그에 원문 토큰/비밀번호/메일주소를 표시하지 않는다. 실제 메일·SMS는 발송하지 않는다.
- 테스트 종료 시 컨테이너를 강제로 폐기하고, runner의 일회성 PostgreSQL 작업영역도 폐기한다.

## 2. 구현 파일

| 파일 | 기능 |
| --- | --- |
| `supabase/tests/isolated/gotrue-postgrest-rls-fixture.sql` | 기관 A·B, 차수·실습생 가상 자료, 직원 역할, RLS 및 최소 업무 RPC 모형 |
| `_tests/isolated-postgrest-rls.spec.cjs` | 실제 GoTrue 로그인→PostgREST 요청→실제 RLS 거부/허용·복구·권한철회 검증 |
| `.github/workflows/bridge-gotrue-isolated.yml` | 일회성 PostgREST 시작·종료, SQL 주입, 자동시험 단계 연결 |
| `_tests/auth-readiness.spec.cjs` | localhost, JWT 동일 서명키, RLS·함수 권한 및 fixture 전용 스키마를 지속 점검 |

## 3. 시험 판정 범위

| 검증 주제 | 합격 기준 |
| --- | --- |
| 인증 신뢰 경계 | 잘못 서명된 토큰·비인증 요청은 데이터 조회 거부 |
| 실습지도자 | 자신의 소속 기관만 조회·수정 가능, 타 기관 변경 거부 |
| 기관관리자 | 소속 기관만 관리·초대 가능, 타 기관 초대·수정 불가 |
| 참관자 | 소속 기관 데이터 조회 가능, 수정 불가, 권한 비활성 시 기존 토큰으로도 조회 불가 |
| 재단관리자 | 기관 A·B의 허용 범위 조회 및 관리 가능 |
| 실습생 | 직접 직원용 테이블 조회 불가, 개별 실습기록 전용 RPC에서 본인 연결 내역만 허용 |
| 가입·복구 | 실제 GoTrue 원회용 링크 발급·소비, PostgREST 실습 차수 연결 확인, 비밀번호 복구 |
| 접근 철회 | 실습생 소속 연결을 철회하면 기존 인증 토큰으로 `practicum_home` 조회 불가 |

## 4. 기존 운영 구조와의 차이 및 위험

실제 PostgreSQL RLS·실제 GoTrue·실제 PostgREST를 실행하지만 **테이블 및 업무 RPC 전문을 운영 서버에서 복제한 것이 아니다.** 운영 DB의 실제 `private.can_read`, `private.can_write`, `private.practicum_manager`의 권한 논리를 바탕으로, 일부 필드와 간략화한 `practicum_issue_invite`, `practicum_account_link_target`, `practicum_home`를 시험 환경에만 구현한다. 실제 운영 스키마와 달라질 수 있으므로 이 시험 성공을 운영 RLS·기관 권한의 완전한 보증으로 표시하지 않는다.

**실제 E2E-01~08은 계속 ‘미실시’**로 관리한다. 이것은 역할·RLS 통합계약을 다루는 자동화 보조검사이며, 실제 기관 계정/메일함/2중 MFA 복구/운영자 승인/민감 기능 직접호출 시험을 대신하지 못한다.

## 5. 다음 검증 단계

1. 검증용 별도 Supabase Auth+DB 프로젝트를 비용·보안 승인 후 구성하고 6개 이상 실계정 역할 및 최소 데이터로 기존 SQL/RLS를 검증
2. 실제 이메일 발송 및 초대·재설정 링크의 유효기간·원회용 처리·부정 시도·계정 열거 방지 실증
3. 최고관리자 예비 MFA 인증수단 두 개와 분실 복구를 입회 검증
4. 고위험 영구 삭제 RPC의 현재 업무권한·AAL2·실세션 검증을 승인된 격리 환경에서 시행한 후 운영 적용 여부 결정
5. 130시간 이수, 출결, 평가, 일지, 서식 처리의 주요 업무 회귀시험을 별도 기능 게이트로 확대

운영 Supabase, 실제 실습생 기록, 직원 비밀번호, 실제 MFA 인증기기, 유료 테스트 프로젝트는 이번 변경으로 전혀 수정/생성하지 않는다.

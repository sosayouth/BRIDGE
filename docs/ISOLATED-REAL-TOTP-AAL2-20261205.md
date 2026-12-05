# 어랍쇼 BRIDGE · 실제 GoTrue TOTP AAL2와 고위험 권한 경계 격리검증

작성일: 2026-12-05. **운영·실계정 불사용, 일회성 QA 컨테이너 전용.**

## 목적 및 배경

실제 인증서버(GoTrue)가 발급한 AAL1·AAL2 JWT를 PostgREST에 직접 전달하여, 업무 저장소에 있는 `private.practicum_high_risk_aal2_allowed()` **원본 후보 함수**의 인증수준·실세션·최고관리자 역할 검증이 성립하는지 평가한다.

이전 `supabase/tests/isolated/high-risk-aal2-test.sql`은 서명검증이 완료됐다고 가정하는 합성 JWT 클레임에 대한 단위시험이었다. 이번에는 **실제 GoTrue TOTP 등록→챌린지→인증→서명된 AAL2 토큰**을 생성하므로 추가적으로 실제 인증엔진·PostgREST·DB 함수의 상호연결을 확인할 수 있다.

단, 사용자 휴대전화 MFA 앱, 운영 계정, 운영 프로젝트, 데이터 저장, 영구 삭제 RPC는 사용하지 않는다.

## 격리구성

- GitHub Actions의 일회성 `bridge_auth_fixture` PostgreSQL 17, `supabase/auth:v2.197.0` GoTrue, `postgrest/postgrest:v12.2.12` 컨테이너를 사용한다.
- 테스트 전용 `GOTRUE_MFA_TOTP_ENROLL_ENABLED=true`, `GOTRUE_MFA_TOTP_VERIFY_ENABLED=true`를 사용한다.
- `supabase/tests/isolated/gotrue-totp-aal2-fixture.sql`은 DB 이름과 Auth 세션 스키마를 확인한 뒤 원본 `high-risk-aal2-candidate.sql`을 **변경 없이** 설치한다.
- PostgREST만 JWT 서명과 만료를 검증하며, 그 뒤에만 `auth.jwt()`·`auth.uid()`를 통해 청구항을 사용한다. JWT의 `user_metadata`는 권한으로 사용하지 않는다.
- `public.bridge_fixture_high_risk_gate()`는 현재 AAL2 가드를 호출해 true/false만 반환하는 **읽기 전용 진단 함수**다. 실제 코호트 삭제·실습생 제거·MFA 설정 변경을 하지 않는다.
- `bridge_fixture_expire_mfa_session()`은 일회성 GoTrue 인증 세션을 만료시키는 **서비스 역할만 실행 가능한 합성 시험용 함수**이며 운영 배포 파일에 포함하지 않는다.
- TOTP 시드는 시험 계정에만 발급되고 메모리 안에서 30초 일회용 코드를 생성한다. 이메일은 `@test.invalid`이며 원본 비밀번호·JWT·TOTP 비밀·QR 정보를 출력하거나 외부로 전송하지 않는다.

## 시험 판정

| 항목 | 성공 기준 |
| --- | --- |
| 실제 GoTrue 로그인 | 사용자 비밀번호 인증으로 AAL1 JWT 발급 |
| MFA 등록 | GoTrue가 TOTP 시드 제공, 잘못된 코드 거부 |
| MFA Step-up | 올바른 TOTP로 AAL2 JWT 발급 |
| AAL1 부정 | AAL1 JWT는 현재 DB 세션이 AAL2라도 고위험 승인 가드 통과 불가 |
| AAL2 양성 | 유효하고 일치하는 실제 GoTrue AAL2 세션을 가진 활성 최고관리자만 허용 |
| 역할 변경 | JWT 발급 후에도 최고관리자→참관자 변경 즉시 거부 |
| 직원 상태 변경 | 최고관리자 비활성화 후 동일 AAL2 JWT 차단 |
| 세션 만료 | JWT 자체 만료 전이라도 해당 Auth DB 세션이 만료되면 차단 |
| 위조 JWT | PostgREST 서명검증 실패 및 익명 사용자의 가드 접근 차단 |
| 기존 기능 | 초대·복구·실습일지·마감 이력 권한/130시간 일지 관련 기존 회귀시험 불변 |

## 완료 기준과 한계

이는 **실제 TOTP 신호를 사용하는 격리 자동시험**이지 E2E-06(두 기기·분실 복구 실증) 또는 E2E-08(운영과 동일한 고위험 RPC의 승인된 실계정 직접호출)의 완료를 의미하지 않는다. 실제 장치 2개 이상 설정, 서비스 연동·계정 분실/복구, 별도 독립 QA Supabase 프로젝트 구축, 운영 데이터 백업 복원, 부천여성청소년재단 운영 변경 승인은 모두 남아 있다.

특히 운영 서버의 `private.practicum_purge_cohort`에는 AAL2 강제 조치가 **아직 적용되지 않았다.** 본 시험은 후보 `practicum_high_risk_aal2_allowed()`만 확인하며, 고위험 운영 RPC 변경을 직접 승인하거나 수행하지 않는다.

무료 Supabase 프로젝트 한도 초과로 독립 호스팅 QA 환경은 아직 만들 수 없으므로, 본 시험은 유료 서비스나 운영 계정 없이 수행할 수 있는 검증 수준을 강화한다.

## 다음 검토

1. 동료 검토 및 보안 담당자 승인 후 MFA 복구 수단을 포함한 실계정 시범 인수검증 계획 확정.
2. 실세션 AAL2/역할 검증의 운영 함수 적용 전 SQL 정의·기존 권한·복구계획·데이터 무손실 확인.
3. 모든 `qa/auth-acceptance-template.json` E2E-01~08을 승인된 환경에서 실제 테스트하고 `--strict` 검증 통과하기 전 운영 AAL2 강제 변경 금지.

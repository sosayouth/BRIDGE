# 2차 인증·보안 안정화: 적용 전 검증 패키지

상태: 검증용 초안. 운영에 자동 배포하지 않는다.

## MFA 시범 기능

- `pilot/admin-mfa.mjs`: 최고관리자 활성 계정 확인, TOTP 등록 시작, 인증 코드 검증, 인증수준 확인, 검증된 기기 목록, 미완료 등록 취소 및 화면 폐기.
- `_tests/admin-mfa-pilot.cjs`: 합성 SDK 기반 단위검사 10개. 실제 인증 계정이나 키를 사용하지 않는다.
- `pilot/admin-mfa-panel.mjs`: 별도 시범 UI의 TOTP 등록·코드 입력·취소·AAL2 상태 표시. DOM textContent만 사용하여 인증 비밀값 HTML 삽입을 방지하고, 화면 종료 시 설정키 표시를 지운다.
- `pilot/admin-mfa-preview.html`: 합성 계정·메모리 인증수단만 사용하는 오프라인 가상 체험 페이지. 실제 운영 서버를 호출하지 않는다. 정상 검증 코드는 테스트용 `123456`이며 실무 비밀번호가 아니다.
- `_tests/mfa-preview.spec.cjs`: PC·모바일에서 등록·실패·취소·화면 종료·비밀값 미저장·접근성·가로 넘침을 검증한다.
- 운영 HTML에서 해당 모듈을 불러오지 않는다. 실제 로그인 흐름 및 서버 인가와 아직 연결하지 않았다.
- 등록 비밀값은 최초 표시용 메모리에만 전달하며 저장소·로그에 남기지 않는다. 실제 UI에서는 화면 폐기 때 비밀값 표시도 지운다.
- 검증된 기기 제거는 아직 구현하지 않았다. 예비 인증수단 확보와 본인확인·복구 절차 검증 후 별도로 적용한다.
- 공식 API: https://supabase.com/docs/reference/javascript/auth-mfa-enroll, https://supabase.com/docs/reference/javascript/auth-mfa, https://supabase.com/docs/guides/auth/auth-mfa/totp
- 인증 성공 시 다른 세션이 종료될 수 있으므로 실제 시범 적용 전 업무 영향을 확인한다.

## P0 최소권한 개선 후보

2026-12-05 운영 DB 메타데이터에서 instructor_profiles 및 instructor_career_entries 두 테이블에 anon/authenticated 역할별 8개 권한이 postgres에 의해 직접 부여되어 있음을 확인했다. anon 허용 RLS 정책은 없지만 TRUNCATE 등은 행 단위 RLS 보호 대상이 아니다. 이는 외부 API를 통한 실제 악용 가능성이 입증되었다는 뜻은 아니다.

목표: anon의 모든 테이블 권한 제거, authenticated의 SELECT/INSERT/UPDATE/DELETE만 유지하고 TRUNCATE/REFERENCES/TRIGGER/MAINTAIN 제거. 기존 RLS·직원 역할·데이터는 유지한다.

아래는 격리 DB에서만 먼저 검증하는 변경 후보이며 운영 SQL 실행 기록이 아니다.

```sql
begin;
revoke all privileges on table public.instructor_profiles, public.instructor_career_entries from anon;
revoke truncate, references, trigger, maintain on table public.instructor_profiles, public.instructor_career_entries from authenticated;
-- 적용 전후 ACL, RLS 및 정상 직원 업무를 비교한다.
-- 시험 실행은 rollback으로 종료한다.
rollback;
```

운영 전 검증: 공개 매뉴얼 열람, 로그인, 강의 담당자 조회·등록·수정·경력 변경, 타 기관 접근 차단, 비로그인 접근 거부, 기존 관리자 업무 회귀검사. 역할별 DB 권한 및 데이터 무변경 확인. 기존 부여 권한과 부여자 기록을 승인된 변경 기록에 보존한다. 복원은 검증된 변경 전 ACL과 부여자에 따라 수행한다. 전체 테이블로 무차별 권한 변경을 확대하지 않는다.

## 개인정보 생애주기 및 운영관리

| 대상 | 운영 기준 초안 | 확정 또는 검증 필요 사항 |
| --- | --- | --- |
| 계정·소속·실습생 명단 | 실습 운영 목적과 최소 항목 사용, 접근권한 제한 | 수집 근거·보유기간·철회 시 처리 |
| 실습일지·보고서·첨부 | 실습생 및 권한 있는 지도자만 이용 | 수료 후 보관 목적 및 보유기간 |
| 감사기록 | 권한 변경·삭제·내보내기 행위의 증적 보존 | 기관 기록물 기준·감사 요구에 따른 보유기간 |
| 인증·복구 정보 | 비밀번호, TOTP 비밀값, 토큰을 별도 업무 기록에 남기지 않음 | 분실·퇴직 시 계정 및 세션 정리 |
| 백업 | 접근 제한, 복구 시험 및 기록 | 백업 주기·보존기간·복구 목표 승인 |
| 파기 | 대상·근거·승인자·실행자·검증 결과 기록 | 보존 의무·분쟁·감사 보류 대상 제외 |

보존기간과 자동파기는 임의 확정하지 않는다. 기관 개인정보 처리방침, 관련 법령, 기록물 관리기준 및 위탁·실습 협약을 확인한 뒤 결정한다. 삭제·백업 정책과 실제 복구 시험 없이 파기 완료 판정을 하지 않는다.

## 운영 반영 필수 조건

1. 합성 테스트 및 실제 격리 계정에서 TOTP 등록·추가 인증·복구 검증.
2. 중요 RPC 및 직접 DB 변경 경로에서 서버의 권한+aal2 확인. 단순 화면 차단은 인가 대체가 아니다.
3. 최소권한 변경의 영향분석과 복원 테스트.
4. 운영 초대 함수 배포 차단 해결 및 실제 신규 초대·재설정 검증.
5. 사용자 유형별 실제 계정 교차검증과 운영 접속 확인.

운영 DB, Auth 설정, Edge Function, 실제 계정은 이 초안에서 변경하지 않는다.

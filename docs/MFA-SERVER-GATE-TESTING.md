# 고위험 관리 기능 MFA·활성 세션 이중 검증 (격리 환경)

기준일: 2026-12-05. **이 기능은 GitHub CI용 격리 PostgreSQL 후보이며, 운영 Supabase DB에 설치하거나 실제 관리 RPC에 연계하지 않았다.**

## 1. 서버 인가 기준

고위험 관리 작업의 승인 조건은 다음 모두를 충족해야 한다.

1. Supabase API가 검증한 JWT에 `aal='aal2'`가 포함되어야 한다.
2. JWT의 `sub`에 해당하는 사용자가 현재 `public.staff_profiles`에서 **활성 최고관리자**여야 한다.
3. JWT의 `session_id`가 형식이 올바른 UUID이며 실제 `auth.sessions.id`와 일치해야 한다.
4. 해당 세션의 `user_id`가 JWT 사용자와 같아야 한다. 다른 사용자의 세션은 재사용할 수 없다.
5. 실제 `auth.sessions.aal`도 `aal2`여야 한다. 기존 AAL2 토큰을 보유해도 서버가 세션 등급을 낮추면 접근을 거부한다.
6. `auth.sessions.not_after`가 설정된 경우 만료 시각 이후에는 거부한다. 세션이 없거나 폐기되었다면 JWT가 아직 유효하더라도 거부한다.
7. 스키마/함수의 직접 사용은 `anon`, `authenticated` 역할에 허용하지 않는다. 별도 중요 RPC 진입점에서 서버 인가검사를 호출하는 구조를 전제로 한다.

Supabase 공식 가이드는 JWT의 `session_id`를 `auth.sessions` 행과 대조하는 방식을 민감 작업의 강한 세션 무효화에 권고한다. 여기서는 **실제 세션 존재와 AAL 상태를 더 확인**하는 후보를 검증한다. 서명·만료 검증과 Auth 서버의 보안은 해당 서비스를 통해 수행해야 하며, 클라이언트가 자체 제작한 JWT를 신뢰해서는 안 된다.

## 2. 구현과 자동검증

| 파일 | 역할 |
|---|---|
| `supabase/tests/isolated/high-risk-aal2-candidate.sql` | 세션/권한/AAL 결합검사 후보, `SECURITY DEFINER` 및 `search_path=''` 고정 |
| `supabase/tests/isolated/high-risk-aal2-test.sql` | PostgreSQL 17용 합성 사용자·세션·JWT 테스트 (27개 명시 검증) |
| `supabase/tests/isolated/purge-compatibility-test.sql` | 기존 업무권한·차수명·삭제영향 범위를 MFA와 함께 검사하는 합성 통합검증 14개 |\n| `.github/workflows/bridge-db-isolated.yml` | 독립 DB Gate 자동 실행. 격리 DB명 외에는 시험 자체를 거부 |

포함된 27개 검증은 스키마/함수 공개권한 5개, 정상 AAL2 승인, JWT AAL1/누락, 세션 식별 누락·오형식·미등록·타 사용자 세션, 데이터베이스 AAL1, 만료 세션, 비활성 최고관리자, 일반 열람자, 미등록 계정, 사용자 정보 누락, **폐기 세션**, **실시간 직원 상태·역할 변경**, 격리 DB 데이터 변경 범위 확인으로 구성한다. 또한 **합성 영구삭제 RPC**를 별도로 생성해 AAL1·일반 직원의 삭제 시도는 데이터에 영향이 없고, 유효한 AAL2 최고관리자의 삭제만 실제 합성 행에 반영되는지 검증한다.

격리 DB 전체 MFA 검증은 **27개 AAL2·세션 계약검증 + 14개 삭제 업무조건 통합검증 = 41개**다. 추가 검증에서 MFA AAL2가 성립해도 기존 업무권한, 정확한 차수명 및 삭제 영향범위 확인이 충족되지 않으면 합성 기록을 삭제하지 않는다. 실제 운영 함수 자체를 복제한 것은 아니며, 업무적으로 중요한 조건과 검사 순서를 모사한 테스트다.

`_tests/bridge-smoke.cjs`에서도 실제 운영 `admin.js`가 삭제 예상범위 조회·사용자 재확인·서버 영향범위 매개변수를 유지하는지 확인한다.

테스트에서 Auth JWT는 **서명되지 않은 합성 입력**으로 SQL 상태를 모사하고, 함수 결과만 검사한다. 진짜 Supabase Auth 인프라·기기·이메일 전송을 확인하지 않는다. 운영 테이블·실습생 데이터 또는 Auth 세션을 읽거나 변경하지 않는다.

## 3. 운영 이행 전 확인사항

- 실제 Supabase branch를 만들려면 **추가 사용량·요금 발생 가능성**이 있어 비용 승인 및 프로젝트 분리 결정을 먼저 확인한다. 운영 `main`에 검증용 관리자 계정이나 MFA 시드를 생성하지 않는다.
- 테스트용 별도 프로젝트에서 Auth TOTP 등록/인증, `auth.sessions.aal` 갱신 시점, 기기 해제·로그아웃·세션 폐기·JWT 만료·복구를 실제로 확인한다.
- 중요 관리 RPC의 함수 소유자와 `SECURITY DEFINER` 여부, `EXECUTE` 권한 및 내부 권한 체크를 정밀 조사한다. 정책만 작성하고 중요 RPC에서 호출하지 않으면 보호되지 않는다.
- 삭제·정리·권한회수·개인정보 파기 등 고위험 경로에만 적용한다. 실습생 일반 로그인·일지 작성·직원의 일상 업무에 일괄 강제하지 않는다.
- 기존 중요 RPC 권한과 합성 AAL2 정책을 **교집합 조건**으로 적용하고, 정상 최고관리자 업무와 기관·차수 권한을 별도 인수검증한다.
- 적용 전 책임자 승인, 최소 2개 독립 인증기기, 계정 분실·긴급 복구 절차, 검증용 계정 폐기계획 확보 후 단계별 배포한다.
- 운영 기능 강제 적용은 검증환경에서 실제 인증 동작을 확인한 다음 별도 PR·배포 이력으로 관리한다.

## 4. 근거·한계

- Supabase User sessions: https://supabase.com/docs/guides/auth/sessions
- Supabase Multi-factor authentication: https://supabase.com/docs/guides/auth/auth-mfa
- Supabase User management (세션 무효화 주의): https://supabase.com/docs/guides/auth/managing-user-data

**격리 SQL 통과는 운영 서버의 실제 JWT 서명검증·중요 RPC 통합·관리자 계정 복구까지 검증했다는 뜻이 아니다.**

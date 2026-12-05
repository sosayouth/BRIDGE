# BRIDGE 고위험 관리 RPC · AAL2 적용 영향분석 및 배포 게이트

작성 기준: 2026-12-05. 운영 Supabase `yopweozdrvhfiiqohkwe`의 함수 **정의/권한 메타데이터만 조회**하였으며 실제 실습생 기록·사용자 계정은 조회·변경하지 않았다.

## 1. 실제 RPC 및 위험도 분류

| 공개 RPC / 내부 함수 | 현행 서버 인가 근거 | 변경 위험 | MFA 적용 판단 |
|---|---|---|---|
| `public.practicum_purge_cohort` → `private.practicum_purge_cohort` | `private.practicum_can_purge_cohort()` 최고관리자 확인 후 연결 실습기록 영구 삭제 | **매우 높음** | **첫 적용 후보**: 기존 관리자 권한 검사와 세션 AAL2 검사 **모두** 통과해야 영구 삭제 실행 |
| `public.practicum_delete_cohort` → `private.practicum_delete_cohort` | 해당 기관 `practicum_manager` + 실습 명단/기록 미존재 확인 | 높음 | 일상 차수 정리 기능의 영향 분석 후 판단; 처음부터 모든 관리자에게 MFA 강제하지 않음 |
| `public.practicum_revoke` → `private.practicum_revoke` | 실습생 소속기관 `practicum_manager` | 중간~높음 | 기관 운영의 긴급 접근 중지 기능이므로 추가 인증 요구 시 대응 지연 위험 고려 |
| `public.practicum_cohort_cleanup_batch` → `private.practicum_cohort_cleanup_batch` | 실제 내부 함수의 `practicum_can_purge_cohort()` 최고관리자 검사 확인; 첨부파일 정리 큐를 조회·정리 | 높음 | **사용자 MFA 일괄 적용 금지**. 자동화 여부와 실제 호출 주체·파일 삭제 권한을 별도 확인 |
| `public.practicum_cohort_purge_preview` → `private.practicum_cohort_purge_preview` | 삭제 예정 범위 확인 | 중간 | 영구 삭제 직전 별도 확인 절차; 민감한 미리보기 내용 및 접근권한 별도 점검 |

※ 실제 운영 함수의 명시적인 AAL2 연계는 아직 확인되지 않았다. 2026-12-05 운영 카탈로그 재조회 결과 `private` 스키마의 USAGE는 `anon`에 없고 `authenticated`에는 있다. USAGE는 함수 EXECUTE, PostgREST 노출 스키마 및 내부 인가와 동일하지 않으므로 공개 래퍼와 내부 SECURITY DEFINER 함수의 호출 경계를 각각 검증해야 한다. 이 정정은 권한 변경이 아니다.

## 2. 1차 적용안: 실습기록 영구 삭제 경로

**서버 검사 위치**: `private.practicum_purge_cohort(...)`의 시작 부분, 어떠한 삭제·정리 큐 적재·잠금 이전. 현재 사용 중인 `private.practicum_can_purge_cohort()` 조건을 대체하지 않고 결합한다.

대상 조건은 아래 두 함수의 **AND** 관계다.

- 기존 업무 권한: `private.practicum_can_purge_cohort()`
- 추가 인증: `private.practicum_high_risk_aal2_allowed()` (격리된 테스트 후보이며 운영 미설치)

검증되지 않은 사용자·AAL1, 기존 세션이 폐기되거나 만료된 사용자, `auth.sessions.aal`이 AAL1인 사용자, 일반 직원·권한 철회 직원은 작업이 시작되기 전에 차단한다. 고위험 RPC의 일반 업무 조건(차수명 확인, 영향 범위 일치, 기존 FK/접근제어 등)은 그대로 유지한다.

권고되는 **적용 순서**는 실제 Auth 프로젝트 검증 → 백업 TOTP 2개 및 복구 승인 → 합성 영구삭제의 AAL1/AAL2·세션회수 검증 → 운영 적용 승인 → 중요 RPC에 한정한 작은 변경 → 실제 업무 회귀검증이다.

## 3. 격리 DB 자동검증 범위

- 파일: `supabase/tests/isolated/high-risk-aal2-candidate.sql`, `high-risk-aal2-test.sql`
- PostgreSQL 17 `bridge_fixture`에서 **27개 계약검사**.
- 합성 `auth.sessions`의 세션 ID/소유자/현재 AAL/만료/삭제, 직원 역할/상태의 실시간 변경을 검증한다.
- 합성 `fixture.high_risk_records`를 사용하는 고위험 변경 RPC를 별도로 만들어, **AAL1·열람자 호출 시 실제 행이 삭제되지 않고 AAL2 활성 최고관리자만 삭제할 수 있음**을 검사한다.
- 해당 합성 삭제는 테스트 트랜잭션을 `ROLLBACK`하고 테스트 DB 자체를 폐기한다. 운영 DB에는 쿼리·변경을 수행하지 않는다.

## 4. 실제 삭제 흐름과 신규 통합검증

현행 `admin.js`의 최고관리자 차수 삭제 흐름은 다음과 같다. **삭제 영향 조회 → 차수명·예상 영향범위 확인 → 사용자 확인창 → `practicum_purge_cohort` 호출 → 서버 권한·차수명·동시성 비교 → 영구 삭제 및 정리 큐 적재**. PR #24에서는 이 경로와 `private.practicum_purge_cohort`의 기존 조건을 유지해야 한다는 회귀검사를 추가한다.

- 격리된 `purge-compatibility-test.sql` 14건으로 기존 관리자 업무권한과 MFA의 교집합, 차수명 불일치, 오래된 영향범위, 세션 폐기, 승인된 합성 삭제에 따른 변경·감사기록을 검증한다.
- 앞서 작성한 AAL2·실세션 계약검사 27건과 합쳐 **총 41개 격리 MFA 보안검증**을 수행한다. 이는 실제 운영 기록을 삭제하거나 실제 운영 함수 전문을 그대로 재현한 것이 아니다.
- 장차 AAL2를 운영 함수에 연결할 때에는 최고관리자 권한 확인 및 MFA를 **첫 번째 데이터 잠금·삭제·파일 정리 큐 변경보다 앞**에 배치해야 한다.
- 기존 영구삭제 권한 검사를 제거하지 않으며, MFA 통과만으로 실습 운영기관·차수·기록의 삭제를 허용하지 않는다.
- 실습생의 실습일지, 기관관리자 일반 차수 삭제, 긴급 접근 중지와 자동 정리에는 이번 단계에서 새로운 MFA 제약을 적용하지 않는다.

## 5. 실제 Supabase 브랜치 관련 제약

별도 Supabase 개발 브랜치는 독립 인스턴스 사용료가 발생할 수 있으므로 **비용 승인**이 필요하다. 개발 브랜치 생성 시 운영 데이터는 복제하지 않는 구성을 우선 고려한다. 비용 동의 없이 생성하지 않는다.

현재 확인된 것은 운영 Supabase `main`뿐이다. 독립 Docker PostgreSQL은 데이터 접근·RLS·SQL 인가를 테스트할 수 있지만 **실제 GoTrue MFA 등록, JWT 서명과 갱신, 이메일 발송을 재현하지 못한다.** 따라서 실제 관리자 MFA 강제 적용의 완료 판정은 계속 유보한다.

## 6. 결재·감사 관점 확인항목

1. 영향범위: 삭제 기능별 운영 담당자/복구 가능 여부/기록 보존기준을 구분했는가?
2. 통제: 최고관리자 MFA 등록과 예비 인증기기 복구가 가능한가?
3. 권한: AAL1 차단·AAL2 허용이 **서버 RPC 내부에서** 수행되는가?
4. 무결성: 만료·폐기 세션 및 직원 권한 철회 즉시 거부가 구현되는가?
5. 감사: 삭제 전 확인·승인, 삭제 후 감사로그, 파일 정리 큐, 실패·롤백 이력을 보존하는가?
6. 회귀: 실습생·기관직원·재단·참관자 일상 활동에 부당한 제한이 없는가?

**현재 단계에서는 운영 SQL/권한을 수정하지 않고 검증 후보와 배포 체크리스트만 구현한다.**

## 7. 운영 SQL 재대조 결과 (2026-12-05)

저장소 원본 기준 9개 함수 본문을 앞뒤 공백 제외 비교한 결과 8개 일치, `private.practicum_purge_cohort` 1개 불일치. 운영 함수에는 `40001`, 저장소에는 `PT422`가 사용된다. 추가 행 단위 대조(각 행 앞뒤 공백·빈 행 제외)에서 49행 중 48행이 일치했고, 유일한 차이는 운영 `using errcode = '40001';` 및 저장소 `using errcode='PT422';`였다. 앞선 코드 치환만의 불일치는 등호 주변 공백 때문이었다. 이 범위에서는 추가 업무 로직 차이가 발견되지 않았다. 기존 업무권한 검사 존재 및 AAL2 검사 미연계는 확인했다. PG-01 승인 보류, 실제 원문 차이 정밀검토 및 별도 변경 승인 전 운영 함수 변경 금지. E2E 0/8 유지.

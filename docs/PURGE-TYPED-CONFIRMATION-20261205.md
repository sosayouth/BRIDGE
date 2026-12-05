# BRIDGE 영구 삭제 전 실수방지 및 최고관리자 MFA 적용 사전검증

기준일: 2026-12-05 / 대상: `admin.js`, 실습 차수의 최고관리자 영구 삭제.

## 1. 실제 운영 권한 구조 확인

운영 Supabase에서 PostgreSQL 함수 메타데이터만 읽기 전용으로 점검했다.

- `public.practicum_purge_cohort(uuid,text,jsonb)`: 일반 `authenticated` 역할의 RPC 진입점이며 `SECURITY INVOKER` 방식. 비인증(`anon`) 실행 권한 없음.
- `private.practicum_purge_cohort(uuid,text,jsonb)`: `SECURITY DEFINER`, `search_path=''`로 설정, 서버 내부에서 기존 최고관리자 업무권한 `practicum_can_purge_cohort()` 검증.
- `public.practicum_cohort_purge_preview(uuid,text)`: 삭제 예상 범위 조회용 RPC. `anon` 실행 권한 없음.
- `private.practicum_can_purge_cohort()`: 사용자 로그인 상태와 현재 활성 최고관리자 역할 확인; `anon`/일반 `authenticated`의 직접 실행권한 없음.
- `practicum_cohort_cleanup_batch`는 별도의 최고관리자 기반 파일 정리 과정이다. 영구 삭제 RPC와 일괄 MFA 강제하지 않으며 현재 실행 주체는 별도 점검해야 한다.

**위 EXECUTE 메타데이터는 실제 호출 성공을 뜻하지 않는다.** `private` 스키마 USAGE, 원래의 역할 검사, JWT 및 각 RPC 내부의 인가 조건이 모두 영향을 미친다. 이번 작업에서는 운영 함수 본문·권한·RLS·실습기록을 변경하지 않았다.

## 2. 최고관리자 영구 삭제 화면 안전장치

현행 `admin.js`는 영구 삭제 전에 다음 순서로 서버·사용자 확인을 수행한다.

1. 선택한 기관·연도·차수의 삭제 버튼 비활성화(중복 클릭 방지)
2. `practicum_cohort_purge_preview`에서 삭제 영향범위 확인
3. 명단·출석·일지·보고서·첨부파일 등 삭제 예상범위 안내
4. 사용자 확인창을 통한 삭제 의사 확인
5. **추가 보호: 최고관리자 영구 삭제에 한해 해당 차수명을 직접 입력**
6. 차수명 입력이 정확히 일치할 때만 `practicum_purge_cohort` 요청
7. 서버의 차수명·영향범위 스냅샷 재검증 후 삭제·파일정리 큐 처리
8. 성공 시 목록 다시 읽기, 실패·취소 시 버튼 복원

정확한 차수명 입력이 취소·불일치하면 **영구 삭제 RPC 자체를 호출하지 않는다**. 비최고관리자 기관 담당자가 처리하는 기존 기록 없는 차수의 일반 삭제는 입력 단계를 추가하지 않아 기존 절차를 유지한다.

클라이언트 입력 검증은 **실수 방지용 확인 절차**이지 MFA 또는 서버 권한 통제가 아니다. 직접 API 호출을 차단하는 보안 경계는 계속 서버 RPC의 역할·대상·영향범위 검사다.

## 3. 검증·배포 근거

- `_tests/bridge-smoke.cjs`: 실제 관리자 삭제 핸들러를 합성 RPC로 실행하여 기본 확인 취소, 차수명 입력 취소·불일치, 정확한 이름 입력 성공, 기관 관리자 일반 삭제 영향 없음 등을 검증
- `admin.html`: 관리자 스크립트 캐시 `v1.17`
- `BRIDGE Public Deployment Smoke`: 운영 웹에서 실제 제공되는 `admin.html`·`admin.js`와 추가 확인문구·버전을 점검
- 사전 단계 완료 조건: PR 전체 CI 통과, `main` 병합 후 공개 홈페이지 소스 버전 확인, 종단 간 비인증 경계검사 유지

검증에 이용한 계정·차수·영향 데이터는 합성 자료다. 실제 관리자 계정으로 영구 삭제를 시행하지 않는다.

## 4. 최고관리자 MFA 적용의 최종 차단 조건

이 단계에서는 운영 `practicum_purge_cohort`에 MFA를 연결하지 않는다. 본격적인 적용 전 다음 항목이 모두 필요하다.

- 격리된 Supabase Auth 환경에서 최고관리자 TOTP 기기 2개 등록 및 복구 실증
- 유효한 AAL2 세션만 허용하고 AAL1·세션 만료·접근 철회·일반 사용자 차단 확인
- 기존 `practicum_can_purge_cohort()`과 새 AAL2 검사 **둘 다** 요구하도록 서버 내부 적용
- 서버의 차수명·예상 영향범위 일치 검증 및 원자적 삭제·롤백 유지
- 삭제 후 파일 정리 큐·권한 오류·감사기록 확인, 복구 책임자와 중단 대응 절차 승인
- 외부 연결·기기 분실·비상 관리자 계정 잠금 등 운영 시나리오 검증

추가 클라우드 비용을 수반하는 검증 브랜치는 명시적인 비용 승인 전 생성하지 않는다. 본 PR은 운영 DB/Auth/실제 직원 계정에 아무런 변경도 가하지 않는다.

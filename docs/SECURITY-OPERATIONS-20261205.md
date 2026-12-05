# 2026-12-05 운영 DB 최소권한 보완 기록

## 변경 개요

- 범위: Supabase 프로젝트 `yopweozdrvhfiiqohkwe`의 `public.instructor_profiles`, `public.instructor_career_entries`
- 목적: 비로그인 역할의 과도한 테이블 권한 및 인증 역할의 불필요한 테이블 관리권한 제거
- 변경 근거: 두 테이블에는 RLS가 활성화되고 인증 사용자용 SELECT/INSERT/UPDATE 정책 6개가 있으나, `anon` 및 `authenticated`에 `TRUNCATE` 등 관리권한이 부여되어 있었다. 행 단위 RLS 정책과 테이블 관리권한은 서로 다르다.
- 변경 전: `anon`과 `authenticated`에 각 테이블의 SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN이 직접 부여되어 있었다. RLS 정책의 비로그인 허용 항목은 없었다.

## 사전검증 및 실행

1. GitHub PR #10의 PostgreSQL 17 격리 권한검증, 여섯 RLS 정책, 기관별 접근 제한 및 롤백 시험 통과 (Actions 47390561704).
2. 실제 운영 DB에서 동일 권한 변경을 트랜잭션 내부에서 시험 후 `ROLLBACK` 실행; 모든 사전·사후 불변조건 통과.
3. 운영 DB에서 다음 SQL을 단일 트랜잭션으로 실행하고, 변경 후 조건에 미달하면 예외로 실패하도록 보호한 후 `COMMIT` 완료.

```sql
revoke all privileges on table public.instructor_profiles, public.instructor_career_entries from anon;
revoke truncate, references, trigger, maintain on table public.instructor_profiles, public.instructor_career_entries from authenticated;
```

4. 운영 DB 재조회 결과 두 테이블에서 anon의 8개 대상 테이블 권한 모두 제거, authenticated의 특수 관리권한 제거, authenticated의 SELECT/INSERT/UPDATE/DELETE 권한 8개(테이블 2개 × 4종) 유지, RLS 정책 6개 유지 확인.
5. 전체 public/private 테이블에 대하여 `anon` 또는 `authenticated`의 TRUNCATE/REFERENCES/TRIGGER/MAINTAIN 권한이 남지 않았는지 추가 점검 통과.

## 운영 영향 및 검증 한계

- 기존 테이블과 실습 데이터, RLS 정책, 계정, API 및 서버 함수는 변경하지 않았다. 오직 두 테이블의 권한 부여 상태만 변경했다.
- 비로그인 역할에 행 단위 RLS 허용 정책이 없었으므로 일반 이용 흐름 변화는 예상되지 않지만, 실제 직원 계정으로 업무 기능까지 전수 검증하지는 못했다.
- 검증 시 실제 사용자 개인정보나 인증 비밀번호를 조회·수정·저장하지 않았다.
- 보안 계약검사를 24→27개로 확장했다. 운영 DB 신규 3개 읽기 전용 검사를 통과했다.
- **실제 운영 DB에서 전체 pgTAP 27개를 단일 트랜잭션으로 실행하여 모두 통과**했다. pgtap 확장 생성과 검사는 트랜잭션 종료 시 ROLLBACK하여 데이터·스키마에 영구 변경을 남기지 않았다.

## 긴급 복구 안내

예상치 못한 업무 장애가 발생하면 DB 관리자 승인 및 업무 영향 확인 후 기존 ACL 상태로 복원 가능하다. 변경 전 ACL은 두 테이블에 anon/authenticated가 각 8개 권한을 가졌으나, 비로그인 관리권한까지 복원하는 것은 보안 위험이 있다. 반드시 증빙과 기간을 남기고 최솟값만 선택적으로 복구한다. `MAINTAIN` 등 권한 복구는 DB 담당자가 필요성을 검토한다.

- 가급적 수정된 UI나 쿼리의 필요 권한만 특정하여 부여한다.
- 비로그인 권한을 무조건 재부여하는 `GRANT ALL`은 기본 복구방법으로 사용하지 않는다.
- 작업 전후 권한·정상 조회/수정·RLS 및 보안 진단 재점검 후 운영 담당자 확인.

## 후속 과제

- 실사용자 역할별 업무 검증: 실습지도자 조회·등록·수정, 기관관리자 조회 및 타기관 접근 차단, 비로그인 차단.
- 개인정보 보존·파기 기준 승인, Auth 유출 비밀번호 차단 검토 및 최고관리자 MFA 검증환경 구축.
- GitHub 변경기록과 Supabase 운영 ACL 이력을 정기적으로 비교한다.

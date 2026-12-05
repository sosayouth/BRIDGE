# 격리 PostgreSQL 권한 검증

- 운영 메타데이터 재점검(2026-12-05): public/private 전체 27개 테이블 중 anon 또는 authenticated에 TRUNCATE/REFERENCES/TRIGGER/MAINTAIN이 남은 대상은 instructor_profiles, instructor_career_entries 두 개.
- 운영 DB PostgreSQL 17 계열. 두 테이블의 RLS 정책 6개를 검증 SQL에 전사했다.
- admin.js의 관련 직접 접근은 조회·등록·수정이다. 본 후보는 기존 인증 역할의 SELECT/INSERT/UPDATE/DELETE 권한을 보존하되 비로그인 테이블 권한 전부와 인증 역할의 테이블 단위 관리 권한을 제거한다. 기존 DELETE 허용 정책은 없다.
- `BRIDGE Isolated DB Gate`는 PostgreSQL 17.11의 일회성 서비스에서 합성 테이블과 역할을 생성한다. 운영 데이터·키·연결 주소를 사용하지 않는다. 운영 SQL 실행이 아니다.
- `instructor-grants-candidate.sql`은 검증 후보이며 migrations 디렉터리에 두지 않는다. 검증 SQL은 실제 후보를 읽어 실행하고 ACL, 정상 DML, 타기관 접근 제한, 계정 상태, 열람자 권한, 기존 RLS 삭제 제한 및 savepoint 복원을 검사한다.
- 실제 권한 함수의 구현, 전체 운영 스키마·제약·트리거, Supabase Auth/Storage 및 PostgREST를 복제한 환경은 아니다. 합성 권한 도우미를 사용하므로 실제 사용자 검증으로 대체할 수 없다.
- 운영 Supabase의 별도 개발 브랜치는 현재 확인되지 않았다. 격리 검증 성공 및 운영 DB 내 롤백 사전검사 후, 2026-12-05 두 테이블의 최소권한 변경을 운영 DB에 적용했다. 적용 증빙은 `SECURITY-OPERATIONS-20261205.md`를 참조한다.
- 운영 적용 후 권한 재조회 및 보안 재진단은 실시했으며, 실계정 업무 교차검증은 아직 남아 있다. 이 문서는 격리 검증 절차의 근거로 보존한다.

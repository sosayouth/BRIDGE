# 어랍쇼 BRIDGE · 별도 Supabase 검증환경 및 E2E-01~08 실행 게이트

**기준일:** 2026-12-05  
**상태:** 사전 준비·차단 자동화 구현, 독립 Supabase 검증 프로젝트 미확보, 실제 E2E-01~08 **0/8 완료**  
**적용 대상:** 2027년 1월 예정 청소년지도사 2급 현장실습 운영 전 인증·권한·실습 마감검증

## 1. Supabase 현황 확인

소사청 연결의 Supabase 프로젝트 목록을 조회하여 `sosayouth` **1개**(운영 프로젝트 ref `yopweozdrvhfiiqohkwe`)를 확인했다. 이 프로젝트의 브랜치 목록은 기본 `main`만 포함했다. 해당 `main`은 **운영 자체**이며 분리된 검증환경으로 취급하면 안 된다. 이 조회를 위해 신규 계정·DB·브랜치·유료 서비스를 생성하지 않았다.

현재 repo의 `backend/eorapshow_practicum_closeout_candidate.sql`은 여전히 **운영 DB 미설치**다. 로컬 일회성 PostgreSQL과 실제 GoTrue·PostgREST 격리시험을 성공했더라도, 공식 실계정 E2E 및 개인정보 담당자 승인과 같은 실제 인수조건을 완료한 것이 아니다.

## 2. 검증환경 선택과 안전한 생성 기준

검증환경을 확보할 때 **비용·자원 사용 승인** 후 다음 중 한 가지로 구성한다.

| 방법 | 특성 | 운영 시 유의점 |
| --- | --- | --- |
| 별도 Supabase 프로젝트 | 완전히 별도 프로젝트 ref, URL, Auth·DB·Storage | 신규 프로젝트 과금·정책·권한·데이터 파기 책임 확인 |
| Supabase persistent/preview 브랜치 | 별도 인스턴스·API 자격증명, GitHub 브랜치 연동 가능 | 사용 요금·브랜치 기능 가용 여부, 운영 데이터 없이 seed, 메인 자동 병합·배포 경로 확인 |
| 로컬 일회성 GoTrue·PostgREST | 현재 GitHub CI가 사용 중인 최소비용 합성 테스트 | 실제 수신 메일, 기기별 MFA, 외부 서비스 제출 및 Supabase Auth 전체 운영 설정의 인수검증을 대체하지 못함 |

공식 참고: [Supabase Branching](https://supabase.com/docs/guides/deployment/branching), [Working with branches](https://supabase.com/docs/guides/deployment/branching/working-with-branches), [Managing Environments](https://supabase.com/docs/guides/deployment/managing-environments).

**금지:** 운영 Auth 사용자·실습생 레코드·기관 개인정보를 QA에 복사하거나, 운영 기본 `main`을 QA로 명명하는 것. 새 환경에서 별도 비공개 테스트 메일함과 실제 사람이 아닌 합성 기관·차수·실습생·교직원 계정을 사용한다.

## 3. 실행 가능한 수동 검증 워크플로

GitHub Actions의 **BRIDGE Approved Staging Acceptance Boundary** (`.github/workflows/bridge-staging-acceptance.yml`)는 `workflow_dispatch`로만 실행하며, PR이나 `main` 푸시에서는 자동으로 실서비스에 로그인하지 않는다.

사전 설정은 다음과 같다.

1. GitHub 저장소의 Environments에 `bridge-qa-approval` 환경을 만들고 **필수 검토자(Required reviewers)**, 접근 가능한 브랜치, 담당자 승인·작업기록 방침을 별도로 설정한다. *환경 이름만 코드에 작성해 두었다고 승인 절차가 자동 설정되는 것은 아니다.*
2. 이 환경에 비밀값 `BRIDGE_STAGING_ANON_KEY`(**해당 QA 환경의 publishable/anon 키만**)를 등록한다. `service_role`·`sb_secret_` 키는 절대 사용하지 않는다.
3. 해당 환경의 Variables에 `BRIDGE_STAGING_URL=https://<QA_PROJECT_REF>.supabase.co/`와 `BRIDGE_STAGING_PROJECT_REF=<QA_PROJECT_REF>`를 등록한다. 실제 문자열은 새 QA 프로젝트가 생성된 뒤 확보한다.
4. Run workflow의 `staging_project_ref`를 QA 변수와 동일하게 입력하고, 검증환경·데이터 파기계획·사용권한을 책임자가 확인한 경우에만 `approval_confirmed=true`로 실행한다.
5. 코드가 호스트를 **정확히 QA ref의 `https://<ref>.supabase.co/`**로 검증하고, 운영 ref와 같으면 즉시 거부한다. URL에 다른 경로·검색값·인증정보가 섞여도 거부한다.
6. 테스트는 **Auth health GET 1건**과 **익명 사용자의 `practicum_closeout_list` 호출 거부 1건**만 수행한다. 이 RPC가 미설치(404)인 환경도 합격 처리하지 않는다. 인증 토큰 원문·API 키·메일·전화번호는 로그에 남기지 않는다.
7. 실행 성공 출력은 `anonymous_closeout=denied`, `release_ready=false`, `live_e2e_cases_completed=0`이다. 따라서 워크플로 성공을 실계정 종단 간 인수 또는 운영 SQL 배포 승인으로 오인하면 안 된다.

**검증 전제:** QA 프로젝트에는 운영과 같은 업무 스키마 및 검토된 마감후보 SQL을 **QA에만** 설치해야 한다. 설치 승인·실행은 별도 작업이며 이 워크플로는 SQL 설치나 사용자 변경을 수행하지 않는다.

## 4. E2E-01~08 역할별 실제 인수시험 체크리스트

운영 중 실제 청소년이나 직원의 계정을 전용 시험계정으로 사용하지 않고, 별도 QA 환경에 **합성 사용자 6개 이상**을 생성한다. 아래 판정은 마스킹된 QA 증빙 ID와 담당자 입회 결과에 따라 기록한다.

| ID | 역할 | 별도 QA에서 수행할 검증 | 합격 조건 |
| --- | --- | --- | --- |
| E2E-01 | 실습생 | 개인 초대 발급·수신·초기 비밀번호 설정 | 1회 사용 및 자기 차수 연결, 초대 URL 해시 노출 금지 |
| E2E-02 | 실습생 | 본인 복구 발급·비밀번호 변경·재로그인 | 이전 비밀번호 거부, 새 비밀번호 로그인, 타 사용자 불변 |
| E2E-03 | 실습생 | 만료·재사용·잘못된 유형 링크 | 모두 거부, 토큰 원문 비노출, 재발급 안내 |
| E2E-04 | 실습생 | 이메일·휴대전화 로그인 성공·실패 | 로그인 상태·인증 제한·존재여부 은닉 확인 |
| E2E-05 | 지도자·기관관리자 | 일지 작성/검토, 소속·타 기관 접근, 마감기록 관리 | 자격 역할 분리, 130시간과 출결 이수판정 차이 확인 |
| E2E-06 | 최고관리자 | 주 인증수단 + 복구용 MFA 기기, 분실 시나리오 | 계정 잠금 없이 2개 수단 확보, 복구 실증 |
| E2E-07 | 참관자 | 조회·조회범위 변경·권한 철회 | 쓰기 차단, 타 기관 차단, 기존 토큰 접근 차단 |
| E2E-08 | 최고관리자 | 실재 QA 세션으로 AAL1/AAL2와 고위험 RPC 직접 호출 | 서버가 AAL1 거부, 승인된 AAL2만 허용; **운영에는 아직 강제 정책 미설치** |

증빙은 `qa/auth-acceptance-template.json`의 `E2E-01..08` 상태와 `QA-... `형식의 **비식별 증빙번호만** 채운다. 코드 저장소·GitHub 로그에 OTP·JWT·원본 메일·전화번호·이름·비밀번호·초대해시·사용자 암호를 저장하지 않는다.

## 5. 배포판정과 중단·복구

- 수동 QA smoke 성공은 단지 Auth 응답과 익명 마감 API 접근 차단을 확인한 것이다.
- `node scripts/check-auth-acceptance.cjs qa/auth-acceptance-template.json --strict` 명령은 모든 항목을 통과로 기재하고 환경 분리·승인·파기계획·복원훈련을 확인하기 전에는 실패한다. 이 명령의 데이터는 **담당자 자가기재 증빙 판정**이므로 독립된 사실 검증·기관 승인으로 사용할 수 없다.
- 개인정보 보존기간·접근권한, 실제 별도 DB 백업/복원훈련, 130시간 이수·일지·출결·마감업무 이관시험, MFA 복구 확인, 운영·보안책임자 동의가 필요하다.
- QA 사용자 삭제·데이터 파기는 사전에 승인된 폐기 계획에 따라 별도 수행한다. 테스트가 파기했다고 자동 주장하거나 운영 DB를 건드리지 않는다.
- 운영 DB 설치·재설정·삭제 관련 SQL은 이 워크플로에서 실행하지 않으며, 실패할 경우 **QA 배포를 중단**하고 코드/인증/권한/DB를 분리 진단한다.

## 6. 현재 확인된 상태와 다음 실제 작업

2026-12-05 계정 확인: 별도 QA 프로젝트 없음 → **E2E-01~08: 0/8, 운영 마감 이력 DB 미설치 유지**.

다음은 기관의 계정/비용/보안 승인을 받은 뒤 격리 QA 프로젝트 또는 브랜치를 준비하고, 수동 승인 워크플로를 실행하여 결과를 확인하는 것이다. 운영에 실제 기록이 존재하는 상황의 롤백은 별도 데이터 보존·복구계획으로만 수행한다.

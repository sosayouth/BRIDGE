# 「어랍쇼」 130시간 출결·일지·검토 업무 통합검증

기준일: 2026-12-05. **운영 인수검증 완료서가 아니라 일회성 격리환경의 자동시험 기록**이다.

## 1. 운영 DB 메타데이터 대조 결과

운영 Supabase의 스키마·함수·RLS 메타데이터를 **SELECT만 사용해 읽기 전용 조회**하였다.

| 비교 대상 | 운영 DB 확인값 | 격리시험 적용 |
| --- | --- | --- |
| `public.cohorts.target_hours` | integer, NOT NULL, 기본값 130 | 동일한 열·기본값·양수 제약 |
| `private.practicum_work` | `draft/submitted/changes/reviewed`, `revision`, `submitted_version` | 상태·버전·낙관적 동시성 검증 |
| `private.practicum_versions` | 실습일지 본문·버전·제출시각·마감시각 | 승인 버전별 시간 계산 |
| `private.practicum_reviews` | `changes/reviewed`, 검토자·피드백·검토시각 | 배정된 지도자의 보완 요청·승인만 가능 |
| `private.practicum_attendance` | 체크인/아웃 원본·정정시각·개정번호 | 출결 사실과 일지 승인시간을 구분해 검사 |
| `public.people/cohorts` RLS | 현행 직원·기관별 `can_read/can_write` | 기존 격리 PostgREST RLS 시험 유지 |

`scripts/render-real-practicum-fixture.cjs`는 **GitHub에 보관된 원본 SQL**에서 다음 8개 private 함수의 정의를 직접 추출하여 일회성 PostgreSQL에 설치한다: `practicum_reviewer`, `practicum_diary_minutes`, `practicum_file_path`, `practicum_item`, `practicum_open`, `practicum_save`, `practicum_review`, `practicum_attendance_minutes`. 동일 함수의 중복이나 구문 구조 변경 시 실패한다.

다만 `practicum_context`, 업무 공통 로그, 출석 현황 입력 및 실습시간 집계용 `fixture_confirmed_hours`는 **테스트 전용 축소 모형**이다. 원본 운영 DB 구조·권한을 전부 복제하지 않는다.

## 2. 검증 시나리오

| ID | 시험 | 합격 기준 |
| --- | --- | --- |
| W-01 | 출결 증빙 입력 | 체크인/아웃 자료만으로 인정시간이 증가하지 않음 |
| W-02 | 일지 임시저장·필수항목·시간 유효성 | 필수항목 누락·역전된 시각 거부, 임시저장은 미인정 |
| W-03 | 일지 최초 제출·중복 수정 방어 | `submitted` 상태는 승인시간 미산입, 이전 `revision` 저장 거절 |
| W-04 | 지도자 보완 요청 | 배정되지 않은 기관 지도자는 거부, `changes`는 시간 미산입 |
| W-05 | 보완 후 재제출·승인 | 제출 버전 2, 검토 완료 후 정확히 해당 일자 시간 인정 |
| W-06 | 기관 간 권한·본인 통제 | 다른 기관의 일지 승인·실습생 대리 작성 및 시간 조회 차단 |
| W-07 | 130시간 종합 | 8시간×15일 + 5시간×2일 = 7,800분, 17일 검토 완료 |
| W-08 | 사용자 화면 기준 | 최소 15일·130시간, 4~8시간/일, 미검토 일지는 달성 미반영 |

시나리오의 출결 입력은 **운영 NFC/QR 실제 타각 기능 검증이 아니라 합성 출결 기록**이다. 운영 `practicum_attendance_stamp`와 `practicum_attendance_adjust` 등 실제 출결 정정·승인은 별도 종단 간 시나리오로 남긴다.

## 3. 환경·리스크·판정

- 일회성 GitHub Actions PostgreSQL·GoTrue·PostgREST를 사용하며, 시험용 가상 기관 A·B 및 실습생만 생성한다.
- 실제 직원 로그인·학생 명부·이메일·계좌·실습일지·NFC 태그·운영 SQL/RLS 설정을 조회하거나 변경하지 않는다. 운영 DB에서는 구조적 메타데이터만 읽었다.
- 연습용 날짜는 2026.11.01.~11.17.이며 2027년 실제 운영 실습시간이나 인정결과를 생성하지 않는다.
- **130시간 수치 도달 = 공식 이수 확정이 아니다.** 최종 실습 이수·평가·자격 관련 판정은 실제 승인 절차와 관련 기준을 별도로 확인해야 한다.
- `qa/auth-acceptance-template.json`의 운영 실계정 E2E-01~08은 여전히 모두 미실시이고, 최고관리자 AAL2 서버 강제 역시 미적용이다.

## 4. 다음 우선순위

1. 승인된 독립 운영유사 환경에서 원본 업무 스키마·정책 전체를 배포하고 테스트 계정/기관별 데이터 격리를 재검증.
2. 실제 `practicum_attendance_stamp` NFC/QR 출퇴근, `practicum_attendance_adjust` 정정 신청·승인·반려를 테스트 날짜/시간 조건에 맞춰 회귀시험.
3. 130시간 인정 집계·중복 방지·휴게시간과 제출기한에 대한 직원·실습생 검증 및 문서화.
4. E2E-01~08 실계정 격리 인수검증·복구시험·운영 승인 이후 고위험 서버 RPC의 MFA 강제 여부 결정.

관련 GitHub CI: `BRIDGE Isolated GoTrue Auth Gate`.

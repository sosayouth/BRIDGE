# 자동검증 기준

## 로컬 검증

Node.js 22 이상을 사용합니다.

```bash
npm ci
npx playwright install chromium
npm run test:unit
npm run test:browser
npm run test:a11y
npm run test:lighthouse
```

`test:browser`와 `test:a11y`는 실제 운영 계정이나 개인정보 대신 고정된 가상 응답을 사용합니다. 테스트 중 Supabase 운영 DB에 데이터를 쓰지 않습니다.

## 검사 범위

| 검사 | 주요 확인사항 |
| --- | --- |
| Node 스모크 | 파일 구문, 매뉴얼·서식 수량, 가상 제출·보완·검토·인쇄 |
| 브라우저 회귀 | 모바일 진입, 매뉴얼, 역할별 가상 체험, 옵저버 조회 |
| Playwright·axe | 입구·담당자·실습생·옵저버 화면의 심각한 접근성 오류와 가로 넘침 |
| Lighthouse CI | 성능 0.70, 접근성 0.85, 모범사례 0.80 이상과 전송 크기 예산 |
| pgTAP 계약검사 | RLS, 권한 함수, 삭제 함수, 비공개 PDF 버킷 설정 |

자동 접근성 검사는 수동 키보드·스크린리더 점검을 대체하지 않습니다. 주요 화면 개편 후에는 PC·모바일에서 초점 순서, 오류 안내, 표 읽기와 인쇄 결과를 별도로 확인합니다.

## DB 계약검사

`supabase/tests/database/001_access_contract_test.sql`은 Supabase 로컬 환경 또는 데이터가 없는 검증 브랜치에서 실행합니다.

```bash
supabase test db
```

운영 프로젝트에는 테스트용 계정·가상 차수·가상 실습생을 생성하지 않습니다.

# 제3자 소프트웨어 및 라이선스

어랍쇼 BRIDGE가 직접 배포하거나 개발·검증 과정에서 사용하는 제3자 소프트웨어입니다. 버전 변경 시 이 문서와 잠금 파일을 함께 갱신합니다.

## 브라우저 실행 구성

| 구성요소 | 적용 버전 | 용도 | 라이선스 | 출처 |
| --- | --- | --- | --- | --- |
| Supabase JavaScript Client | 2.119.2 | 인증·DB·Storage·Edge Function 연결 | MIT | https://github.com/supabase/supabase-js |
| DOMPurify | 3.5.0 | 매뉴얼 HTML 정화 | Apache-2.0 또는 MPL-2.0 | https://github.com/cure53/DOMPurify |
| QRCode.js | commit `04f46c6` | 출석용 QR 표시 | MIT | https://github.com/davidshimjs/qrcodejs |

DOMPurify와 QRCode.js의 배포 파일에는 원 라이선스 고지가 포함되어 있습니다. Supabase JavaScript Client는 정확한 버전의 CDN 경로만 사용합니다. 브라우저용 관리자 비밀키나 `service_role` 키는 포함하지 않습니다.

## 개발·자동검증 구성

| 구성요소 | 적용 버전 | 용도 | 라이선스 | 출처 |
| --- | --- | --- | --- | --- |
| Playwright Test | 1.65.2 | PC·모바일 브라우저 회귀검사 | Apache-2.0 | https://github.com/microsoft/playwright |
| axe-core Playwright | 4.14.1 | WCAG 자동 접근성 검사 | MPL-2.0 | https://github.com/dequelabs/axe-core-npm |
| Lighthouse CI | 0.16.1 | 성능·접근성·웹 품질 예산 검사 | Apache-2.0 | https://github.com/GoogleChrome/lighthouse-ci |

개발 의존성의 정확한 하위 버전과 무결성 값은 `package-lock.json`으로 관리합니다. 배포 화면에는 개발 의존성이 포함되지 않습니다.

## 관리 원칙

1. 새 라이브러리는 기존 기능과 중복 여부, 유지관리 상태, 라이선스와 번들 영향을 검토한 뒤 추가합니다.
2. CDN 또는 로컬 배포 파일은 버전을 고정하고 자동 갱신하지 않습니다.
3. Dependabot 제안은 자동 병합하지 않고 변경이력과 품질검사 결과를 확인한 뒤 반영합니다.
4. Premium·상용 플러그인은 별도 승인과 라이선스 확인 없이 사용하지 않습니다.

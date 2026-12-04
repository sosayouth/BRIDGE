# 변경 이력

## 2026-12-05 · 1차 안정화

- 실습생 초대·비밀번호 재설정 링크의 기본 주소를 현재 `BRIDGE` 배포주소로 수정
- `PUBLIC_SITE_URL` 기반 Edge Function 공개주소 관리와 HTTPS 검증 추가
- Playwright·axe-core·Lighthouse CI 기반 PC·모바일·접근성·성능 자동검증 추가
- npm 잠금 파일과 Dependabot 기반 의존성·GitHub Actions 갱신체계 구축
- 제3자 소프트웨어 버전·출처·라이선스 관리문서 추가
- Supabase RLS·권한 함수·비공개 PDF 버킷의 pgTAP 계약검사 추가
- 직원·관리자 MFA와 유출 비밀번호 보호의 단계적 적용기준 문서화
- Supabase 개발 브랜치가 현 요금제에서 지원되지 않는 제약사항 기록

주요 변경은 날짜별 운영 기준선으로 기록합니다. 세부 변경은 Git 커밋과 GitHub Actions 결과를 함께 확인합니다.

## 2026-12-05

### 운영 저장소 정비

- 저장소 구조, 운영·배포, 보안과 콘텐츠 관리 기준 문서화
- Conventional Commit 기반 변경 이력 작성 기준 도입
- 코드 편집 형식과 바이너리 파일 처리 규칙 추가
- Pull Request 확인표와 코드 소유자 기준 추가
- GitHub Actions 명칭을 BRIDGE Quality Gate로 통일
- 기존 서비스 기능, Supabase 스키마와 공개 URL은 변경하지 않음

## 기록 원칙

- `Added`: 신규 기능과 콘텐츠
- `Changed`: 기존 동작 또는 운영 기준 변경
- `Fixed`: 오류 수정
- `Security`: 권한·개인정보·취약점 관련 변경
- `Operations`: 배포, 백업, 복구와 품질검증 변경

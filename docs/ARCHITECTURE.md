# 시스템 구조

## 구성 개요

어랍쇼 BRIDGE는 GitHub Pages의 정적 프런트엔드와 Supabase의 인증·데이터베이스·Storage·Edge Function을 결합한 현장실습 운영 플랫폼입니다.

```mermaid
flowchart TD
  U["직원·실습생·운영 점검자"] --> W["GitHub Pages"]
  W --> A["Supabase Auth"]
  W --> D["PostgreSQL 및 RPC"]
  W --> S["비공개 Storage"]
  W --> F["Edge Functions"]
  D --> L["감사기록"]
```

## 사용자 영역

| 영역 | 진입 파일 | 권한 범위 |
| --- | --- | --- |
| 공개 안내·매뉴얼 | `index.html` | 공개 콘텐츠 |
| 직원·기관 | `admin.html`, `admin.js` | 역할 및 소속기관 기준 |
| 실습생 | `trainee.html`, `trainee.js` | 본인 차수와 본인 기록 |
| 운영 점검 | observer mode | 승인된 조회 범위 또는 브라우저 가상자료 |

## 데이터 경계

- 공개 콘텐츠: 매뉴얼 목차, 승인된 본문, 서식 목록과 공개 HWPX
- 계정 데이터: Supabase Auth와 서버 함수에서 처리
- 운영 데이터: 기관, 차수, 실습생, 출석, 제출, 검토와 변경 이력
- 파일 데이터: 비공개 `practicum-submissions` 버킷
- 연습 데이터: 옵저버 가상 체험은 브라우저에만 저장하며 초기화 또는 종료 시 제거

## 권한 원칙

1. 프런트엔드의 표시 여부를 권한 통제로 간주하지 않습니다.
2. 조회와 변경 권한은 RLS 및 security definer 함수에서 다시 확인합니다.
3. 기관관리자는 소속기관, 지도자는 배정 실습생, 실습생은 본인 기록으로 범위를 제한합니다.
4. 최고관리자 기능도 삭제·권한 변경·초기화의 감사기록을 유지합니다.
5. 운영 점검 계정은 조회와 연습 기능을 분리합니다.

## 배포 경계

- 프런트엔드 변경은 `main` 반영 후 GitHub Pages에 배포됩니다.
- DB·Edge Function 변경은 GitHub Pages 배포와 별도로 Supabase에 적용합니다.
- 프런트엔드가 새 RPC를 사용하기 전에 대상 DB에 해당 마이그레이션이 적용되어야 합니다.
- 배포 성공과 실제 업무 흐름 검증은 별도로 판정합니다.

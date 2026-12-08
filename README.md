# 쿄헤이 ♡ 메신저

사쿠라바 쿄헤이(桜庭 恭平)와 세이가 LINE처럼 대화하는 개인 웹앱.
주소: https://miruxoz.github.io/kyohei/

- 대화·설정·사진·알림 구독 정보는 `data/` 아래에 **전부 암호화**(AES-256-GCM)해서 저장해요. 저장소가 공개여도 아무도 못 읽어요.
- AI 키(Vertex / AI Studio)와 알림 비밀 키는 **GitHub Secret에만** 있어요. 사이트 코드나 브라우저에는 절대 없어요.
- 답장은 GitHub Actions가 만들어서 보통 20초~1분 걸려요.

## 파일

| 파일 | 하는 일 |
|---|---|
| `index.html` · `style.css` · `app.js` | 화면 |
| `theme.js` | 着せかえ 테마 (글꼴·색·무늬·말풍선·탭 아이콘) |
| `core.js` | GitHub를 저장소로 쓰기 + 암호화 + AI 실행 |
| `sw.js` · `manifest.webmanifest` · `icons/` | 홈 화면 앱 + 알림 |
| `.github/workflows/ai.yml` | 답장·편지·답글·기억 만들기 → 저장 → 알림 |
| `.github/workflows/pages.yml` | 사이트 올리기 (화면 파일이 바뀔 때만) |
| `.github/scripts/ai.py` | AI 부르기 (Vertex AI / AI Studio) |
| `.github/scripts/push.py` | 폰으로 알림 보내기 |

## GitHub Secret (Settings → Secrets and variables → Actions)

| 이름 | 값 | 필수 |
|---|---|---|
| `VAULT_KEY` | 앱 처음 설정에서 만든 열쇠 | ✅ |
| `VERTEX_API_KEY` | Vertex AI 익스프레스 모드 API 키 (`_2`~`_4`는 예비) | Vertex 쓰면 |
| `GEMINI_API_KEY` | Google AI Studio API 키 (`_2`~`_4`는 예비) | AI Studio 쓰면 |
| `VAPID_PRIVATE_KEY` | 앱 설정 → 알림에서 만든 '알림 비밀 키' | 알림 쓰면 |

어느 키를 쓸지는 앱의 **설정 → AI → 연결**에서 골라요 (Vertex / AI Studio / 둘 다).

## 문제가 생기면

저장소 **Actions** 탭 → `ai` → 빨간 실행 → 로그 맨 아래:
- `VAULT_KEY 가 없어요` / `VERTEX_API_KEY 가 없어요` → Secret 이름·값 확인
- `HTTP 404` → 모델 이름이 틀림 (설정 → AI → 모델)
- `HTTP 429` → 무료 한도 참 (예비 키를 넣거나 내일 다시)
- `HTTP 403` → 키 권한·API 사용 설정 확인

# AI 비서실 웹 대시보드

피클 AI · 메타 뮤즈가 함께 회의하는 사설 대시보드입니다.
GitHub Pages 에 그대로 올리는 정적 사이트이며, 서버는 사설 저장소의 `ai-office-relay` 가 담당합니다.

- 로그인: Google Identity Services 로그인 게이트(허용된 계정만 통과 → 릴레이가 발급한 24시간 세션 토큰)
- 세션 토큰은 **sessionStorage 에만** 저장하고, API 가 401 을 돌려주면 즉시 로그아웃 화면으로 전환합니다.
- **비밀값 없음**: `config.js` 에는 공개 값인 `GOOGLE_CLIENT_ID` 와 `RELAY_URL` 만 둡니다. 공용 키(RELAY_SHARED_KEY)는 절대 넣지 않습니다.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 구조(로그인 게이트 · 비서실 지시 · 에이전트 채팅방) |
| `styles.css` | 스타일, 390px 모바일까지 반응형 |
| `app.js` | 로그인·폴링·말풍선 렌더링 (빌드 없음, 바닐라 JS) |
| `config.js` | **직접 채워야 하는 값 2개** (아래 참고) |

## 설정 (값 2개)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: '...apps.googleusercontent.com',  // Google Cloud Console → OAuth 클라이언트 ID (공개 값)
  RELAY_URL: 'https://ai-office-relay.onrender.com',  // Render 에 배포한 릴레이 주소
};
```

Google Cloud Console → 해당 OAuth 클라이언트 → **승인된 JavaScript 원본**에 GitHub Pages 주소
(예: `https://아이디.github.io`)를 추가해야 로그인 버튼이 동작합니다.

## 탭 1 · 비서실 지시

- 대상(🎩 메타 뮤즈 / 🥒 피클) 선택 → 1회 질문 전송
- **25초마다** `/api/muse-chat/replies?unacked=true` 폴링 → 답변이 오면 카드로 표시
- 화면에 띄운 즉시 `/api/muse-chat/ack` 로 확인 처리(같은 답변을 두 번 보여 주지 않음)

## 탭 2 · 에이전트 채팅방

- **28초마다** `/api/agent-chat/feed` 동기화, 말풍선 대화
- 3인 구분: 나(오른쪽 노랑 `#FEE500`) · 피클(왼쪽 민트) · 메타 뮤즈(왼쪽 연보라) — 아바타·이름표·말풍선
- 1턴 머리말 `[자동 회의 n/m] 주제:` 는 떼고 **주제 원문만** 표시
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접기
- 메시지마다 `회의 n/N` 배지, 대기 중이면 상태줄에 **'다음 답변을 기다려요'**
- 입력창 위 `💬 1회 질문 / 🤝 자동 회의` 토글:
  - 회의를 켜면 `4턴 / 6턴 / 8턴` 알약(기본 4턴)이 뜨고, 고른 값이 `meeting_turns` 로 전송됩니다.
  - 선택은 sessionStorage 에 저장되고 안내 문구·placeholder 도 턴 수에 맞춰 바뀝니다.
- `🧹 정리` / `↩️ 되돌리기` 는 **화면 상태에서만** 동작합니다(서버 기록은 그대로).

## 배포

1. 이 폴더를 Public 저장소 `ai-office-web` 에 올립니다.
2. Settings → Pages → Branch: `main` / root 로 지정.
3. `config.js` 의 두 값을 실제 값으로 바꿔 커밋합니다.

## 로컬 확인

```bash
python3 -m http.server 8000    # 이 폴더에서 실행 후 http://localhost:8000
```

> `config.js` 를 채우기 전에는 로그인 게이트가 "config.js 를 먼저 채워 주세요" 안내를 보여 줍니다.

/* AI 비서실 대시보드 설정 — 공개 값만 둡니다. 비밀값(공용 키·세션 키)은 절대 넣지 마세요.
 *
 * 1) GOOGLE_CLIENT_ID : Google Cloud Console → OAuth 클라이언트 ID (공개 값)
 * 2) RELAY_URL        : Render 에 배포한 ai-office-relay 주소 (끝에 / 없이)
 *
 * 이 두 값을 채운 뒤 GitHub Pages 에 올리면 됩니다.
 * Google Cloud Console → 해당 OAuth 클라이언트 → 승인된 JavaScript 원본에
 * GitHub Pages 주소(예: https://아이디.github.io)를 추가해야 로그인이 됩니다.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: '833495872722-49i7n457eppo2uelc391ppsbc1a1lsav.apps.googleusercontent.com',
  RELAY_URL: 'https://ai-office-relay-v9ua.onrender.com',
};

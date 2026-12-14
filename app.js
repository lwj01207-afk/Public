/* AI 비서실 대시보드 — 바닐라 JS, 빌드 없음, GitHub Pages 정적 배포
 * 비밀값 없음: config.js 의 GOOGLE_CLIENT_ID(공개 값)와 RELAY_URL 만 사용합니다.
 */
(() => {
  'use strict';

  const CFG = window.AI_OFFICE_CONFIG || {};
  const STORE_KEYS = {
    session: 'ai-office.session',
    turns: 'ai-office.meeting-turns',
    mode: 'ai-office.mode',
  };
  const DESK_POLL_MS = 25000; // 비서실 지시 — 25초 폴링
  const FEED_POLL_MS = 28000; // 에이전트 채팅방 — 28초 동기화
  const TURN_CHOICES = [4, 6, 8];

  const SPEAKERS = {
    me: { avatar: '나', name: '나' },
    pickle: { avatar: 'P', name: '피클' },
    muse: { avatar: 'M', name: '메타 뮤즈' },
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    login: $('#login-screen'),
    loginHint: $('#login-hint'),
    gsiButton: $('#gsi-button'),
    app: $('#app-screen'),
    email: $('#user-email'),
    logout: $('#logout'),
    tabDeskBtn: $('#tab-btn-desk'),
    tabRoomBtn: $('#tab-btn-room'),
    tabDesk: $('#tab-desk'),
    tabRoom: $('#tab-room'),
    targetPicker: $('#target-picker'),
    deskInput: $('#desk-input'),
    deskSend: $('#desk-send'),
    deskStatus: $('#desk-status'),
    deskLog: $('#desk-log'),
    deskEmpty: $('#desk-empty'),
    chat: $('#chat'),
    chatEmpty: $('#chat-empty'),
    roomClear: $('#room-clear'),
    roomRestore: $('#room-restore'),
    modeToggle: $('#mode-toggle'),
    turnPills: $('#turn-pills'),
    roomInput: $('#room-input'),
    roomSend: $('#room-send'),
    roomHint: $('#room-hint'),
    toast: $('#toast'),
  };

  const state = {
    session: null,
    tab: 'desk',
    target: 'muse',
    mode: 'once',
    turns: 4,
    feed: [],
    feedSignature: '',
    hidden: new Set(),
    deskSeen: new Set(),
    hasDeskLog: false,
    sendLock: false,
    timers: { desk: null, feed: null },
    toastTimer: null,
    started: false,
  };

  /* ------------------------------------------------------------------ 공통 */

  function relayBase() {
    return String(CFG.RELAY_URL || '').trim().replace(/\/+$/, '');
  }

  function isConfigured() {
    const id = String(CFG.GOOGLE_CLIENT_ID || '');
    const base = relayBase();
    const badId = !id || /YOUR_|EXAMPLE/i.test(id);
    const badUrl = !base || /YOUR-|EXAMPLE/i.test(base);
    return !badId && !badUrl;
  }

  function toast(message, kind = 'info') {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.className = 'toast' + (kind === 'error' ? ' toast--error' : '');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  function formatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function saveSession(data) {
    const payload = { token: data.token, email: data.email, expiresAt: data.expires_at || null };
    sessionStorage.setItem(STORE_KEYS.session, JSON.stringify(payload));
    state.session = payload;
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(STORE_KEYS.session);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.expiresAt && Date.now() > new Date(parsed.expiresAt).getTime()) {
        sessionStorage.removeItem(STORE_KEYS.session);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function clearSession() {
    sessionStorage.removeItem(STORE_KEYS.session);
    state.session = null;
  }

  async function api(path, options = {}) {
    const { method = 'GET', body, auth = true, keepOn401 = false } = options;
    const base = relayBase();
    if (!base) throw new Error('RELAY_URL 이 비어 있어요. config.js 를 확인해 주세요.');

    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && state.session?.token) headers.Authorization = `Bearer ${state.session.token}`;

    let response;
    try {
      response = await fetch(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error('릴레이 서버에 연결하지 못했어요. 주소·네트워크를 확인해 주세요.');
    }

    if (response.status === 401 && auth && !keepOn401) {
      logout('세션이 만료되었어요. 다시 로그인해 주세요.');
      const error = new Error('unauthorized');
      error.unauthorized = true;
      throw error;
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const detail = data && data.detail;
      const message =
        typeof detail === 'string'
          ? detail
          : Array.isArray(detail) && detail.length
            ? detail.map((d) => d.msg || '').filter(Boolean).join(', ') || `요청 실패 (${response.status})`
            : `요청 실패 (${response.status})`;
      const error = new Error(message);
      error.status = response.status;
      error.retryAfter = response.headers.get('Retry-After');
      throw error;
    }
    return data;
  }

  function errorText(error) {
    if (!error) return '알 수 없는 오류';
    if (error.status === 429) {
      const wait = error.retryAfter ? `${error.retryAfter}초 뒤에` : '잠시 뒤에';
      return `요청이 너무 잦아요. ${wait} 다시 시도해 주세요.`;
    }
    return error.message || '요청에 실패했어요.';
  }

  /* ------------------------------------------------------------------ 로그인 */

  function setLoginHint(text) {
    els.loginHint.textContent = text || '';
  }

  function showLogin(message) {
    stopPolling();
    els.app.classList.add('hidden');
    els.login.classList.remove('hidden');
    setLoginHint(
      message ||
        (isConfigured()
          ? '허용된 구글 계정으로 로그인해 주세요.'
          : 'config.js 의 GOOGLE_CLIENT_ID 와 RELAY_URL 을 먼저 채워 주세요.')
    );
  }

  function logout(message) {
    clearSession();
    state.feed = [];
    state.feedSignature = '';
    state.hidden.clear();
    state.deskSeen.clear();
    els.deskLog.textContent = '';
    state.hasDeskLog = false;
    els.deskEmpty.classList.remove('hidden');
    els.chat.textContent = '';
    els.chat.appendChild(els.chatEmpty);
    els.chatEmpty.classList.remove('hidden');
    showLogin(message || '로그아웃되었어요. 다시 로그인해 주세요.');
  }

  async function handleCredential(response) {
    if (!response || !response.credential) {
      setLoginHint('구글 로그인이 취소되었어요.');
      return;
    }
    setLoginHint('로그인 확인 중…');
    try {
      const data = await api('/api/auth/google', {
        method: 'POST',
        body: { credential: response.credential },
        auth: false,
        keepOn401: true,
      });
      saveSession(data);
      await enterApp();
    } catch (error) {
      setLoginHint(errorText(error));
    }
  }

  function initGoogle() {
    if (!isConfigured()) {
      showLogin();
      return;
    }
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (window.google?.accounts?.id) {
        clearInterval(timer);
        window.google.accounts.id.initialize({
          client_id: CFG.GOOGLE_CLIENT_ID,
          callback: handleCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        window.google.accounts.id.renderButton(els.gsiButton, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          logo_alignment: 'left',
          locale: 'ko',
          width: 280,
        });
        setLoginHint('허용된 구글 계정으로 로그인해 주세요.');
      } else if (tries > 40) {
        clearInterval(timer);
        setLoginHint('구글 로그인 스크립트를 불러오지 못했어요. 네트워크·광고 차단 설정을 확인해 주세요.');
      }
    }, 250);
  }

  /* ------------------------------------------------------------------ 앱 시작 */

  async function enterApp() {
    els.login.classList.add('hidden');
    els.app.classList.remove('hidden');
    els.email.textContent = state.session?.email || '';
    els.email.title = state.session?.email || '';

    restorePreferences();
    updateComposerUI();
    switchTab('desk');

    try {
      const me = await api('/api/me');
      if (me?.email) {
        els.email.textContent = me.email;
        els.email.title = me.email;
      }
    } catch (error) {
      if (error.unauthorized) return;
    }

    state.started = true;
    startPolling();
    pollDesk({ silent: false });
    syncFeed({ silent: true });
    setTimeout(() => els.deskInput.focus({ preventScroll: true }), 50);
  }

  function restorePreferences() {
    const savedTurns = Number(sessionStorage.getItem(STORE_KEYS.turns));
    state.turns = TURN_CHOICES.includes(savedTurns) ? savedTurns : 4;
    const savedMode = sessionStorage.getItem(STORE_KEYS.mode);
    state.mode = savedMode === 'meeting' ? 'meeting' : 'once';

    $$('.pill', els.turnPills).forEach((pill) => {
      const isActive = Number(pill.dataset.turns) === state.turns;
      pill.classList.toggle('is-active', isActive);
      pill.setAttribute('aria-pressed', String(isActive));
    });
    $$('.mode', els.modeToggle).forEach((button) => {
      const isActive = button.dataset.mode === state.mode;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
  }

  /* ------------------------------------------------------------------ 폴링 */

  function startPolling() {
    stopPolling();
    state.timers.desk = setInterval(() => {
      if (state.tab === 'desk' && !document.hidden) pollDesk({ silent: true });
    }, DESK_POLL_MS);
    state.timers.feed = setInterval(() => {
      if (!document.hidden) syncFeed({ silent: true });
    }, FEED_POLL_MS);
  }

  function stopPolling() {
    if (state.timers.desk) clearInterval(state.timers.desk);
    if (state.timers.feed) clearInterval(state.timers.feed);
    state.timers.desk = null;
    state.timers.feed = null;
  }

  /* ------------------------------------------------------------------ 탭 전환 */

  function switchTab(tab) {
    state.tab = tab === 'room' ? 'room' : 'desk';
    const isDesk = state.tab === 'desk';
    els.tabDesk.classList.toggle('hidden', !isDesk);
    els.tabRoom.classList.toggle('hidden', isDesk);
    els.tabDeskBtn.classList.toggle('is-active', isDesk);
    els.tabRoomBtn.classList.toggle('is-active', !isDesk);
    els.tabDeskBtn.setAttribute('aria-selected', String(isDesk));
    els.tabRoomBtn.setAttribute('aria-selected', String(!isDesk));
    if (isDesk) {
      pollDesk({ silent: true });
    } else {
      syncFeed({ silent: true });
      setTimeout(() => {
        els.chat.scrollTop = els.chat.scrollHeight;
        els.roomInput.focus({ preventScroll: true });
      }, 60);
    }
  }

  /* ------------------------------------------------------------------ 탭 1 · 비서실 지시 */

  function setDeskStatus(text) {
    els.deskStatus.textContent = text;
  }

  function appendDeskQuestion(text, targetLabel) {
    const li = document.createElement('li');
    li.className = 'desk-item';
    const meta = document.createElement('div');
    meta.className = 'desk-meta';
    const tag = document.createElement('span');
    tag.className = 'pill-tag';
    tag.textContent = targetLabel;
    const time = document.createElement('span');
    time.textContent = formatTime(new Date().toISOString());
    meta.append(tag, time);
    const body = document.createElement('p');
    body.className = 'desk-q';
    body.textContent = text;
    const wait = document.createElement('p');
    wait.className = 'desk-wait';
    wait.textContent = '답변을 기다리는 중… (25초마다 확인)';
    li.append(meta, body, wait);
    els.deskLog.appendChild(li);
    state.hasDeskLog = true;
    els.deskEmpty.classList.add('hidden');
    els.deskLog.scrollTop = els.deskLog.scrollHeight;
  }

  function appendDeskAnswer(item) {
    const waiting = els.deskLog.querySelector('.desk-wait');
    if (waiting) waiting.remove();
    const li = document.createElement('li');
    li.className = 'desk-item desk-item--answer';
    const meta = document.createElement('div');
    meta.className = 'desk-meta';
    const tag = document.createElement('span');
    tag.className = 'pill-tag';
    tag.textContent = `답변 · ${SPEAKERS[speakerOf(item)].name}`;
    const time = document.createElement('span');
    time.textContent = formatTime(item.replied_at || new Date().toISOString());
    meta.append(tag, time);
    const body = document.createElement('p');
    body.className = 'desk-a';
    body.textContent = item.reply || '(빈 답변)';
    li.append(meta, body);
    els.deskLog.appendChild(li);
    state.hasDeskLog = true;
    els.deskEmpty.classList.add('hidden');
    els.deskLog.scrollTop = els.deskLog.scrollHeight;
  }

  async function pollDesk({ silent = true } = {}) {
    if (!state.session) return;
    try {
      const data = await api('/api/muse-chat/replies?unacked=true&limit=50');
      const items = Array.isArray(data.items) ? data.items : [];
      const fresh = items.filter((item) => !state.deskSeen.has(item.id));
      if (fresh.length) {
        fresh.forEach((item) => {
          state.deskSeen.add(item.id);
          appendDeskAnswer(item);
        });
        setDeskStatus(`새 답변 ${fresh.length}건 도착`);
        // 화면에 띄우면 즉시 ack
        try {
          await api('/api/muse-chat/ack', { method: 'POST', body: { ids: fresh.map((item) => item.id) } });
        } catch (error) {
          if (!error.unauthorized) setDeskStatus(`확인 처리 실패: ${errorText(error)}`);
        }
      } else if (!silent) {
        setDeskStatus('새 답변이 없어요. 25초마다 다시 확인합니다.');
      }
    } catch (error) {
      if (!error.unauthorized) setDeskStatus(errorText(error));
    }
  }

  async function sendDeskQuestion() {
    const text = els.deskInput.value.trim();
    if (!text) {
      toast('보낼 지시를 적어 주세요.', 'error');
      els.deskInput.focus();
      return;
    }
    if (state.sendLock) return;
    state.sendLock = true;
    els.deskSend.disabled = true;
    setDeskStatus('보내는 중…');
    const target = state.target;
    try {
      await api('/api/muse-chat/send', {
        method: 'POST',
        body: { message: text, source: target === 'pickle' ? 'pickle' : 'web', meeting_turns: 1 },
      });
      appendDeskQuestion(text, target === 'pickle' ? '🥒 피클' : '🎩 메타 뮤즈');
      els.deskInput.value = '';
      setDeskStatus('보냈어요. 답변이 오면 25초 안에 보여 드립니다.');
      setTimeout(() => pollDesk({ silent: true }), 1500);
    } catch (error) {
      if (!error.unauthorized) {
        setDeskStatus(errorText(error));
        toast(errorText(error), 'error');
      }
    } finally {
      state.sendLock = false;
      els.deskSend.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ 탭 2 · 에이전트 채팅방 */

  function speakerOf(item) {
    if (item.source === 'pickle') return 'pickle';
    if (item.source === 'agent-room') return 'muse';
    return 'me';
  }

  function isRelayBadge(item) {
    return item.source === 'agent-room' && Number(item.turn_index || 0) >= 2;
  }

  function parseMessage(item) {
    const raw = String(item.message || '');
    const isMeeting = Boolean(item.meeting_id) && Number(item.turn_index || 0) > 0;
    if (!isMeeting) return { meeting: false, topic: '', body: raw.trim() };

    const topic = String(item.topic || '').trim();
    const stripped = raw.replace(/^\s*\[자동 회의\s*\d+\s*\/\s*\d+\]\s*(주제\s*[:：]\s*)?/, '');
    let lines = stripped.split('\n');

    if (Number(item.turn_index) === 1) {
      const bodyLines = lines.filter((line) => line.trim().length);
      if (bodyLines.length && topic && bodyLines[0].trim() === topic) bodyLines.shift();
      return { meeting: true, topic, body: bodyLines.join('\n').trim() };
    }

    if (lines.length && topic && lines[0].trim() === topic) lines = lines.slice(1);
    return { meeting: true, topic, body: lines.join('\n').trim() };
  }

  function splitBlocks(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];

    // 회의 2턴 이후 본문은 "▶ 직전 답변" + (빈 줄) + 지시문 구조로 만들어진다.
    if (/^▶/.test(raw)) {
      const lastGap = raw.lastIndexOf('\n\n');
      if (lastGap > 0) {
        const quote = raw.slice(0, lastGap).trim();
        const rest = raw.slice(lastGap).trim();
        const parts = [{ type: 'quote', text: quote }];
        rest
          .split(/\n\s*\n/)
          .map((chunk) => chunk.trim())
          .filter(Boolean)
          .forEach((chunk) => parts.push({ type: 'para', text: chunk }));
        return parts;
      }
      return [{ type: 'quote', text: raw }];
    }

    return raw
      .split(/\n\s*\n/)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => ({ type: 'para', text: chunk }));
  }

  function buildBubble(item) {
    const parsed = parseMessage(item);
    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    if (parsed.meeting && parsed.topic) {
      const topic = document.createElement('span');
      topic.className = 'topic';
      topic.textContent = parsed.topic;
      bubble.appendChild(topic);
    }

    const blocks = splitBlocks(parsed.body);
    blocks.forEach((block) => {
      const node = document.createElement('span');
      node.className = block.type === 'quote' ? 'quote' : 'para';
      node.textContent = block.text;
      bubble.appendChild(node);
    });

    if (!bubble.childNodes.length) {
      const fallback = document.createElement('span');
      fallback.className = 'para';
      fallback.textContent = parsed.topic || '(내용 없음)';
      bubble.appendChild(fallback);
    }
    return bubble;
  }

  function buildMessage(item) {
    const who = speakerOf(item);
    const article = document.createElement('article');
    article.className = `msg msg--${who}`;
    article.dataset.id = item.id;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = SPEAKERS[who].avatar;

    const wrap = document.createElement('div');
    wrap.className = 'bubble-wrap';

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = SPEAKERS[who].name;
    meta.appendChild(name);

    if (item.meeting_id && item.turn_index) {
      const badge = document.createElement('span');
      badge.className = 'turn-badge';
      badge.textContent = `회의 ${item.turn_index}/${item.max_turns}`;
      meta.appendChild(badge);
    }

    const time = document.createElement('span');
    time.textContent = formatTime(item.created_at);
    meta.appendChild(time);

    wrap.append(meta, buildBubble(item));

    if (item.status === 'pending') {
      const status = document.createElement('div');
      status.className = 'status-line';
      status.append(document.createTextNode('다음 답변을 기다려요'));
      const dots = document.createElement('span');
      dots.className = 'dots';
      dots.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 3; i += 1) dots.appendChild(document.createElement('i'));
      status.appendChild(dots);
      wrap.appendChild(status);
    }

    article.append(avatar, wrap);
    return article;
  }

  function buildRelayBadge(item) {
    const turn = Number(item.turn_index || 0);
    const max = Number(item.max_turns || 0);
    const nextSource = item.source === 'pickle' ? 'agent-room' : 'pickle';
    const nextLabel = nextSource === 'pickle' ? '피클AI' : '메타 뮤즈';
    const finished = Number(item.turns_left || 0) <= 0;

    const badge = document.createElement('div');
    badge.className = 'relay-badge';
    badge.dataset.id = item.id;
    badge.textContent = finished
      ? `🤝 회의 ${turn}/${max} · 마지막 정리 중`
      : `🤝 회의 ${turn}/${max} · ${nextLabel}에게 전달 중`;
    badge.title = badge.textContent;
    return badge;
  }

  function renderChat({ force = false } = {}) {
    const visible = state.feed.filter((item) => !state.hidden.has(item.id));
    const signature = visible.map((item) => `${item.id}:${item.status}`).join('|') + `#${visible.length}`;
    if (!force && signature === state.feedSignature) return;
    state.feedSignature = signature;

    const chat = els.chat;
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120;
    chat.textContent = '';

    if (!visible.length) {
      chat.appendChild(els.chatEmpty);
      els.chatEmpty.classList.remove('hidden');
      els.chatEmpty.textContent = state.feed.length
        ? '정리해서 가린 메시지가 있어요. ↩️ 되돌리기로 다시 볼 수 있습니다.'
        : '아직 대화가 없어요. 아래에서 🤝 자동 회의를 켜고 주제를 적으면 뮤즈와 피클이 번갈아 답합니다.';
      updateRoomTools();
      return;
    }

    visible.forEach((item) => {
      chat.appendChild(isRelayBadge(item) ? buildRelayBadge(item) : buildMessage(item));
    });

    if (nearBottom) chat.scrollTop = chat.scrollHeight;
    updateRoomTools();
  }

  function updateRoomTools() {
    const hiddenCount = state.hidden.size;
    els.roomRestore.classList.toggle('hidden', hiddenCount === 0);
    els.roomRestore.textContent = `↩️ 되돌리기 (${hiddenCount})`;
    els.roomClear.disabled = state.feed.length === 0 || hiddenCount >= state.feed.length;
  }

  async function syncFeed({ silent = true } = {}) {
    if (!state.session) return;
    try {
      const data = await api('/api/agent-chat/feed?limit=200');
      state.feed = Array.isArray(data.items) ? data.items : [];
      const liveIds = new Set(state.feed.map((item) => item.id));
      Array.from(state.hidden).forEach((id) => {
        if (!liveIds.has(id)) state.hidden.delete(id);
      });
      renderChat();
    } catch (error) {
      if (!error.unauthorized && !silent) toast(errorText(error), 'error');
    }
  }

  async function sendRoomMessage() {
    const text = els.roomInput.value.trim();
    if (!text) {
      toast(state.mode === 'meeting' ? '회의 주제를 적어 주세요.' : '질문을 적어 주세요.', 'error');
      els.roomInput.focus();
      return;
    }
    if (state.sendLock) return;
    state.sendLock = true;
    els.roomSend.disabled = true;
    const meeting = state.mode === 'meeting';
    try {
      const body = {
        message: text,
        source: 'web',
        meeting_turns: meeting ? state.turns : 1,
      };
      if (meeting) body.topic = text;
      await api('/api/muse-chat/send', { method: 'POST', body });
      els.roomInput.value = '';
      els.roomInput.style.height = 'auto';
      await syncFeed({ silent: false });
      els.chat.scrollTop = els.chat.scrollHeight;
      toast(meeting ? `자동 회의 ${state.turns}턴을 시작했어요.` : '질문을 보냈어요.');
      setTimeout(() => syncFeed({ silent: true }), 2500);
    } catch (error) {
      if (!error.unauthorized) {
        toast(errorText(error), 'error');
        els.roomSend.disabled = false;
      }
    } finally {
      state.sendLock = false;
      els.roomSend.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ UI 상태 */

  function updateComposerUI() {
    const meeting = state.mode === 'meeting';
    els.turnPills.classList.toggle('hidden', !meeting);
    els.roomSend.textContent = meeting ? '회의 시작' : '보내기';
    els.roomInput.placeholder = meeting
      ? `주제를 한 줄로 적어 주세요 — 자동 회의 ${state.turns}턴이 시작됩니다`
      : '뮤즈에게 1회 질문을 보냅니다. 예) 다음 주 부산 강의 준비물 정리해 줘';
    els.roomHint.textContent = meeting
      ? `🤝 자동 회의 ${state.turns}턴 — 메타 뮤즈(기획·아이디어)와 피클(실행 검토)이 번갈아 답합니다.`
      : '💬 1회 질문 — 메타 뮤즈가 한 번 답하고 끝납니다.';
    $$('.mode', els.modeToggle).forEach((button) => {
      const isActive = button.dataset.mode === state.mode;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
    $$('.pill', els.turnPills).forEach((pill) => {
      const isActive = Number(pill.dataset.turns) === state.turns;
      pill.classList.toggle('is-active', isActive);
      pill.setAttribute('aria-pressed', String(isActive));
    });
  }

  /* ------------------------------------------------------------------ 이벤트 */

  els.logout.addEventListener('click', () => {
    if (window.google?.accounts?.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch {
        /* noop */
      }
    }
    logout();
  });

  els.tabDeskBtn.addEventListener('click', () => switchTab('desk'));
  els.tabRoomBtn.addEventListener('click', () => switchTab('room'));

  els.targetPicker.addEventListener('click', (event) => {
    const button = event.target.closest('.seg');
    if (!button) return;
    state.target = button.dataset.target === 'pickle' ? 'pickle' : 'muse';
    $$('.seg', els.targetPicker).forEach((seg) => {
      const isActive = seg === button;
      seg.classList.toggle('is-active', isActive);
      seg.setAttribute('aria-pressed', String(isActive));
    });
    els.deskInput.placeholder =
      state.target === 'pickle'
        ? '피클에게 1회 지시를 보냅니다. 예) 다음 주 화요일 강의 준비물 챙겨 줘'
        : '뮤즈에게 1회 질문을 보냅니다. 예) 이번 주 강의 준비 체크리스트 정리해 줘';
    els.deskInput.focus({ preventScroll: true });
  });

  els.deskSend.addEventListener('click', sendDeskQuestion);
  els.deskInput.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') sendDeskQuestion();
  });

  els.modeToggle.addEventListener('click', (event) => {
    const button = event.target.closest('.mode');
    if (!button) return;
    state.mode = button.dataset.mode === 'meeting' ? 'meeting' : 'once';
    sessionStorage.setItem(STORE_KEYS.mode, state.mode);
    updateComposerUI();
    els.roomInput.focus({ preventScroll: true });
  });

  els.turnPills.addEventListener('click', (event) => {
    const pill = event.target.closest('.pill');
    if (!pill) return;
    const turns = Number(pill.dataset.turns);
    state.turns = TURN_CHOICES.includes(turns) ? turns : 4;
    sessionStorage.setItem(STORE_KEYS.turns, String(state.turns));
    updateComposerUI();
    els.roomInput.focus({ preventScroll: true });
  });

  els.roomSend.addEventListener('click', sendRoomMessage);

  els.roomInput.addEventListener('input', () => {
    const el = els.roomInput;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  });

  els.roomInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendRoomMessage();
    }
  });

  // 정리 · 되돌리기 — 화면 상태에서만 동작(서버 기록은 그대로)
  els.roomClear.addEventListener('click', () => {
    if (!state.feed.length) return;
    state.feed.forEach((item) => state.hidden.add(item.id));
    renderChat({ force: true });
    toast('화면에서만 정리했어요. 서버 기록은 그대로입니다.');
  });

  els.roomRestore.addEventListener('click', () => {
    state.hidden.clear();
    renderChat({ force: true });
    els.chat.scrollTop = els.chat.scrollHeight;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !state.started) return;
    if (state.tab === 'desk') pollDesk({ silent: true });
    else syncFeed({ silent: true });
  });

  /* ------------------------------------------------------------------ 부팅 */

  function boot() {
    state.session = loadSession();
    initGoogle();
    if (state.session) {
      enterApp().catch(() => showLogin('세션을 확인하지 못했어요. 다시 로그인해 주세요.'));
    } else {
      showLogin();
    }
    updateComposerUI();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

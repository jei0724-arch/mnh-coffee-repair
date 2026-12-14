// 방문 기록: 페이지를 열면 Firestore pageviews 에 1건 남기고, 화면을 떠날 때 머문 시간(초)을 고쳐 씀
// Firebase SDK 없이 REST 로 보내므로 페이지가 무거워지지 않음. 관리자 페이지에서 로그인한 브라우저는 기록하지 않음.
(() => {
  const PROJECT = 'mnh-coffee-repair';
  const KEY = 'AIzaSyACGgXY2fiZtdVg9ebcUsFrSjwK7Yv_sC4';
  const MAX_SEC = 1800; // 탭을 켜 두고 자리를 비운 경우를 막기 위해 한 페이지당 30분까지만 셈

  try {
    if (!/^https?:$/.test(location.protocol) || /^(localhost|127\.)/.test(location.hostname)) return;
    if (localStorage.getItem('mnh-no-track') === '1') return;
    if (navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(navigator.userAgent)) return;
  } catch { return; }

  const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const stored = (store, name) => {
    try {
      let v = store.getItem(name);
      if (!v) { v = rid(); store.setItem(name, v); }
      return v;
    } catch { return rid(); }
  };

  const visitor = stored(localStorage, 'mnh-vid');   // 같은 브라우저 = 같은 방문자
  const session = stored(sessionStorage, 'mnh-sid'); // 같은 탭에서 이어 본 페이지 = 한 번의 방문
  const id = rid();
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/pageviews`;

  let ref = '';
  try {
    const r = document.referrer && new URL(document.referrer);
    if (r && r.hostname !== location.hostname) ref = r.hostname.replace(/^www\./, '');
  } catch {}

  const s = (v) => ({ stringValue: String(v) });
  const created = fetch(`${base}?documentId=${id}&key=${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: {
      v: s(visitor), s: s(session),
      p: s(location.pathname.slice(0, 200)),
      r: s(ref.slice(0, 100)),
      m: { booleanValue: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) },
      t: { timestampValue: new Date().toISOString() },
      dur: { integerValue: '0' },
    } }),
  }).then((res) => res.ok).catch(() => false);

  // 화면이 보이는 동안만 시간을 셈
  let visibleMs = 0;
  let since = document.visibilityState === 'visible' ? Date.now() : 0;
  let sent = 0;

  const send = () => {
    if (since) { visibleMs += Date.now() - since; since = 0; }
    const sec = Math.min(MAX_SEC, Math.round(visibleMs / 1000));
    if (sec <= sent) return;
    sent = sec;
    created.then((ok) => ok && fetch(`${base}/${id}?updateMask.fieldPaths=dur&key=${KEY}`, {
      method: 'PATCH',
      keepalive: true, // 페이지를 닫는 중에도 전송되도록
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { dur: { integerValue: String(sec) } } }),
    }).catch(() => {}));
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send();
    else since = Date.now();
  });
  addEventListener('pagehide', send);
})();

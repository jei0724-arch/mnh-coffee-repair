// 여러 페이지에서 함께 쓰는 함수 모음

// Google Apps Script 웹 앱 URL (apps-script/notify.gs 배포 후 붙여넣기). 비어 있으면 알림을 보내지 않음
const NOTIFY_URL = 'https://script.google.com/macros/s/AKfycbzMZob-8knu4mIQNvNgxR4miHoMkuoAEvTu2w1ppVhNmQCN376gKYt2bJuu6MfRFhKp/exec';

// 사용자가 입력한 값을 innerHTML에 넣기 전에 반드시 거쳐야 함 (XSS 방지)
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// https 주소만 허용 (javascript: 같은 주소 차단)
export function safeUrl(url) {
  return typeof url === 'string' && url.startsWith('https://') ? escapeHtml(url) : '';
}

// 01012345678, 010-1234-5678 → 010-1234-5678
export function formatPhone(phone) {
  const d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('02') && (d.length === 9 || d.length === 10)) return `02-${d.slice(2, -4)}-${d.slice(-4)}`;
  if (d.length === 10 || d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, -4)}-${d.slice(-4)}`;
  return d;
}

// 새 접수/문의 알림. 개인정보는 보내지 않고 종류만 전달하며, 실패해도 접수에는 영향 없음
export function notify(type) {
  if (!NOTIFY_URL) return;
  fetch(NOTIFY_URL, { method: 'POST', mode: 'no-cors', keepalive: true, body: new URLSearchParams({ type }) })
    .catch((err) => console.warn('알림 전송 실패', err));
}

// 접수 상태 배지 색
export function statusClass(status) {
  if (status === '처리중') return 'bg-copper text-ink';
  if (status === '완료') return 'bg-forest text-white';
  return 'bg-taupe text-white';
}

// 접수 조회용 키: 이름+연락처의 해시. 조회용 문서에는 이름·연락처·증상을 저장하지 않음
export async function lookupKey(name, phone) {
  const text = `${String(name ?? '').trim()}|${String(phone ?? '').replace(/\D/g, '')}`;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

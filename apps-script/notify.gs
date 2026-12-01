/**
 * 새 접수/문의 이메일 알림 (무료, Google Apps Script)
 *
 * 설치 방법 (jei0724@ 구글 계정으로 로그인한 상태에서 진행)
 *  1. https://script.google.com → "새 프로젝트"
 *  2. 이 파일 내용을 전부 붙여넣고 저장
 *  3. 상단 함수 선택에서 testMail → "실행" → 권한 허용 → 테스트 메일 도착 확인
 *  4. "배포" → "새 배포" → 유형 "웹 앱"
 *       실행 사용자: 나 / 액세스 권한: 모든 사용자
 *  5. 발급된 웹 앱 URL(.../exec)을 utils.js 의 NOTIFY_URL 에 붙여넣기
 *
 * 알림은 이 스크립트를 배포한 계정의 메일로 전송됩니다.
 */

const LABELS = { repair: '수리 접수', inquiry: '문의' };
const ADMIN_URL = 'https://mnh-coffee-repair.vercel.app/admin.html';
const MAX_PER_HOUR = 20; // 장난/스팸 호출로 메일이 폭주하는 것을 방지

function doPost(e) {
  const label = LABELS[e && e.parameter && e.parameter.type];
  if (label && underLimit()) sendMail('[M&H] 새 ' + label + '가 들어왔습니다');
  return ContentService.createTextOutput('ok');
}

function underLimit() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const key = 'count_' + Math.floor(Date.now() / 3600000);
    const count = Number(cache.get(key) || 0);
    if (count >= MAX_PER_HOUR) return false;
    cache.put(key, String(count + 1), 3600);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function sendMail(subject) {
  MailApp.sendEmail(
    Session.getEffectiveUser().getEmail(),
    subject,
    '관리자 페이지에서 내용을 확인해 주세요.\n' + ADMIN_URL
  );
}

function testMail() {
  sendMail('[M&H] 알림 테스트');
}

// /case-detail.html?id=... : 수리 사례 상세. 검색엔진이 바로 읽을 수 있도록 제목·내용·사진을 서버에서 채워 보냄
// 머리글과 바닥글을 고칠 때는 다른 .html 페이지와 함께 맞출 것
const { SITE, fetchCases, caseUrl } = require('./_cases.js');

const CATEGORY = { home: '가정용 전자동 머신', commercial: '상업용 그룹헤드 머신', capsule: '캡슐 커피머신' };

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const photoUrl = (url) => (url.startsWith('https://') ? url : '');
// '브레빌870' → '브레빌 870', 끝의 마침표 제거
const cleanTitle = (title) => title.replace(/([가-힣])(\d{3})/g, '$1 $2').replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
const koDate = (iso, options) => (iso ? new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', ...options }) : '');

// 같은 모델 번호(870 등)가 먼저, 그다음 같은 브랜드
function relatedCases(current, cases) {
  const model = current.title.match(/\d{3}/)?.[0];
  const brand = current.title.match(/브레빌|유라|드롱기|바라짜|가찌아|밀레|밀리타|세코|필립스/)?.[0];
  const score = (c) => (model && c.title.includes(model) ? 2 : 0) + (brand && c.title.includes(brand) ? 1 : 0);
  return cases.filter((c) => c.id !== current.id && score(c)).sort((a, b) => score(b) - score(a)).slice(0, 5);
}

function guideLink(title) {
  if (/870/.test(title)) return '<a href="/breville-870-repair.html" class="font-bold border-b-2 border-copper pb-1">브레빌 870 수리 안내 →</a>';
  if (/유라|jura/i.test(title)) return '<a href="/jura-cleaning.html" class="font-bold border-b-2 border-copper pb-1">유라 커피머신 분해세척 안내 →</a>';
  return '<a href="/request.html" class="font-bold border-b-2 border-copper pb-1">수리 접수하기 →</a>';
}

function renderCase(c, cases) {
  const name = cleanTitle(c.title) || '커피머신 수리 사례';
  const month = koDate(c.createdAt, { year: 'numeric', month: 'long' });
  const title = `${name}${month && ` (${month})`} - 엠엔에이치 커피머신 수리`; // 제목이 같은 사례가 있어 시기를 붙여 구분
  const summary = `${name}. ${c.description.replace(/\s+/g, ' ')}`.slice(0, 150);
  const before = photoUrl(c.beforeURL);
  const after = photoUrl(c.afterURL);
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: '홈', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: '수리 사례', item: `${SITE}/gallery.html` },
      { '@type': 'ListItem', position: 3, name, item: caseUrl(c.id) },
    ],
  };
  const head = `<title>${esc(title)}</title>
<meta name="description" content="${esc(summary)}">
<link rel="canonical" href="${esc(caseUrl(c.id))}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(summary)}">
<meta property="og:url" content="${esc(caseUrl(c.id))}">
<meta property="og:locale" content="ko_KR">
<meta property="og:image" content="${esc(after || before || `${SITE}/logo-web.png`)}">
<script type="application/ld+json">${JSON.stringify(breadcrumb).replace(/</g, '\\u003c')}</script>`;

  const photo = (url, label, border) => `
    <div class="bg-ivory border ${border} rounded aspect-[3/4] flex items-center justify-center text-gray-400 text-sm overflow-hidden">${url
      ? `<img src="${esc(url)}" alt="${esc(name)} - ${label}" width="1200" height="1600" class="case-photo w-full h-full object-cover">`
      : `${label} 사진`}</div>`;
  const related = relatedCases(c, cases);

  const main = `<main class="max-w-4xl mx-auto px-6 py-14">
  <a href="gallery.html" class="text-sm text-gray-500 hover:text-gray-700">← 목록으로</a>

  <div class="mt-6">
    <span class="text-xs text-gray-500">${esc(CATEGORY[c.category] || c.category)}</span>
    <h1 class="text-2xl font-extrabold mt-1">${esc(name)}</h1>
    <p class="text-sm text-gray-500 mt-1">${koDate(c.createdAt)}</p>
  </div>

  <div class="grid md:grid-cols-2 gap-4 mt-8">${photo(before, '수리 전', 'border-ink/20')}${photo(after, '수리 후', 'border-copper')}
  </div>

  <div class="bg-white rounded border border-gray-100 p-6 mt-8">
    <h2 class="font-bold mb-3">수리 내용</h2>
    <p class="text-sm text-gray-600 leading-relaxed whitespace-pre-line">${esc(c.description)}</p>
  </div>

  <p class="mt-8 text-sm">${guideLink(c.title)}</p>${related.length ? `

  <h2 class="font-bold mt-12 mb-3">비슷한 수리 사례</h2>
  <ul class="bg-white rounded border border-gray-100 divide-y divide-gray-200 text-sm">${related.map((r) => `
    <li><a href="case-detail.html?id=${encodeURIComponent(r.id)}" class="block px-6 py-4 hover:underline">${esc(cleanTitle(r.title))}</a></li>`).join('')}
  </ul>` : ''}
</main>`;
  return page(head, main);
}

function renderMessage(title, text) {
  return page(`<title>${title} - 엠엔에이치</title>
<meta name="robots" content="noindex">`, `<main class="max-w-4xl mx-auto px-6 py-14">
  <a href="gallery.html" class="text-sm text-gray-500 hover:text-gray-700">← 목록으로</a>
  <h1 class="text-2xl font-extrabold mt-6">${title}</h1>
  <p class="text-sm text-gray-500 mt-3">${text}</p>
</main>`);
}

module.exports = async (req, res) => {
  const id = String(req.query.id ?? '');
  if (!id) return res.redirect(307, '/gallery.html');

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  let cases;
  try {
    cases = await fetchCases();
  } catch (err) {
    console.error('사례를 읽지 못함', err);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '300');
    return res.status(503).send(renderMessage('사례를 불러오지 못했습니다', '잠시 뒤 다시 열어 주세요.'));
  }
  // 관리자가 고치거나 새로 올린 내용은 5분 안에 반영됨
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
  const found = cases.find((c) => c.id === id);
  if (!found) return res.status(404).send(renderMessage('사례를 찾을 수 없습니다', '삭제되었거나 주소가 잘못된 사례입니다.'));
  return res.status(200).send(renderCase(found, cases));
};

const page = (head, main) => `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#141210">
${head}
<script src="visit.js" defer></script>
<link rel="stylesheet" href="theme.css">
<link rel="stylesheet" href="tw.css">
<link rel="icon" href="logo-icon.svg" type="image/svg+xml">
</head>
<body>

<header class="bg-ink text-white sticky top-0 z-20">
  <div class="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
    <a href="index.html" class="flex items-center gap-2.5">
      <img src="logo-icon.svg" alt="M&amp;H 로고" width="40" height="40" class="w-10 h-10 rounded border border-copper/60">
      <span class="leading-tight">
        <span class="block font-bold">엠엔에이치</span>
        <span class="block text-[11px] text-white/60">커피 머신 전문 수리</span>
      </span>
    </a>
    <nav class="hidden md:flex items-center gap-8 text-sm text-white/80">
      <a href="gallery.html" class="text-white font-semibold">수리 사례</a>
      <a href="track.html" class="hover:text-white">접수 조회</a>
      <a href="contact.html" class="hover:text-white">문의하기</a>
    </nav>
    <div class="flex items-center gap-2">
      <a href="request.html" class="btn-copper text-sm font-bold px-3.5 sm:px-5 py-2.5 rounded whitespace-nowrap">수리 접수하기</a>
      <button id="mobileMenuBtn" aria-expanded="false" aria-controls="mobileMenu" class="md:hidden w-10 h-10 -mr-2 flex items-center justify-center text-white" aria-label="메뉴 열기">
        <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
      </button>
    </div>
  </div>
  <div id="mobileMenu" class="hidden md:hidden bg-ink px-6 py-4 space-y-1 text-sm">
    <a href="gallery.html" class="block py-2 text-white font-semibold">수리 사례</a>
    <a href="track.html" class="block py-2 text-white/80">접수 조회</a>
    <a href="contact.html" class="block py-2 text-white/80">문의하기</a>
  </div>
</header>
<script>
  document.getElementById('mobileMenuBtn')?.addEventListener('click', () => {
    const open = !document.getElementById('mobileMenu').classList.toggle('hidden');
    document.getElementById('mobileMenuBtn').setAttribute('aria-expanded', String(open));
  });
</script>

${main}

<!-- 업체 정보 -->
<section class="bg-ink text-white">
  <div class="max-w-6xl mx-auto px-6 py-12 grid md:grid-cols-3 gap-8 text-sm">
    <div><span class="block text-copper text-xs mb-2">주소</span>경기도 평택시 진위면 가곡4길 9-99 1층 101호<span class="flex gap-3 mt-3 text-xs"><a href="https://map.naver.com/p/search/%EA%B2%BD%EA%B8%B0%EB%8F%84%20%ED%8F%89%ED%83%9D%EC%8B%9C%20%EC%A7%84%EC%9C%84%EB%A9%B4%20%EA%B0%80%EA%B3%A14%EA%B8%B8%209-99" target="_blank" rel="noopener" class="border-b border-copper pb-0.5 hover:text-copper-light">네이버 지도</a><a href="https://map.kakao.com/link/search/%EA%B2%BD%EA%B8%B0%EB%8F%84%20%ED%8F%89%ED%83%9D%EC%8B%9C%20%EC%A7%84%EC%9C%84%EB%A9%B4%20%EA%B0%80%EA%B3%A14%EA%B8%B8%209-99" target="_blank" rel="noopener" class="border-b border-copper pb-0.5 hover:text-copper-light">카카오맵</a></span></div>
    <div><span class="block text-copper text-xs mb-2">영업시간</span>매일 09:00 - 18:00 (예약 후 방문 가능)</div>
    <div><span class="block text-copper text-xs mb-2">전화 문의</span><a href="tel:010-9996-6388">010-9996-6388</a></div>
  </div>
</section>

<footer class="text-center text-xs text-gray-500 px-6 pt-8 pb-28 md:pb-10 space-y-2">
  <p>상호 엠엔에이치(M&amp;H) · 대표전화 <a href="tel:010-9996-6388" class="underline">010-9996-6388</a></p>
  <p><a href="/breville-870-repair.html" class="underline">브레빌 870 수리</a> · <a href="/jura-cleaning.html" class="underline">유라 커피머신 분해세척</a> · <a href="/gallery.html" class="underline">수리 사례</a></p>
  <p>© 2026 M&amp;H Coffee Repair. All rights reserved. · <a href="https://blog.naver.com/jei0724" target="_blank" rel="noopener" class="underline">블로그</a> · <a href="privacy.html" class="underline">개인정보처리방침</a></p>
</footer>

<a href="https://pf.kakao.com/_bAWln/chat" target="_blank" rel="noopener" aria-label="카카오톡 채널 상담하기" class="fixed bottom-6 right-6 z-50 flex items-center gap-2 bg-[#FEE500] text-[#3c1e1e] font-bold pl-3 pr-4 py-3 rounded-full shadow-lg hover:brightness-95 transition">
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M12 3.5C6.98 3.5 3 6.79 3 10.86c0 2.62 1.67 4.92 4.19 6.24-.18.68-.68 2.51-.78 2.9-.12.48.18.47.38.34.15-.1 2.42-1.65 3.41-2.32.58.08 1.18.12 1.8.12 5.02 0 9-3.29 9-7.36S17.02 3.5 12 3.5Z" fill="#3c1e1e"/></svg>
  <span class="text-sm">카톡 상담</span>
</a>

</body>
</html>
`;

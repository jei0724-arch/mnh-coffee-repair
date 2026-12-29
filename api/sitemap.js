// /sitemap.xml: 고정 페이지 + 수리 사례 전체. 사례를 등록하거나 지우면 자동으로 반영됨
const { SITE, fetchCases, caseUrl } = require('./_cases.js');

const PAGES = ['/', '/breville-870-repair.html', '/jura-cleaning.html', '/gallery.html', '/request.html', '/contact.html', '/track.html'];

module.exports = async (req, res) => {
  let cases = [];
  let cache = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400';
  try {
    cases = await fetchCases();
  } catch (err) {
    console.error('사이트맵: 사례를 읽지 못함', err);
    cache = 'no-store'; // 고정 페이지만 담긴 사이트맵이 캐시에 남지 않도록
  }
  const urls = [
    ...PAGES.map((path) => `  <url><loc>${SITE}${path}</loc></url>`),
    ...cases.map((c) => `  <url><loc>${caseUrl(c.id)}</loc>${c.updatedAt ? `<lastmod>${c.updatedAt.slice(0, 10)}</lastmod>` : ''}</url>`),
  ];
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`);
};

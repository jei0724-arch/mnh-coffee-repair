// 수리 사례(Firestore cases)를 서버에서 읽는 공통 함수. 파일 이름이 _ 로 시작하면 Vercel 이 주소로 공개하지 않음
const SITE = 'https://www.mnhcoffee.com';
const CASES_URL = 'https://firestore.googleapis.com/v1/projects/mnh-coffee-repair/databases/(default)/documents/cases';

async function fetchCases() {
  const cases = [];
  let pageToken = '';
  do {
    const res = await fetch(`${CASES_URL}?pageSize=300${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = await res.json();
    for (const { name, fields = {}, updateTime } of data.documents || []) {
      const text = (key) => String(fields[key]?.stringValue ?? '').trim();
      cases.push({
        id: name.split('/').pop(),
        title: text('title'),
        category: text('category'),
        description: text('description'),
        beforeURL: text('beforeURL'),
        afterURL: text('afterURL'),
        createdAt: fields.createdAt?.timestampValue || '',
        updatedAt: updateTime || '',
      });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return cases.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // 최신순
}

const caseUrl = (id) => `${SITE}/case-detail.html?id=${encodeURIComponent(id)}`;

module.exports = { SITE, fetchCases, caseUrl };

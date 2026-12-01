// 엑셀에서 복사한 단가표·재고표를 부품 목록으로 바꾸는 함수 (화면·DB와 무관)
// ⚠️ 저장소가 공개 상태이므로 실제 단가·재고 데이터는 코드에 넣지 않는다

const ITEM_NO = /^SP\d{7}$/;
const PLM_STATUS = /^\d{2}_/;
const PRICE = /^KRW\s*[\d,]+(\.\d+)?$/i;
const COUNT = /^-?[\d,]+$/;

const toNumber = (text) => Math.round(Number(String(text).replace(/[^\d.-]/g, '')));

// 한 줄을 읽어 단가 행 또는 재고 행으로 구분. 품번(SP+7자리)으로 시작하지 않으면 null
export function parseLine(line) {
  // 엑셀 복사는 탭, 메신저 등을 거치면 공백 여러 칸
  const cells = line.trim().split(/\t|\s{2,}/).map((c) => c.trim()).filter(Boolean);
  const [n, s, ...rest] = cells;
  if (!ITEM_NO.test(n || '') || !s) return null;
  if (s === '#N/A') return { type: 'skip', n };

  const hasPriceMark = rest.some((c) => PRICE.test(c) || PLM_STATUS.test(c));
  const firstCount = rest.findIndex((c, i) => i > 0 && COUNT.test(c));

  if (!hasPriceMark && firstCount > 0) {
    return { type: 'stock', n, s, d: rest.slice(0, firstCount).join(' '), q: toNumber(rest[firstCount]) };
  }

  const end = rest.findIndex((c) => ITEM_NO.test(c) || PLM_STATUS.test(c) || PRICE.test(c));
  const tail = end < 0 ? [] : rest.slice(end);
  const prices = tail.filter((c) => PRICE.test(c)).map(toNumber);
  return {
    type: 'price', n, s,
    d: (end < 0 ? rest : rest.slice(0, end)).join(' '),
    sub: tail.find((c) => ITEM_NO.test(c)) || '',
    st: tail.find((c) => PLM_STATUS.test(c)) || '',
    w: prices[0] ?? null,
    r: prices[1] ?? null,
  };
}

export function parseText(text) {
  const prices = new Map();
  const stocks = new Map();
  let skipped = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = parseLine(line);
    if (!row || row.type === 'skip') { skipped++; continue; }
    const { type, ...data } = row;
    (type === 'price' ? prices : stocks).set(data.n, data);
  }
  return { prices, stocks, skipped };
}

// 기존 목록에 새 데이터를 합침.
// 단가 행: 해당 품번만 갱신. 재고 행: 전체 재고표로 보고, 목록에 없는 품번의 재고는 비움
export function mergeParts(current, { prices, stocks }) {
  const map = new Map(current.map((p) => [p.n, { ...p }]));
  const get = (n) => {
    if (!map.has(n)) map.set(n, { n, s: '', d: '', sub: '', st: '', w: null, r: null, q: null });
    return map.get(n);
  };
  for (const row of prices.values()) Object.assign(get(row.n), row);
  if (stocks.size) {
    for (const part of map.values()) part.q = null;
    for (const row of stocks.values()) {
      const part = get(row.n);
      part.q = row.q;
      part.s ||= row.s;
      part.d ||= row.d;
    }
  }
  return [...map.values()].sort((a, b) => a.s.localeCompare(b.s, 'en', { numeric: true }));
}

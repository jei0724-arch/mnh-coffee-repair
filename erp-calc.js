// 재고·정산 계산 함수 모음 (화면·DB와 무관)

export const MARKUP = 1.3;   // 부품 청구가 = 소비자가 + 30%
export const VAT_RATE = 0.1; // 부가세 별도

export const chargePrice = (retail) => retail == null ? null : Math.round(retail * MARKUP);
export const withVat = (amount) => amount + Math.round(amount * VAT_RATE);

const num = (v) => Number(v) || 0;

// 정산 1건의 금액. items: [{ price(청구단가), w(매입단가), qty }]
export function settlementTotals({ items = [], labor = 0, travel = 0, partnerAmount = 0, received = 0, cardFee = 0 }) {
  const parts = items.reduce((a, c) => a + num(c.price) * num(c.qty), 0);
  const cost = items.reduce((a, c) => a + num(c.w) * num(c.qty), 0);
  const supply = parts + num(labor) + num(travel);
  const total = withVat(supply);
  return {
    parts, cost, supply,
    vat: total - supply,
    total,
    unpaid: total - num(received),
    fee: num(cardFee),
    profit: supply - cost - num(partnerAmount) - num(cardFee), // 부가세 제외, 카드 수수료도 비용
  };
}

// 정산에서 차감할 매장 재고를 품번별로 합산
export function stockUsage(items = []) {
  const map = new Map();
  for (const c of items) {
    if (!c.deduct || !c.n) continue;
    const row = map.get(c.n) || { n: c.n, s: c.s, d: c.d, qty: 0 };
    row.qty += num(c.qty);
    map.set(c.n, row);
  }
  return [...map.values()];
}

// 이전 차감분 → 새 차감분으로 바꿀 때 재고에 더할 값 (+는 되돌림, -는 추가 차감)
export function stockDiff(before = [], after = []) {
  const map = new Map();
  const add = (row, sign) => {
    const cur = map.get(row.n) || { n: row.n, s: row.s, d: row.d, delta: 0 };
    cur.delta += sign * num(row.qty);
    map.set(row.n, cur);
  };
  before.forEach((row) => add(row, 1));
  after.forEach((row) => add(row, -1));
  return [...map.values()].filter((row) => row.delta !== 0);
}

// 월별 현황. settlements는 date(YYYY-MM-DD), orders는 month(YYYY-MM)·total(부가세 별도)
export function monthSummary(month, settlements, orders) {
  const sum = { count: 0, supply: 0, vat: 0, total: 0, cost: 0, partner: 0, fee: 0, profit: 0, unpaid: 0, purchase: 0 };
  for (const s of settlements) {
    if (!String(s.date).startsWith(month)) continue;
    const t = settlementTotals(s);
    sum.count += 1;
    for (const key of ['supply', 'vat', 'total', 'cost', 'fee', 'profit', 'unpaid']) sum[key] += t[key];
    sum.partner += num(s.partnerAmount);
  }
  for (const o of orders) {
    if (o.status !== '취소' && o.month === month) sum.purchase += withVat(num(o.total));
  }
  return sum;
}

// 카메라는 가끔 잘못 읽으므로, 같은 값이 연속으로 times번 나와야 인정
export function stableReader(times = 3) {
  let last = '';
  let count = 0;
  return (text) => {
    count = text === last ? count + 1 : 1;
    last = text;
    return count >= times;
  };
}

// 라벨에 부품 번호와 상품 바코드가 함께 있으므로, 목록에 있는 번호를 먼저 인정한다.
// 모르는 번호는 한참(unknownTimes번) 읽혀도 아는 번호가 안 나올 때만 인정
export function barcodeAcceptor(isKnown, knownTimes = 3, unknownTimes = 20) {
  const known = stableReader(knownTimes);
  const unknown = stableReader(unknownTimes);
  return (text) => isKnown(text) ? known(text) : unknown(text);
}

export function toCsv(rows) {
  // = + - @ 로 시작하는 글자는 엑셀이 수식으로 실행하므로 앞에 ' 를 붙임 (숫자는 그대로)
  const cell = (v) => {
    const text = typeof v === 'number' ? String(v) : String(v ?? '').replace(/^([=+\-@])/, "'$1");
    return `"${text.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

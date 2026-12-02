// 은행 입금·출금 문자를 읽어 정산 건과 맞춰 보는 함수 (화면·DB와 무관)
import { settlementTotals, withVat } from "./erp-calc.js";

const AMOUNT = /(\d{1,3}(?:,\d{3})+|\d+)\s*원/;

// 문자 여러 건이 붙어 있으면 한 건씩 나눔
function splitMessages(text) {
  const out = [];
  for (const block of String(text).replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const money = lines.filter((l) => /(입금|출금)/.test(l) && AMOUNT.test(l));
    if (money.length > 1) out.push(...money);
    else out.push(lines.join(' '));
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');

function parseDate(s, now) {
  let m = s.match(/(?:(\d{4})\s*[\/.\-]\s*)?(\d{1,2})\s*[\/.\-]\s*(\d{1,2})(?!\d)/) || s.match(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (!m) return { date: '', rest: s };
  let year = m[1] ? Number(m[1]) : now.getFullYear();
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { date: '', rest: s };
  // 연도 없는 문자가 오늘보다 한참 미래 날짜면 작년 것 (12월 문자를 1월에 읽는 경우)
  if (!m[1] && new Date(year, month - 1, day) - now > 2 * 86400000) year -= 1;
  return { date: `${year}-${pad(month)}-${pad(day)}`, rest: s.replace(m[0], ' ') };
}

// 문자 한 건 → { kind: 'in'|'out', amount, date, time, name, raw } 읽지 못하면 null
export function parseOne(raw, now = new Date()) {
  let s = raw.replace(/\[?Web발신\]?/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  const inAt = s.indexOf('입금');
  const outAt = s.indexOf('출금');
  if (inAt < 0 && outAt < 0) return null;
  const kind = outAt >= 0 && (inAt < 0 || outAt < inAt) ? 'out' : 'in';

  s = s.replace(/잔액\s*:?\s*[\d,]+\s*원?/g, ' ');
  const am = s.match(AMOUNT);
  const amount = am ? Number(am[1].replace(/,/g, '')) : 0;
  if (!amount) return null;
  s = s.replace(am[0], ' ');

  s = s.replace(/[\d*Xx]+(?:-[\d*Xx]+){2,}/g, ' '); // 계좌번호(날짜로 오인 방지)
  const tm = s.match(/(\d{1,2}):(\d{2})(?::\d{2})?/);
  if (tm) s = s.replace(tm[0], ' ');
  const { date, rest } = parseDate(s, now);

  const name = rest
    .replace(/IBK\s*기업\s*은행|기업\s*은행|IBK/g, ' ')
    .replace(/입금|출금|금액|잔액|계좌|\*+\d*|\d[\d,.:\-\/]*/g, ' ')
    .replace(/[:：,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { kind, amount, date, time: tm ? `${pad(tm[1])}:${tm[2]}` : '', name, raw: raw.trim(), key: `${date}|${tm ? `${pad(tm[1])}:${tm[2]}` : ''}|${kind}|${amount}|${name}` };
}

export function parseBankSms(text, now = new Date()) {
  const ok = [];
  const failed = [];
  const seen = new Set();
  for (const raw of splitMessages(text)) {
    const item = parseOne(raw, now);
    if (!item || !item.date) { failed.push(raw); continue; }
    if (seen.has(item.key)) continue; // 같은 문자를 두 번 붙여넣은 경우
    seen.add(item.key);
    ok.push(item);
  }
  return { ok, failed };
}

// ── 정산 건과 맞추기 ──
const normName = (v) => String(v || '').replace(/\s+|\(주\)|주식회사|㈜/g, '').toLowerCase();
const digits = (v) => String(v || '').replace(/\D/g, '');
export const CARD_FEE_MAX = 0.05; // 카드 수수료로 볼 수 있는 최대 비율 (5%)
export const CARD_FEE_MIN = 0.002;

// 고객이 예전에 입금할 때 쓴 이름도 같은 고객의 이름으로 봄
export function payerNames(settlement, all) {
  const names = [settlement.customerName];
  const phone = digits(settlement.phone);
  for (const s of all) {
    const same = (phone.length >= 9 && digits(s.phone) === phone) || s.customerName === settlement.customerName;
    if (!same) continue;
    for (const p of s.payments || []) if (p.payer) names.push(p.payer);
  }
  return names.map(normName).filter((n) => n.length >= 2);
}

export function nameMatches(depositName, names) {
  const d = normName(depositName);
  return d.length >= 2 && names.some((n) => n === d || n.includes(d) || d.includes(n));
}

export function alreadyRecorded(item, settlements, orders = []) {
  return settlements.some((s) => (s.payments || []).some((p) => p.key === item.key))
    || settlements.some((s) => s.partnerSmsKey === item.key)
    || orders.some((o) => o.smsKey === item.key);
}

// 입금 1건의 후보. kind: exact(금액 일치) / card(수수료만큼 적게 입금) / partial(일부 입금, 이름 일치)
export function matchIncoming(item, settlements) {
  const list = [];
  for (const s of settlements) {
    const unpaid = settlementTotals(s).unpaid;
    if (unpaid <= 0) continue;
    const named = nameMatches(item.name, payerNames(s, settlements));
    if (item.amount === unpaid) {
      list.push({ settlement: s, kind: 'exact', fee: 0, named, score: named ? 100 : 80 });
    } else if (item.amount < unpaid) {
      const fee = unpaid - item.amount;
      const ratio = fee / unpaid;
      if (ratio >= CARD_FEE_MIN && ratio <= CARD_FEE_MAX) list.push({ settlement: s, kind: 'card', fee, named, score: named ? 70 : 50 });
      else if (named) list.push({ settlement: s, kind: 'partial', fee: 0, named, score: 60 });
    }
  }
  return list.sort((a, b) => b.score - a.score || String(a.settlement.date).localeCompare(String(b.settlement.date)));
}

// 자동으로 처리 체크해 둘 만큼 확실한가: 금액이 일치하고, 이름이 맞거나 금액이 같은 건이 하나뿐일 때
export function isConfident(cands) {
  const top = cands[0];
  if (!top || top.kind !== 'exact') return false;
  const exact = cands.filter((c) => c.kind === 'exact');
  return top.named ? exact.filter((c) => c.named).length === 1 : exact.length === 1;
}

// 출금 1건의 후보: 공급사 발주(부가세 포함 금액 일치), 기사·협력업체 분배(금액 일치)
export function matchOutgoing(item, settlements, orders) {
  const list = [];
  for (const o of orders) {
    if (o.status === '취소' || o.paid) continue;
    if (withVat(Number(o.total) || 0) === item.amount) list.push({ type: 'supplier', order: o, score: 80 });
  }
  for (const s of settlements) {
    if (!(s.partnerAmount > 0) || s.partnerPaid || s.partnerAmount !== item.amount) continue;
    const named = nameMatches(item.name, [normName(s.partnerName)].filter((n) => n.length >= 2));
    list.push({ type: 'partner', settlement: s, named, score: named ? 100 : 70 });
  }
  return list.sort((a, b) => b.score - a.score);
}

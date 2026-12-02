// 관리자 > 정산(수리 청구·입금·분배)과 매출 현황
import { db } from "./firebase-config.js";
import { escapeHtml } from "./utils.js";
import { searchParts, getPart } from "./admin-parts.js";
import { isTracked, stockQty } from "./admin-stock.js";
import { startBarcodes, stopBarcodes, barcodeInput } from "./admin-barcode.js";
import { parseBankSms, matchIncoming, matchOutgoing, isConfident, alreadyRecorded } from "./bank-sms.js";
import { chargePrice, withVat, settlementTotals, stockUsage, stockDiff, monthSummary } from "./erp-calc.js";
import { $, won, today, showMessage, errorText, moveStock, downloadCsvFile } from "./erp-common.js";
import { collection, query, orderBy, onSnapshot, doc, updateDoc, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const SHOP = '상호 엠엔에이치(M&H) · 경기도 평택시 진위면 가곡4길 9-99 1층 101호 · 010-9996-6388';
const FIELDS = ['date', 'customerName', 'phone', 'title', 'labor', 'travel', 'received', 'partnerName', 'partnerAmount', 'memo'];
const NUMBER_FIELDS = ['labor', 'travel', 'received', 'partnerAmount'];

let repairs = [];
let settlements = [];
let orders = [];
let items = [];      // 작성 중인 정산의 부품 [{ n, s, d, w, r, price, qty, deduct }]
let editingId = null;
let repairId = '';
let partnerPaid = false;
let editingCardFee = 0; // 문자로 기록된 카드 수수료: 수정해도 유지
let unsubscribes = [];

const form = () => $('settleForm');
const amount = (v) => Math.max(0, Math.round(Number(v)) || 0);

function formData() {
  const data = {};
  for (const key of FIELDS) {
    const value = form().elements[key].value;
    data[key] = NUMBER_FIELDS.includes(key) ? amount(value) : value.trim();
  }
  return { ...data, items: items.map((c) => ({ ...c })), repairId, cardFee: editingCardFee };
}

// ── 작성 화면 ──
function renderTotals() {
  const data = formData();
  const t = settlementTotals(data);
  const box = (label, value) => `<div class="border border-gray-100 rounded p-3"><div class="text-xs text-gray-400">${label}</div><div class="text-lg font-bold mt-1">${won(value)}</div></div>`;
  $('settleTotals').innerHTML = box('부품', t.parts) + box('공급가액 (부품+공임+출장)', t.supply) + box('부가세 10%', t.vat)
    + box('청구 합계', t.total) + box('미수금', t.unpaid) + box('예상 이익 (부가세 제외)', t.profit);
}

function renderItems() {
  $('settleItemsWrap').classList.toggle('hidden', !items.length);
  $('settleItems').innerHTML = items.map((c, i) => {
    const have = stockQty(c.n);
    return `<tr>
    <td data-label="부품" class="px-3 py-2"><div><div class="font-semibold">${escapeHtml(c.s)}</div><div class="text-xs text-gray-400">${escapeHtml(c.d)}</div></div></td>
    <td data-label="청구 단가" class="px-3 py-2"><input type="number" min="0" step="1" value="${Number(c.price)}" data-i="${i}" data-key="price" class="itemInput w-28 border border-gray-200 rounded px-2 py-1 text-sm"></td>
    <td data-label="수량" class="px-3 py-2"><input type="number" min="1" step="1" value="${Number(c.qty)}" data-i="${i}" data-key="qty" class="itemInput w-20 border border-gray-200 rounded px-2 py-1 text-sm"></td>
    <td data-label="재고 차감" class="px-3 py-2"><label class="text-xs flex items-center gap-1.5"><input type="checkbox" data-i="${i}" class="itemDeduct" ${c.deduct ? 'checked' : ''}> ${have == null ? '재고 관리 안 함' : `보유 ${Number(have)}`}</label></td>
    <td data-label="" class="px-3 py-2"><button type="button" data-i="${i}" class="itemRemove text-xs text-red-500 hover:underline">빼기</button></td>
  </tr>`;
  }).join('');
  renderTotals();
}

function renderPartSearch() {
  $('settlePartResults').innerHTML = searchParts($('settlePartSearch').value, 10).map((p) => `<button type="button" data-n="${escapeHtml(p.n)}" class="block w-full text-left text-xs px-3 py-2 hover:bg-ivory border-b border-gray-100"><b>${escapeHtml(p.s)}</b> ${escapeHtml(p.d)} · 청구가 ${won(chargePrice(p.r))}</button>`).join('');
}

function addItem(n) {
  const p = getPart(n);
  if (!p) return;
  const item = items.find((c) => c.n === n);
  if (item) item.qty += 1;
  else items.push({ n: p.n, s: p.s, d: p.d, w: p.w ?? 0, r: p.r ?? 0, price: chargePrice(p.r) ?? 0, qty: 1, deduct: isTracked(p.n) });
  $('settlePartSearch').value = '';
  renderPartSearch();
  renderItems();
  showMessage('settleMessage', p.r == null ? `${p.s}: 소비자가가 없어 청구 단가를 직접 입력해 주세요.` : '');
}

// 바코드: 같은 부품을 다시 찍으면 수량이 늘어남
const barcode = barcodeInput(
  { search: 'settlePartSearch', scan: 'barcodeScanBtn', close: 'cameraCloseBtn', box: 'cameraBox', view: 'cameraView', message: 'barcodeMessage', undo: 'barcodeUndoBtn' },
  {
    onCode: () => renderPartSearch(),
    addPart(part) {
      addItem(part.n);
      return { text: `${part.s} 추가했습니다. 수량 ${items.find((c) => c.n === part.n).qty}`, added: true };
    },
  },
);

function resetForm() {
  barcode.reset();
  editingId = null;
  repairId = '';
  partnerPaid = false;
  editingCardFee = 0;
  items = [];
  form().reset();
  form().elements.date.value = today();
  $('settleFormTitle').textContent = '새 정산 작성';
  $('settleRepair').value = '';
  renderPartSearch();
  renderItems();
}

function edit(id) {
  const s = settlements.find((x) => x.id === id);
  if (!s) return;
  editingId = id;
  repairId = s.repairId || '';
  partnerPaid = !!s.partnerPaid;
  editingCardFee = Number(s.cardFee) || 0;
  items = (s.items || []).map((c) => ({ ...c }));
  for (const key of FIELDS) form().elements[key].value = s[key] ?? '';
  $('settleRepair').value = repairId;
  $('settleFormTitle').textContent = `정산 수정: ${s.customerName}`;
  showMessage('settleMessage', '');
  renderItems();
  form().scrollIntoView({ behavior: 'smooth' });
}

function fillFromRepair(id) {
  repairId = id;
  const r = repairs.find((x) => x.id === id);
  if (!r) return;
  form().elements.customerName.value = r.customerName || '';
  form().elements.phone.value = r.phone || '';
  form().elements.title.value = [r.deviceType, r.modelName].filter(Boolean).join(' / ');
  const exists = settlements.some((s) => s.repairId === id && s.id !== editingId);
  showMessage('settleMessage', exists ? '이 접수 건은 이미 정산이 있습니다. 아래 목록에서 확인해 주세요.' : '', exists);
  renderTotals();
}

async function save(e) {
  e.preventDefault();
  const data = formData();
  if (!data.customerName || !data.date) return showMessage('settleMessage', '날짜와 고객명을 입력해 주세요.', true);
  const t = settlementTotals(data);
  if (!t.total) return showMessage('settleMessage', '부품이나 공임을 입력해 주세요.', true);
  $('settleSaveBtn').disabled = true;
  let paidAfterSave = false;
  const ref = editingId ? doc(db, 'settlements', editingId) : doc(collection(db, 'settlements'));
  try {
    await runTransaction(db, async (tx) => {
      const old = editingId ? (await tx.get(ref)).data() : null;
      if (editingId && !old) throw new Error('이미 삭제된 정산입니다.');
      const used = stockUsage(data.items);
      for (const row of stockDiff(old?.stockUsed, used)) {
        moveStock(tx, row, row.delta < 0 ? '출고' : '입고', `정산 ${data.customerName}`);
      }
      // 분배액이 바뀌면 다시 미지급
      paidAfterSave = partnerPaid && old?.partnerAmount === data.partnerAmount;
      tx.set(ref, {
        ...data,
        stockUsed: used,
        total: t.total,
        partnerPaid: paidAfterSave,
        // 문자로 기록한 입금 내역·카드 수수료·지급일은 수정해도 지우지 않음
        cardFee: old?.cardFee || 0,
        payments: old?.payments || [],
        ...(paidAfterSave ? { partnerPaidDate: old?.partnerPaidDate || '', partnerSmsKey: old?.partnerSmsKey || '' } : {}),
        createdAt: old?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
    // 바로 인쇄할 수 있도록 저장한 내용을 화면에 남김
    editingId = ref.id;
    partnerPaid = paidAfterSave;
    $('settleFormTitle').textContent = `정산 수정: ${data.customerName}`;
    showMessage('settleMessage', '저장했습니다. 다음 건은 [새로 작성]을 눌러 주세요.');
  } catch (err) {
    console.error(err);
    showMessage('settleMessage', '저장 실패: ' + errorText(err), true);
  } finally {
    $('settleSaveBtn').disabled = false;
  }
}

async function remove(id) {
  if (!confirm('이 정산을 삭제할까요? 차감한 재고는 다시 더해집니다.')) return;
  const ref = doc(db, 'settlements', id);
  try {
    await runTransaction(db, async (tx) => {
      const old = (await tx.get(ref)).data();
      if (!old) return;
      for (const row of stockDiff(old.stockUsed, [])) moveStock(tx, row, '입고', `정산 삭제 ${old.customerName}`);
      tx.delete(ref);
    });
    if (editingId === id) resetForm();
  } catch (err) {
    console.error(err);
    showMessage('settleListMessage', '삭제 실패: ' + errorText(err), true);
  }
}

// ── 견적서 / 거래명세서 인쇄 ──
function printDocument(title) {
  const data = formData();
  const t = settlementTotals(data);
  if (!t.total) return showMessage('settleMessage', '인쇄할 부품이나 공임이 없습니다.', true);
  const row = (name, price, qty) => `<tr><td>${escapeHtml(name)}</td><td class="num">${won(price)}</td><td class="num">${qty}</td><td class="num">${won(price * qty)}</td></tr>`;
  const lines = data.items.map((c) => row(`${c.s} ${c.d}`, Number(c.price), Number(c.qty)));
  if (data.labor) lines.push(row('공임', data.labor, 1));
  if (data.travel) lines.push(row('출장비', data.travel, 1));
  $('printArea').innerHTML = `<h1>${title}</h1>
    <p>${escapeHtml(SHOP)}</p>
    <p>날짜: ${escapeHtml(data.date)}<br>고객: ${escapeHtml(data.customerName)} ${escapeHtml(data.phone)}<br>내용: ${escapeHtml(data.title)}</p>
    <table><thead><tr><th>품목</th><th>단가</th><th>수량</th><th>금액</th></tr></thead><tbody>${lines.join('')}</tbody></table>
    <p class="num">공급가액 ${won(t.supply)}<br>부가세 ${won(t.vat)}<br><b>합계 ${won(t.total)}</b></p>`;
  window.print();
}

// ── 목록 ──
const payLabel = (t, received) => t.unpaid <= 0 ? '완납' : received ? '일부 입금' : '미수';

function renderList() {
  const term = $('settleFilter').value.trim().toLowerCase();
  const rows = settlements.filter((s) => (!term || `${s.customerName} ${s.phone} ${s.title}`.toLowerCase().includes(term))
    && (!$('settleUnpaidOnly').checked || settlementTotals(s).unpaid > 0));
  $('settleEmpty').classList.toggle('hidden', rows.length > 0);
  $('settleList').innerHTML = rows.map((s) => {
    const t = settlementTotals(s);
    return `<div class="bg-white rounded border border-gray-100 p-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <span class="text-xs text-gray-500">${escapeHtml(s.date)}</span>
      <span class="font-semibold">${escapeHtml(s.customerName)}</span>
      <span class="text-gray-500">${escapeHtml(s.title)}</span>
      <span class="font-semibold">${won(t.total)}</span>
      <span class="text-xs rounded px-2 py-0.5 ${t.unpaid > 0 ? 'bg-copper text-ink' : 'bg-forest text-white'}">${payLabel(t, s.received)}${t.unpaid > 0 ? ' ' + won(t.unpaid) : ''}</span>
      <button type="button" data-id="${s.id}" class="settleEdit text-xs text-ink underline">열기·수정</button>
      <button type="button" data-id="${s.id}" class="settleDelete text-xs text-red-500 hover:underline">삭제</button>
    </div>`;
  }).join('');
}

// ── 매출 현황 ──
const monthOf = (o) => o.createdAt?.toDate ? o.createdAt.toDate().toLocaleDateString('sv-SE').slice(0, 7) : today().slice(0, 7);
const ordersWithMonth = () => orders.map((o) => ({ ...o, month: monthOf(o) }));

function unpaidList(title, rows) {
  const total = rows.reduce((a, r) => a + r.amount, 0);
  return `<div class="bg-white rounded border border-gray-100 p-4">
    <h3 class="text-sm font-bold mb-2">${title} <span class="text-gray-500 font-normal">${rows.length}건 · ${won(total)}</span></h3>
    <ul class="text-xs space-y-2">${rows.map((r) => `<li class="flex items-center justify-between gap-3 border-b border-gray-100 pb-2"><span>${escapeHtml(r.label)} · <b>${won(r.amount)}</b></span><button type="button" data-type="${r.type}" data-id="${r.id}" class="payBtn text-xs border border-ink/30 rounded px-2 py-1 whitespace-nowrap">${r.action}</button></li>`).join('') || '<li class="text-gray-400">없습니다.</li>'}</ul>
  </div>`;
}

function renderReport() {
  const month = $('reportMonth').value || today().slice(0, 7);
  const sum = monthSummary(month, settlements, ordersWithMonth());
  const box = (label, value) => `<div class="bg-white rounded border border-gray-100 p-4"><div class="text-xs text-gray-400">${label}</div><div class="text-lg font-bold mt-1">${value}</div></div>`;
  $('reportStats').innerHTML = box('정산 건수', `${sum.count}건`) + box('매출 (공급가액)', won(sum.supply)) + box('부가세', won(sum.vat))
    + box('청구 합계', won(sum.total)) + box('부품 원가 (매입가)', won(sum.cost)) + box('기사·협력업체 분배', won(sum.partner))
    + box('카드 수수료', won(sum.fee)) + box('이익 (부가세 제외)', won(sum.profit)) + box('이 달 미수금', won(sum.unpaid)) + box('이 달 발주액 (부가세 포함)', won(sum.purchase));

  // 아래 세 목록은 월과 관계없이 남은 금액 전체
  const customer = settlements.map((s) => ({ type: 'customer', id: s.id, label: `${s.date} ${s.customerName}`, amount: settlementTotals(s).unpaid, action: '입금 완료' })).filter((r) => r.amount > 0);
  const supplier = orders.filter((o) => o.status !== '취소' && !o.paid).map((o) => ({ type: 'supplier', id: o.id, label: `${o.createdAt?.toDate ? o.createdAt.toDate().toLocaleDateString('ko-KR') : '-'} 발주 ${(o.items || []).length}종`, amount: withVat(Number(o.total) || 0), action: '지급 완료' }));
  const partner = settlements.filter((s) => s.partnerAmount > 0 && !s.partnerPaid).map((s) => ({ type: 'partner', id: s.id, label: `${s.date} ${s.partnerName || '이름 없음'} (${s.customerName})`, amount: s.partnerAmount, action: '지급 완료' }));
  $('reportUnpaid').innerHTML = unpaidList('받을 돈 (고객 미수금)', customer) + unpaidList('줄 돈: 공급사 (부가세 포함)', supplier) + unpaidList('줄 돈: 기사·협력업체', partner);
}

async function pay(type, id) {
  if (!confirm('처리 완료로 표시할까요?')) return;
  try {
    if (type === 'supplier') await updateDoc(doc(db, 'purchaseOrders', id), { paid: true });
    else if (type === 'partner') await updateDoc(doc(db, 'settlements', id), { partnerPaid: true });
    else {
      const s = settlements.find((x) => x.id === id);
      await updateDoc(doc(db, 'settlements', id), { received: settlementTotals(s).total });
    }
    // 열어 둔 정산이 이 건이면 옛 값으로 덮어쓰지 않도록 비움
    if (editingId === id) resetForm();
    showMessage('reportMessage', '처리했습니다.');
  } catch (err) {
    console.error(err);
    showMessage('reportMessage', '저장 실패: ' + errorText(err), true);
  }
}

function exportMonth() {
  const month = $('reportMonth').value || today().slice(0, 7);
  const rows = settlements.filter((s) => String(s.date).startsWith(month)).reverse().map((s) => {
    const t = settlementTotals(s);
    const lastPay = (s.payments || []).map((p) => p.date).sort().pop() || '';
    return [s.date, s.customerName, s.phone, s.title, t.parts, s.labor, s.travel, t.supply, t.vat, t.total, s.received, lastPay, t.fee, t.unpaid, t.cost, s.partnerName, s.partnerAmount, s.partnerPaid ? '지급' : '', t.profit];
  });
  if (!rows.length) return showMessage('reportMessage', '이 달 정산이 없습니다.', true);
  downloadCsvFile(`정산_${month}.csv`, [['날짜', '고객', '연락처', '내용', '부품', '공임', '출장비', '공급가액', '부가세', '청구합계', '입금액', '입금일', '카드수수료', '미수금', '부품원가', '기사/협력업체', '분배액', '분배지급', '이익'], ...rows]);
}

// ── 입금·출금 문자 ──
let smsRows = []; // [{ item, done, cands, pick, mode, fee, checked, result }]

const unpaidOf = (s) => settlementTotals(s).unpaid;
const kindLabel = { exact: '금액 일치', card: '카드 수수료 차감으로 추정', partial: '일부 입금 (이름 일치)' };

function smsParse() {
  const { ok, failed } = parseBankSms($('smsText').value);
  smsRows = ok.map((item) => {
    const done = alreadyRecorded(item, settlements, orders);
    if (item.kind === 'in') {
      const cands = matchIncoming(item, settlements);
      const top = cands[0];
      return { item, done, cands, pick: top ? top.settlement.id : '', mode: top?.kind === 'card' ? 'card' : 'in', fee: top?.kind === 'card' ? top.fee : 0, checked: !done && isConfident(cands) };
    }
    const cands = matchOutgoing(item, settlements, orders);
    const top = cands[0];
    return { item, done, cands, pick: top ? (top.type === 'supplier' ? 'o:' + top.order.id : 'p:' + top.settlement.id) : '', mode: 'in', fee: 0, checked: !done && cands.length === 1 };
  });
  smsRender();
  const parts = [`${ok.length}건을 읽었습니다.`];
  if (failed.length) parts.push(`${failed.length}건은 읽지 못했습니다: ${failed.map((f) => f.slice(0, 40)).join(' / ')}`);
  showMessage('smsMessage', ok.length || failed.length ? parts.join(' ') : '문자를 붙여넣어 주세요.', !ok.length);
}

function smsOptions(row) {
  const { item } = row;
  const label = (text, value, selected) => `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(text)}</option>`;
  let html = label('맞는 건 없음 (처리 안 함)', '', !row.pick);
  const seen = new Set();
  const add = (value, text) => { if (!seen.has(value)) { seen.add(value); html += label(text, value, row.pick === value); } };
  if (item.kind === 'in') {
    for (const c of row.cands) add(c.settlement.id, `추천 · ${c.settlement.date} ${c.settlement.customerName} · 남은 ${won(unpaidOf(c.settlement))} · ${kindLabel[c.kind]}`);
    for (const s of settlements) if (unpaidOf(s) > 0) add(s.id, `${s.date} ${s.customerName} · ${s.title || ''} · 남은 ${won(unpaidOf(s))}`);
  } else {
    for (const c of row.cands) {
      if (c.type === 'supplier') add('o:' + c.order.id, `추천 · 공급사 발주 ${(c.order.items || []).length}종 · ${won(withVat(Number(c.order.total) || 0))}`);
      else add('p:' + c.settlement.id, `추천 · ${c.settlement.partnerName || '이름 없음'} 분배 (${c.settlement.customerName}) · ${won(c.settlement.partnerAmount)}`);
    }
    for (const o of orders) if (o.status !== '취소' && !o.paid) add('o:' + o.id, `공급사 발주 ${(o.items || []).length}종 · ${won(withVat(Number(o.total) || 0))}`);
    for (const s of settlements) if (s.partnerAmount > 0 && !s.partnerPaid) add('p:' + s.id, `${s.partnerName || '이름 없음'} 분배 (${s.customerName}) · ${won(s.partnerAmount)}`);
  }
  return html;
}

function smsRender() {
  $('smsApplyBtn').classList.toggle('hidden', !smsRows.some((r) => !r.done && !r.result));
  $('smsResult').innerHTML = smsRows.map((row, i) => {
    const { item } = row;
    const head = `<div class="text-sm"><span class="text-xs text-gray-500">${escapeHtml(item.date)} ${escapeHtml(item.time)}</span> <span class="text-xs rounded px-2 py-0.5 ${item.kind === 'in' ? 'bg-forest text-white' : 'bg-copper text-ink'}">${item.kind === 'in' ? '입금' : '출금'}</span> <b>${won(item.amount)}</b> ${escapeHtml(item.name || '(이름 없음)')}</div>`;
    const box = (inner) => `<div class="border border-gray-100 rounded p-3 space-y-2">${head}${inner}</div>`;
    if (row.result) return box(`<div class="text-xs ${row.result.error ? 'text-red-500' : 'text-gray-500'}">${escapeHtml(row.result.text)}</div>`);
    if (row.done) return box('<div class="text-xs text-gray-500">이미 처리한 문자입니다.</div>');
    const card = item.kind === 'in' && row.mode === 'card';
    const mode = item.kind === 'in' ? `<select data-i="${i}" class="smsMode border border-gray-200 rounded px-2 py-1 text-xs"><option value="in"${card ? '' : ' selected'}>입금 (받은 금액만큼 반영)</option><option value="card"${card ? ' selected' : ''}>카드 결제 (수수료 포함 전액 반영)</option></select>
      ${card ? `<label class="text-xs">수수료 <input type="number" min="0" step="1" value="${Number(row.fee)}" data-i="${i}" class="smsFee w-24 border border-gray-200 rounded px-2 py-1 text-xs">원</label>` : ''}` : '';
    return box(`<select data-i="${i}" class="smsPick w-full border border-gray-200 rounded px-2 py-1.5 text-xs">${smsOptions(row)}</select>
      <div class="flex flex-wrap items-center gap-3">${mode}<label class="text-xs flex items-center gap-1.5 ml-auto"><input type="checkbox" data-i="${i}" class="smsCheck"${row.checked && row.pick ? ' checked' : ''}> 처리</label></div>`);
  }).join('');
}

async function applyIncoming(row) {
  const { item } = row;
  const ref = doc(db, 'settlements', row.pick);
  const fee = row.mode === 'card' ? amount(row.fee) : 0;
  return runTransaction(db, async (tx) => {
    const s = (await tx.get(ref)).data();
    if (!s) throw new Error('삭제된 정산입니다.');
    if ((s.payments || []).some((p) => p.key === item.key)) throw new Error('이미 처리한 문자입니다.');
    const add = item.amount + fee;
    const unpaid = settlementTotals(s).unpaid;
    if (add > unpaid) throw new Error(`${s.customerName}: 남은 금액(${won(unpaid)})보다 큽니다.`);
    tx.update(ref, {
      received: (Number(s.received) || 0) + add,
      cardFee: (Number(s.cardFee) || 0) + fee,
      payments: [...(s.payments || []), { date: item.date, time: item.time, amount: item.amount, fee, payer: item.name, key: item.key, mode: row.mode }]
    });
    return `${s.customerName}: ${won(add)} 반영 (${s.date} 정산)${fee ? `, 카드 수수료 ${won(fee)}` : ''}`;
  }).then((text) => { if (editingId === row.pick) resetForm(); return text; });
}

async function applyOutgoing(row) {
  const { item } = row;
  const id = row.pick.slice(2);
  if (row.pick.startsWith('o:')) {
    await updateDoc(doc(db, 'purchaseOrders', id), { paid: true, paidDate: item.date, smsKey: item.key });
    return '공급사 발주를 지급 완료로 처리했습니다.';
  }
  await updateDoc(doc(db, 'settlements', id), { partnerPaid: true, partnerPaidDate: item.date, partnerSmsKey: item.key });
  if (editingId === id) resetForm();
  return '기사·협력업체 분배를 지급 완료로 처리했습니다.';
}

async function smsApply() {
  const rows = smsRows.filter((r) => r.checked && r.pick && !r.done && !r.result);
  if (!rows.length) return showMessage('smsMessage', '처리할 건을 체크해 주세요.', true);
  if (!confirm(`${rows.length}건을 처리할까요?`)) return;
  $('smsApplyBtn').disabled = true;
  let okCount = 0;
  for (const row of rows) {
    try {
      row.result = { text: row.item.kind === 'in' ? await applyIncoming(row) : await applyOutgoing(row) };
      okCount += 1;
    } catch (err) {
      console.error(err);
      row.result = { text: '처리 실패: ' + errorText(err), error: true };
    }
  }
  $('smsApplyBtn').disabled = false;
  smsRender();
  showMessage('smsMessage', `${okCount}건 처리했습니다.${okCount < rows.length ? ` ${rows.length - okCount}건은 실패했습니다.` : ''}`, okCount < rows.length);
}

$('smsParseBtn').addEventListener('click', smsParse);
$('smsClearBtn').addEventListener('click', () => { $('smsText').value = ''; smsRows = []; smsRender(); showMessage('smsMessage', ''); });
$('smsApplyBtn').addEventListener('click', smsApply);
$('smsResult').addEventListener('change', (e) => {
  const row = smsRows[e.target.dataset.i];
  if (!row) return;
  if (e.target.matches('.smsPick')) {
    row.pick = e.target.value;
    row.checked = !!row.pick;
    if (row.item.kind === 'in') {
      const cand = row.cands.find((c) => c.settlement.id === row.pick);
      const s = settlements.find((x) => x.id === row.pick);
      row.mode = cand?.kind === 'card' ? 'card' : 'in';
      row.fee = cand?.kind === 'card' ? cand.fee : 0;
      if (s && !cand && unpaidOf(s) > row.item.amount) row.fee = 0;
    }
    smsRender();
  } else if (e.target.matches('.smsMode')) {
    row.mode = e.target.value;
    const s = settlements.find((x) => x.id === row.pick);
    row.fee = row.mode === 'card' && s ? Math.max(0, unpaidOf(s) - row.item.amount) : 0;
    smsRender();
  } else if (e.target.matches('.smsFee')) {
    row.fee = amount(e.target.value);
  } else if (e.target.matches('.smsCheck')) {
    row.checked = e.target.checked;
  }
});

// 접수 목록은 admin.html이 이미 구독하므로 넘겨받음
export function setRepairs(list) {
  repairs = list;
  $('settleRepair').innerHTML = '<option value="">접수 건 불러오기 (선택)</option>' + list.map((r) => {
    const date = r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString('ko-KR') : '';
    return `<option value="${r.id}">${date} ${escapeHtml(r.customerName)} · ${escapeHtml(r.deviceType)} ${escapeHtml(r.modelName)}</option>`;
  }).join('');
  $('settleRepair').value = repairId;
}

$('settleRepair').addEventListener('change', (e) => fillFromRepair(e.target.value));
$('settlePartSearch').addEventListener('input', renderPartSearch);
$('settlePartResults').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (btn) barcode.pick(btn.dataset.n);
});
$('settleItems').addEventListener('input', (e) => {
  if (!e.target.matches('.itemInput')) return;
  const { i, key } = e.target.dataset;
  items[i][key] = key === 'qty' ? Math.max(1, amount(e.target.value)) : amount(e.target.value);
  renderTotals();
});
$('settleItems').addEventListener('change', (e) => {
  if (e.target.matches('.itemDeduct')) items[e.target.dataset.i].deduct = e.target.checked;
  else if (e.target.matches('.itemInput')) e.target.value = items[e.target.dataset.i][e.target.dataset.key];
});
$('settleItems').addEventListener('click', (e) => {
  const btn = e.target.closest('.itemRemove');
  if (!btn) return;
  items.splice(btn.dataset.i, 1);
  renderItems();
});
$('settleForm').addEventListener('input', (e) => { if (NUMBER_FIELDS.includes(e.target.name)) renderTotals(); });
$('settleForm').addEventListener('submit', save);
$('settleFullBtn').addEventListener('click', () => {
  form().elements.received.value = settlementTotals(formData()).total;
  renderTotals();
});
$('settleNewBtn').addEventListener('click', () => { resetForm(); showMessage('settleMessage', ''); });
$('quoteBtn').addEventListener('click', () => printDocument('견적서'));
$('invoiceBtn').addEventListener('click', () => printDocument('거래명세서'));
$('settleFilter').addEventListener('input', renderList);
$('settleUnpaidOnly').addEventListener('change', renderList);
$('settleList').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.matches('.settleEdit')) edit(btn.dataset.id);
  else if (btn.matches('.settleDelete')) remove(btn.dataset.id);
});
$('reportMonth').addEventListener('change', renderReport);
$('reportCsvBtn').addEventListener('click', exportMonth);
$('reportUnpaid').addEventListener('click', (e) => {
  const btn = e.target.closest('.payBtn');
  if (btn) pay(btn.dataset.type, btn.dataset.id);
});

export function startSettle() {
  if (unsubscribes.length) return;
  startBarcodes();
  resetForm();
  $('reportMonth').value = today().slice(0, 7);
  const onError = (err) => {
    console.error(err);
    showMessage('settleListMessage', '정산을 불러올 수 없습니다. ' + errorText(err), true);
    showMessage('reportMessage', '정산을 불러올 수 없습니다. ' + errorText(err), true);
  };
  unsubscribes = [
    onSnapshot(query(collection(db, 'settlements'), orderBy('date', 'desc')), (snap) => {
      settlements = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderList();
      renderReport();
    }, onError),
    onSnapshot(query(collection(db, 'purchaseOrders'), orderBy('createdAt', 'desc')), (snap) => {
      orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderReport();
    }, onError),
  ];
}

export function stopSettle() {
  stopBarcodes();
  unsubscribes.forEach((off) => off());
  unsubscribes = [];
  settlements = [];
  orders = [];
  setRepairs([]);
  resetForm();
  renderList();
  renderReport();
  $('printArea').innerHTML = '';
}

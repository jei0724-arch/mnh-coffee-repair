// 관리자 > 부품 발주: 부품 검색, 단가 계산, 발주 저장
// 단가·재고는 코드가 아니라 Firestore(관리자만 읽기)에 저장한다
import { db } from "./firebase-config.js";
import { escapeHtml } from "./utils.js";
import { parseText, mergeParts } from "./parts-parser.js";
import { chargePrice, toCsv } from "./erp-calc.js";
import { moveStock, errorText as stockErrorText } from "./erp-common.js";
import { collection, query, orderBy, onSnapshot, doc, getDoc, addDoc, deleteDoc, writeBatch, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const CHUNK_SIZE = 800; // 문서 1개 용량 제한(1MB) 때문에 나눠 저장. 읽기 횟수도 적게 듦
const RESULT_LIMIT = 50;
const CART_KEY = 'mnh-parts-cart';
const ORDER_STATUSES = ['발주', '입고완료', '취소'];
const RULE_ERROR = 'Firestore 규칙에 parts, purchaseOrders 항목이 없을 수 있습니다. 설정가이드.md의 규칙을 콘솔에 게시해 주세요.';

const $ = (id) => document.getElementById(id);

let parts = [];
let partMap = new Map();
let chunkCount = 0;
let cart = loadCart(); // [{ n, s, d, w, r, qty }]
let orders = [];
let unsubscribeOrders = null;
let pending = null; // 저장 전 미리보기 결과

const won = (v) => v == null ? '-' : v.toLocaleString('ko-KR') + '원';
const errorText = (err) => err.code === 'permission-denied' ? RULE_ERROR : err.message;

function loadCart() {
  try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; }
}
function saveCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* 저장 못 해도 화면은 동작 */ }
}

function showMessage(id, text, isError = false) {
  const el = $(id);
  el.textContent = text;
  el.className = `text-xs mt-2 ${isError ? 'text-red-500' : 'text-gray-500'}${text ? '' : ' hidden'}`;
}

// ── 부품 목록 불러오기/저장 ──
async function loadParts() {
  $('partsInfo').textContent = '부품 목록을 불러오는 중...';
  try {
    const meta = await getDoc(doc(db, 'parts', 'meta'));
    if (!meta.exists()) {
      setParts([]);
      $('partsInfo').textContent = '저장된 부품이 없습니다. 아래에서 단가표를 먼저 등록해 주세요.';
      $('importPanel').open = true;
      return;
    }
    const { chunks, updatedAt } = meta.data();
    const docs = await Promise.all(Array.from({ length: chunks }, (_, i) => getDoc(doc(db, 'parts', `chunk${i}`))));
    chunkCount = chunks;
    setParts(docs.flatMap((d) => JSON.parse(d.data().json)));
    const date = updatedAt?.toDate ? updatedAt.toDate().toLocaleString('ko-KR') : '-';
    $('partsInfo').textContent = `부품 ${parts.length.toLocaleString('ko-KR')}개 · 마지막 업데이트 ${date}`;
  } catch (err) {
    console.error(err);
    $('partsInfo').textContent = '부품 목록을 불러올 수 없습니다. ' + errorText(err);
    $('partsSaveBtn').disabled = true; // 기존 목록을 모르는 상태로 덮어쓰지 않음
    parts = null;
  }
}

function setParts(list) {
  parts = list;
  partMap = new Map(list.map((p) => [p.n, p]));
  renderResults();
}

// 로그인하지 않은 사람이 읽을 수 있는 규칙이면 매입가가 노출되므로 저장하지 않음
async function isBlockedForPublic() {
  const url = `https://firestore.googleapis.com/v1/projects/${db.app.options.projectId}/databases/(default)/documents/parts/meta`;
  const res = await fetch(url, { cache: 'no-store' });
  return res.status === 403;
}

async function saveParts(list) {
  if (!await isBlockedForPublic()) {
    throw new Error('현재 Firestore 규칙으로는 누구나 단가를 볼 수 있어 저장을 중단했습니다. 설정가이드.md의 규칙을 게시해 주세요.');
  }
  const batch = writeBatch(db);
  const count = Math.ceil(list.length / CHUNK_SIZE);
  for (let i = 0; i < count; i++) {
    batch.set(doc(db, 'parts', `chunk${i}`), { json: JSON.stringify(list.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)) });
  }
  for (let i = count; i < chunkCount; i++) batch.delete(doc(db, 'parts', `chunk${i}`));
  batch.set(doc(db, 'parts', 'meta'), { chunks: count, count: list.length, updatedAt: serverTimestamp() });
  await batch.commit();
}

// ── 단가표·재고표 등록 ──
function previewImport() {
  pending = null;
  $('partsSaveBtn').disabled = true;
  if (!parts) return;
  const result = parseText($('importText').value);
  if (!result.prices.size && !result.stocks.size) {
    showMessage('importMessage', '품번(SP로 시작)이 있는 행을 찾지 못했습니다.', true);
    return;
  }
  pending = mergeParts(parts, result);
  const added = pending.filter((p) => !partMap.has(p.n)).length;
  const odd = pending.filter((p) => p.w >= 1_000_000).map((p) => `${p.s}(${won(p.w)})`);
  showMessage('importMessage',
    `단가 ${result.prices.size}행, 재고 ${result.stocks.size}행 · 새 부품 ${added}개 · 저장 후 전체 ${pending.length}개 · 제외한 줄 ${result.skipped}개`
    + (odd.length ? ` · 매입가 100만원 이상 확인 필요: ${odd.join(', ')}` : ''));
  $('partsSaveBtn').disabled = false;
}

async function saveImport() {
  if (!pending) return;
  $('partsSaveBtn').disabled = true;
  showMessage('importMessage', '저장 중...');
  try {
    await saveParts(pending);
    pending = null;
    $('importText').value = '';
    $('importFile').value = '';
    showMessage('importMessage', '저장했습니다.');
    await loadParts();
  } catch (err) {
    console.error(err);
    showMessage('importMessage', '저장 실패: ' + errorText(err), true);
    $('partsSaveBtn').disabled = false;
  }
}

// ── 검색 ──
function statusBadge(st) {
  if (!st || st === '02_Active') return '';
  const label = st.startsWith('03') ? '재고소진 후 단종' : st.startsWith('04') ? '단종' : st.startsWith('99') ? '등록오류' : '수요예측 제외';
  return `<span class="inline-block text-[11px] rounded px-1.5 py-0.5 bg-copper text-ink whitespace-nowrap">${label}</span>`;
}

function substituteLink(p) {
  if (!p.sub) return '';
  const sub = partMap.get(p.sub);
  return `<button type="button" class="subBtn block text-xs text-ink underline mt-1" data-q="${escapeHtml(p.sub)}">대체품: ${escapeHtml(sub?.s || p.sub)}</button>`;
}

function renderResults() {
  const terms = $('partSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = !terms.length ? [] : (parts || []).filter((p) => {
    const text = `${p.n} ${p.s} ${p.d}`.toLowerCase();
    return terms.every((t) => text.includes(t));
  });
  $('partResultInfo').textContent = !terms.length
    ? '모델명, 부품번호(SKU), 품번, 부품 이름으로 검색하세요. 예: BES876 tank'
    : `${found.length}건${found.length > RESULT_LIMIT ? ` 중 ${RESULT_LIMIT}건 표시. 검색어를 더 입력해 주세요.` : ''}`;
  $('partResultWrap').classList.toggle('hidden', !found.length);
  $('partResults').innerHTML = found.slice(0, RESULT_LIMIT).map((p) => `<tr>
    <td data-label="SKU" class="px-4 py-3 whitespace-nowrap"><div><div class="font-semibold">${escapeHtml(p.s)}</div><div class="text-xs text-gray-400">${escapeHtml(p.n)}</div></div></td>
    <td data-label="부품명" class="px-4 py-3"><div>${escapeHtml(p.d)} ${statusBadge(p.st)}${substituteLink(p)}</div></td>
    <td data-label="재고" class="px-4 py-3 md:text-right">${p.q ?? '-'}</td>
    <td data-label="매입가" class="px-4 py-3 md:text-right whitespace-nowrap">${won(p.w)}</td>
    <td data-label="소비자가" class="px-4 py-3 md:text-right whitespace-nowrap">${won(p.r)}</td>
    <td data-label="청구가" class="px-4 py-3 md:text-right whitespace-nowrap">${won(chargePrice(p.r))}</td>
    <td data-label="" class="px-4 py-3"><button type="button" class="addBtn text-xs font-semibold bg-ink text-white rounded px-3 py-1.5 whitespace-nowrap" data-n="${escapeHtml(p.n)}">담기</button></td>
  </tr>`).join('');
}

// ── 발주 목록 ──
export function addToCart(n) {
  const p = partMap.get(n);
  if (!p) return false;
  const item = cart.find((c) => c.n === n);
  if (item) item.qty += 1;
  else cart.push({ n: p.n, s: p.s, d: p.d, w: p.w, r: p.r, qty: 1 });
  saveCart();
  renderCart();
  showMessage('cartMessage', `${p.s} 담았습니다.`);
  return true;
}

function totals() {
  const sum = (key) => cart.reduce((acc, c) => acc + (c[key] || 0) * c.qty, 0);
  const charge = cart.reduce((acc, c) => acc + (chargePrice(c.r) || 0) * c.qty, 0);
  return { wholesale: sum('w'), retail: sum('r'), charge, noPrice: cart.filter((c) => c.w == null).length };
}

function renderTotals() {
  const { wholesale, retail, charge, noPrice } = totals();
  const vat = $('vatCheck').checked ? 1.1 : 1;
  const box = (label, value) => `<div class="border border-gray-100 rounded p-3"><div class="text-xs text-gray-400">${label}</div><div class="text-lg font-bold mt-1">${won(Math.round(value * vat))}</div></div>`;
  $('cartTotals').innerHTML = box('매입가 합계', wholesale) + box('소비자가 합계', retail) + box('청구가 합계 (소비자가+30%)', charge) + box('차액 (청구가-매입가)', charge - wholesale);
  $('cartNoPrice').textContent = noPrice ? `단가가 없는 부품 ${noPrice}개는 합계에서 빠졌습니다.` : '';
}

function renderCart() {
  $('cartEmpty').classList.toggle('hidden', cart.length > 0);
  $('cartWrap').classList.toggle('hidden', cart.length === 0);
  $('cartRows').innerHTML = cart.map((c, i) => `<tr>
    <td data-label="SKU" class="px-4 py-3 whitespace-nowrap"><div><div class="font-semibold">${escapeHtml(c.s)}</div><div class="text-xs text-gray-400">${escapeHtml(c.n)}</div></div></td>
    <td data-label="부품명" class="px-4 py-3">${escapeHtml(c.d)}</td>
    <td data-label="수량" class="px-4 py-3"><input type="number" min="1" step="1" value="${Number(c.qty)}" data-i="${i}" class="qtyInput w-20 border border-gray-200 rounded px-2 py-1 text-sm"></td>
    <td data-label="매입 금액" class="px-4 py-3 md:text-right whitespace-nowrap" data-amount="w">${won(c.w == null ? null : c.w * c.qty)}</td>
    <td data-label="소비자 금액" class="px-4 py-3 md:text-right whitespace-nowrap" data-amount="r">${won(c.r == null ? null : c.r * c.qty)}</td>
    <td data-label="" class="px-4 py-3"><button type="button" class="removeBtn text-xs text-red-500 hover:underline" data-i="${i}">빼기</button></td>
  </tr>`).join('');
  renderTotals();
}

// 수량 입력 중에는 표를 다시 그리지 않아야 커서가 유지됨
function updateQty(input) {
  const item = cart[input.dataset.i];
  item.qty = Math.max(1, Math.floor(Number(input.value)) || 1);
  saveCart();
  const row = input.closest('tr');
  for (const key of ['w', 'r']) row.querySelector(`[data-amount="${key}"]`).textContent = won(item[key] == null ? null : item[key] * item.qty);
  renderTotals();
}

// ── 내보내기 ──
const HEADER = ['품번', 'SKU', '부품명', '수량', '매입단가', '금액'];
const orderRows = () => cart.map((c) => [c.n, c.s, c.d, c.qty, c.w ?? '', c.w == null ? '' : c.w * c.qty]);

async function copyOrder() {
  if (!cart.length) return showMessage('cartMessage', '담은 부품이 없습니다.', true);
  const memo = $('orderMemo').value.trim();
  const lines = [HEADER, ...orderRows()].map((r) => r.join('\t'));
  lines.push(`합계(부가세 별도)\t\t\t\t\t${totals().wholesale}`);
  if (memo) lines.push(`메모: ${memo}`);
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    showMessage('cartMessage', '복사했습니다. 메일이나 엑셀에 붙여넣으세요.');
  } catch {
    showMessage('cartMessage', '복사하지 못했습니다. 엑셀(CSV) 받기를 이용해 주세요.', true);
  }
}

function downloadCsv() {
  if (!cart.length) return showMessage('cartMessage', '담은 부품이 없습니다.', true);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + toCsv([HEADER, ...orderRows()])], { type: 'text/csv;charset=utf-8' }));
  a.download = `발주_${new Date().toLocaleDateString('sv-SE')}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── 발주 저장/내역 ──
async function saveOrder() {
  if (!cart.length) return showMessage('cartMessage', '담은 부품이 없습니다.', true);
  $('orderSaveBtn').disabled = true;
  try {
    await addDoc(collection(db, 'purchaseOrders'), {
      items: cart,
      memo: $('orderMemo').value.trim(),
      total: totals().wholesale,
      status: '발주',
      createdAt: serverTimestamp()
    });
    cart = [];
    saveCart();
    $('orderMemo').value = '';
    renderCart();
    showMessage('cartMessage', '발주 내역에 저장했습니다. (공급처로 자동 전송되지는 않습니다)');
  } catch (err) {
    console.error(err);
    showMessage('cartMessage', '저장 실패: ' + errorText(err), true);
  } finally {
    $('orderSaveBtn').disabled = false;
  }
}

function renderOrders() {
  const open = new Set([...$('orderList').querySelectorAll('details[open]')].map((d) => d.dataset.id));
  $('orderEmpty').classList.toggle('hidden', orders.length > 0);
  $('orderList').innerHTML = orders.map((o) => {
    const date = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('ko-KR') : '-';
    const items = o.items || [];
    return `<div class="bg-white rounded border border-gray-100 p-4">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span class="text-xs text-gray-500">${date}</span>
        <span class="font-semibold">${items.length}종 · ${won(o.total)}</span>
        <select data-id="${o.id}" class="orderStatus text-xs border border-gray-200 rounded px-2 py-1 bg-white">
          ${ORDER_STATUSES.map((s) => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <button type="button" data-id="${o.id}" class="reorderBtn text-xs text-ink underline">다시 담기</button>
        <button type="button" data-id="${o.id}" class="orderDeleteBtn text-xs text-red-500 hover:underline">삭제</button>
      </div>
      ${o.memo ? `<p class="text-xs text-gray-500 mt-2 full-text">${escapeHtml(o.memo)}</p>` : ''}
      <details data-id="${o.id}" class="mt-2" ${open.has(o.id) ? 'open' : ''}>
        <summary class="text-xs text-gray-500 cursor-pointer">부품 보기</summary>
        <ul class="text-xs mt-2 space-y-1">${items.map((c) => `<li>${escapeHtml(c.s)} · ${escapeHtml(c.d)} × ${Number(c.qty)}</li>`).join('')}</ul>
      </details>
    </div>`;
  }).join('');
}

async function setOrderStatus(id, status) {
  const ref = doc(db, 'purchaseOrders', id);
  await runTransaction(db, async (tx) => {
    const order = (await tx.get(ref)).data();
    if (!order) return;
    const stocked = status === '입고완료';
    if (stocked !== !!order.stocked) {
      for (const c of order.items) {
        moveStock(tx, { n: c.n, s: c.s, d: c.d, delta: stocked ? c.qty : -c.qty }, stocked ? '입고' : '출고', stocked ? '발주 입고' : '입고 취소');
      }
    }
    tx.update(ref, { status, stocked });
  });
}

function reorder(id) {
  const order = orders.find((o) => o.id === id);
  if (!order) return;
  if (cart.length && !confirm('지금 발주 목록을 비우고 이 발주 내용을 담을까요?')) return;
  // 단가는 최신 목록 기준
  cart = order.items.map((c) => {
    const p = partMap.get(c.n);
    return p ? { ...c, w: p.w, r: p.r } : { ...c };
  });
  saveCart();
  renderCart();
  $('cartSection').scrollIntoView({ behavior: 'smooth' });
}

// ── 화면 연결 ──
$('partSearch').addEventListener('input', renderResults);
$('partResults').addEventListener('click', (e) => {
  const add = e.target.closest('.addBtn');
  if (add) return addToCart(add.dataset.n);
  const sub = e.target.closest('.subBtn');
  if (sub) { $('partSearch').value = sub.dataset.q; renderResults(); }
});
$('cartRows').addEventListener('input', (e) => { if (e.target.matches('.qtyInput') && e.target.value) updateQty(e.target); });
$('cartRows').addEventListener('change', (e) => { if (e.target.matches('.qtyInput')) { updateQty(e.target); e.target.value = cart[e.target.dataset.i].qty; } });
$('cartRows').addEventListener('click', (e) => {
  const btn = e.target.closest('.removeBtn');
  if (!btn) return;
  cart.splice(btn.dataset.i, 1);
  saveCart();
  renderCart();
});
$('vatCheck').addEventListener('change', renderTotals);
$('orderCopyBtn').addEventListener('click', copyOrder);
$('orderCsvBtn').addEventListener('click', downloadCsv);
$('orderSaveBtn').addEventListener('click', saveOrder);
$('cartClearBtn').addEventListener('click', () => {
  if (!cart.length || !confirm('발주 목록을 모두 비울까요?')) return;
  cart = [];
  saveCart();
  renderCart();
});

$('orderList').addEventListener('change', async (e) => {
  if (!e.target.matches('.orderStatus')) return;
  try { await setOrderStatus(e.target.dataset.id, e.target.value); }
  catch (err) { alert('상태 변경 실패: ' + stockErrorText(err)); renderOrders(); }
});
$('orderList').addEventListener('click', async (e) => {
  const re = e.target.closest('.reorderBtn');
  if (re) return reorder(re.dataset.id);
  const del = e.target.closest('.orderDeleteBtn');
  if (!del || !confirm('이 발주 내역을 삭제할까요? (입고한 재고는 그대로 남고, 공급사 미지급 목록에서는 빠집니다)')) return;
  try { await deleteDoc(doc(db, 'purchaseOrders', del.dataset.id)); }
  catch (err) { alert('삭제 실패: ' + errorText(err)); }
});

$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $('importText').value = await file.text();
  previewImport();
});
$('importText').addEventListener('input', () => { pending = null; $('partsSaveBtn').disabled = true; });
$('importPreviewBtn').addEventListener('click', previewImport);
$('partsSaveBtn').addEventListener('click', saveImport);

// 재고·정산 화면에서 쓰는 부품 찾기
export const getPart = (n) => partMap.get(n);
// 품번 또는 SKU가 정확히 같은 부품 (바코드용)
export function findByCode(code) {
  const text = String(code).trim().toUpperCase();
  return (parts || []).find((p) => p.n.toUpperCase() === text || String(p.s).toUpperCase() === text);
}
export function searchParts(text, count) {
  const terms = String(text).trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return (parts || []).filter((p) => terms.every((t) => `${p.n} ${p.s} ${p.d}`.toLowerCase().includes(t))).slice(0, count);
}

// 관리자 로그인/로그아웃에 맞춰 호출
export function startParts() {
  if (unsubscribeOrders) return;
  renderCart();
  loadParts();
  unsubscribeOrders = onSnapshot(query(collection(db, 'purchaseOrders'), orderBy('createdAt', 'desc')), (snap) => {
    orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderOrders();
  }, (err) => {
    console.error(err);
    $('orderEmpty').textContent = '발주 내역을 불러올 수 없습니다. ' + errorText(err);
    $('orderEmpty').classList.remove('hidden');
  });
}

export function stopParts() {
  unsubscribeOrders?.();
  unsubscribeOrders = null;
  orders = [];
  setParts([]);
  $('orderList').innerHTML = '';
}

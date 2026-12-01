// 관리자 > 재고: 매장 보유 수량, 입고·출고·실사 조정, 부족 알림, 이력
// 공급사 재고(부품 목록의 q)와는 별개로 stock 컬렉션에 저장한다
import { db } from "./firebase-config.js";
import { escapeHtml } from "./utils.js";
import { searchParts, getPart, addToCart } from "./admin-parts.js";
import { startBarcodes, barcodeInput } from "./admin-barcode.js";
import { $, showMessage, errorText, moveStock } from "./erp-common.js";
import { collection, query, orderBy, limit, onSnapshot, doc, setDoc, deleteDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let stock = new Map(); // 품번 → { n, s, d, qty, min }
let moves = [];
let selected = null;   // 입출고할 부품
let unsubscribes = [];
let scanned = false;   // 바코드로 쌓는 중 (저장 전에 다른 부품으로 바뀌지 않게)

export const isTracked = (n) => stock.has(n);
export const stockQty = (n) => stock.get(n)?.qty ?? null;

const isLow = (item) => item.qty < 0 || (item.min > 0 && item.qty < item.min);

function renderSearch() {
  const found = searchParts($('stockSearch').value, 10);
  $('stockSearchResults').innerHTML = found.map((p) => `<button type="button" data-n="${escapeHtml(p.n)}" class="block w-full text-left text-xs px-3 py-2 hover:bg-ivory border-b border-gray-100"><b>${escapeHtml(p.s)}</b> ${escapeHtml(p.d)}</button>`).join('');
}

function select(n, focus = true) {
  const item = stock.get(n) || getPart(n);
  if (!item) return;
  selected = { n, s: item.s, d: item.d };
  scanned = false;
  $('stockSelected').textContent = `${item.s} · ${item.d} (현재 ${stockQty(n) ?? 0}개)`;
  $('stockForm').classList.remove('hidden');
  $('stockSearch').value = '';
  renderSearch();
  showMessage('stockMessage', '');
  // 스캐너로 찍는 중에는 검색칸에 남아 있어야 다음 바코드를 받음
  if (focus) $('stockQty').focus();
}

function closeForm() {
  selected = null;
  scanned = false;
  $('stockQty').value = '';
  $('stockReason').value = '';
  $('stockForm').classList.add('hidden');
}

// 바코드: 처음 찍으면 수량 1, 같은 부품을 다시 찍으면 1씩 늘어남. [저장]을 눌러야 반영
const barcode = barcodeInput(
  { search: 'stockSearch', scan: 'stockScanBtn', close: 'stockCameraCloseBtn', box: 'stockCameraBox', view: 'stockCameraView', message: 'stockBarcodeMessage', undo: 'stockBarcodeUndoBtn' },
  {
    onCode: () => renderSearch(),
    addPart(part) {
      const same = selected?.n === part.n;
      if (selected && !same && scanned) {
        return { text: `${selected.s} 수량을 먼저 [저장]하거나 [취소]해 주세요.`, isError: true, added: false };
      }
      const qty = same ? (Number($('stockQty').value) || 0) + 1 : 1;
      if (!same) select(part.n, false);
      scanned = true;
      $('stockQty').value = qty;
      return { text: `${part.s} 수량 ${qty}`, added: true };
    },
  },
);

async function submitMove(e) {
  e.preventDefault();
  if (!selected) return;
  const type = $('stockType').value;
  const value = Number($('stockQty').value);
  if (!Number.isInteger(value) || value < 0 || (type !== '조정' && value === 0)) {
    return showMessage('stockMessage', '수량을 확인해 주세요.', true);
  }
  const reason = $('stockReason').value.trim();
  $('stockSubmitBtn').disabled = true;
  try {
    await runTransaction(db, async (tx) => {
      // 조정은 실제 세어 본 수량을 입력하므로 현재 수량과의 차이를 반영
      let delta = type === '출고' ? -value : value;
      if (type === '조정') {
        const snap = await tx.get(doc(db, 'stock', selected.n));
        delta = value - (snap.data()?.qty || 0);
      }
      moveStock(tx, { ...selected, delta }, type, reason);
    });
    showMessage('stockMessage', `${selected.s} ${type} 처리했습니다.`);
    closeForm();
    barcode.reset();
    // PC에서는 바로 다음 바코드를 찍을 수 있게 함
    if (matchMedia('(pointer: fine)').matches) $('stockSearch').focus();
  } catch (err) {
    console.error(err);
    showMessage('stockMessage', '저장 실패: ' + errorText(err), true);
  } finally {
    $('stockSubmitBtn').disabled = false;
  }
}

function renderStock() {
  const all = [...stock.values()].sort((a, b) => String(a.s).localeCompare(String(b.s), 'en', { numeric: true }));
  const low = all.filter(isLow);
  const term = $('stockFilter').value.trim().toLowerCase();
  const rows = all.filter((i) => (!$('stockLowOnly').checked || isLow(i)) && (!term || `${i.n} ${i.s} ${i.d}`.toLowerCase().includes(term)));
  $('stockSummary').textContent = `관리 중인 부품 ${all.length}종 · 부족 ${low.length}종`;
  $('stockEmpty').classList.toggle('hidden', rows.length > 0);
  $('stockWrap').classList.toggle('hidden', !rows.length);
  $('stockRows').innerHTML = rows.map((i) => `<tr>
    <td data-label="SKU" class="px-4 py-3 whitespace-nowrap"><div><div class="font-semibold">${escapeHtml(i.s)}</div><div class="text-xs text-gray-400">${escapeHtml(i.n)}</div></div></td>
    <td data-label="부품명" class="px-4 py-3">${escapeHtml(i.d)}</td>
    <td data-label="보유" class="px-4 py-3 md:text-right whitespace-nowrap"><div><b>${Number(i.qty) || 0}</b>${isLow(i) ? ' <span class="text-[11px] rounded px-1.5 py-0.5 bg-copper text-ink">부족</span>' : ''}</div></td>
    <td data-label="최소 수량" class="px-4 py-3"><input type="number" min="0" step="1" value="${Number(i.min) || 0}" data-n="${escapeHtml(i.n)}" class="stockMin w-20 border border-gray-200 rounded px-2 py-1 text-sm"></td>
    <td data-label="" class="px-4 py-3 whitespace-nowrap"><div class="flex gap-3">
      <button type="button" data-n="${escapeHtml(i.n)}" class="stockPick text-xs text-ink underline">입출고</button>
      <button type="button" data-n="${escapeHtml(i.n)}" class="stockOrder text-xs text-ink underline">발주 담기</button>
      <button type="button" data-n="${escapeHtml(i.n)}" class="stockDelete text-xs text-red-500 hover:underline">삭제</button>
    </div></td>
  </tr>`).join('');
}

function renderMoves() {
  $('stockMoveEmpty').classList.toggle('hidden', moves.length > 0);
  $('stockMoves').innerHTML = moves.map((m) => {
    const date = m.createdAt?.toDate ? m.createdAt.toDate().toLocaleString('ko-KR') : '-';
    return `<li class="flex flex-wrap gap-x-3 py-1.5 border-b border-gray-100"><span class="text-gray-400">${date}</span><b>${escapeHtml(m.s || m.n)}</b><span>${escapeHtml(m.type)} ${m.delta > 0 ? '+' : ''}${Number(m.delta)}</span><span class="text-gray-500">${escapeHtml(m.reason)}</span></li>`;
  }).join('');
}

$('stockSearch').addEventListener('input', renderSearch);
$('stockSearchResults').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (btn) barcode.pick(btn.dataset.n);
});
$('stockForm').addEventListener('submit', submitMove);
$('stockCancelBtn').addEventListener('click', () => { closeForm(); barcode.reset(); });
$('stockFilter').addEventListener('input', renderStock);
$('stockLowOnly').addEventListener('change', renderStock);
$('stockRows').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const { n } = btn.dataset;
  const item = stock.get(n);
  if (btn.matches('.stockPick')) {
    select(n);
    $('stockForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else if (btn.matches('.stockOrder')) {
    const added = addToCart(n);
    showMessage('stockListMessage', added ? `${item.s} 부품 발주 목록에 담았습니다.` : '부품 목록에 없는 품번이라 담지 못했습니다.', !added);
  } else if (btn.matches('.stockDelete') && confirm(`${item.s} 를 재고 관리에서 삭제할까요? (이력은 남습니다)`)) {
    try { await deleteDoc(doc(db, 'stock', n)); }
    catch (err) { showMessage('stockListMessage', '삭제 실패: ' + errorText(err), true); }
  }
});
$('stockRows').addEventListener('change', async (e) => {
  if (!e.target.matches('.stockMin')) return;
  const min = Math.max(0, Math.floor(Number(e.target.value)) || 0);
  try { await setDoc(doc(db, 'stock', e.target.dataset.n), { min }, { merge: true }); }
  catch (err) { showMessage('stockListMessage', '저장 실패: ' + errorText(err), true); }
});

export function startStock() {
  if (unsubscribes.length) return;
  startBarcodes();
  const onError = (err) => {
    console.error(err);
    $('stockSummary').textContent = '재고를 불러올 수 없습니다. ' + errorText(err);
  };
  unsubscribes = [
    onSnapshot(collection(db, 'stock'), (snap) => {
      stock = new Map(snap.docs.map((d) => [d.id, { qty: 0, min: 0, ...d.data(), n: d.id }]));
      renderStock();
    }, onError),
    onSnapshot(query(collection(db, 'stockMoves'), orderBy('createdAt', 'desc'), limit(50)), (snap) => {
      moves = snap.docs.map((d) => d.data());
      renderMoves();
    }, onError),
  ];
}

export function stopStock() {
  unsubscribes.forEach((off) => off());
  unsubscribes = [];
  stock = new Map();
  moves = [];
  closeForm();
  barcode.reset();
  renderStock();
  renderMoves();
}

// 관리자 재고·정산 화면이 함께 쓰는 함수
import { db } from "./firebase-config.js";
import { toCsv } from "./erp-calc.js";
import { collection, doc, increment, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const $ = (id) => document.getElementById(id);
export const won = (v) => v == null ? '-' : v.toLocaleString('ko-KR') + '원';
export const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD

export const errorText = (err) => err.code === 'permission-denied'
  ? 'Firestore 규칙에 stock, stockMoves, settlements 항목이 없을 수 있습니다. 설정가이드.md의 규칙을 콘솔에 게시해 주세요.'
  : err.message;

export function showMessage(id, text, isError = false) {
  const el = $(id);
  el.textContent = text;
  el.className = `text-xs mt-2 ${isError ? 'text-red-500' : 'text-gray-500'}${text ? '' : ' hidden'}`;
}

// 트랜잭션(또는 배치) 안에서 재고를 증감하고 이력을 남김
export function moveStock(tx, { n, s, d, delta }, type, reason) {
  tx.set(doc(db, 'stock', n), { n, s: s || '', d: d || '', qty: increment(delta), updatedAt: serverTimestamp() }, { merge: true });
  tx.set(doc(collection(db, 'stockMoves')), { n, s: s || '', type, delta, reason, createdAt: serverTimestamp() });
}

export function downloadCsvFile(name, rows) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

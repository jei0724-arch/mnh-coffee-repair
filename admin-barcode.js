// 바코드 → 부품 연결과 카메라 스캔
// 품번·SKU가 아닌 바코드는 한 번 연결해 두면 다음부터 바로 인식한다 (parts/barcodes 문서, 관리자만)
import { db } from "./firebase-config.js";
import { findByCode, getPart } from "./admin-parts.js";
import { doc, onSnapshot, setDoc, deleteField } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LIBRARY = 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';
const INTEGRITY = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';

const ref = () => doc(db, 'parts', 'barcodes');
let links = {}; // 바코드 → 품번
let unsubscribe = null;

export function startBarcodes() {
  unsubscribe ||= onSnapshot(ref(), (snap) => { links = snap.data()?.map || {}; }, (err) => console.error(err));
}
export function stopBarcodes() {
  unsubscribe?.();
  unsubscribe = null;
  links = {};
}

// 직접 연결해 둔 것 → 품번·SKU 순서로 찾음
export function resolveBarcode(code) {
  if (Object.hasOwn(links, code) && getPart(links[code])) return { part: getPart(links[code]), linked: true };
  return { part: findByCode(code), linked: false };
}

export const linkBarcode = (code, n) => setDoc(ref(), { map: { [code]: n } }, { merge: true });
export const unlinkBarcode = (code) => setDoc(ref(), { map: { [code]: deleteField() } }, { merge: true });

// ── 카메라 ──
let loading = null;
function loadLibrary() {
  loading ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = LIBRARY;
    script.integrity = INTEGRITY;
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => { loading = null; script.remove(); reject(new Error('스캔 기능을 불러오지 못했습니다.')); };
    document.head.appendChild(script);
  });
  return loading;
}

let scanner = null;

export async function stopCamera(boxId) {
  const current = scanner;
  scanner = null;
  document.getElementById(boxId).classList.add('hidden');
  if (!current) return;
  try {
    await current.stop();
    current.clear();
  } catch { /* 이미 멈춘 경우 */ }
}

// 바코드 1개를 읽으면 카메라를 끄고 onCode 호출
export async function startCamera(boxId, viewId, onCode) {
  if (scanner) return;
  document.getElementById(boxId).classList.remove('hidden');
  try {
    await loadLibrary();
    const current = new window.Html5Qrcode(viewId);
    scanner = current;
    let done = false;
    await current.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: (w, h) => ({ width: Math.floor(w * 0.9), height: Math.floor(h * 0.5) }) },
      async (text) => {
        if (done) return;
        done = true;
        await stopCamera(boxId);
        onCode(text.trim());
      },
    );
    // 켜지는 사이에 닫기를 누른 경우
    if (scanner !== current) { await current.stop(); current.clear(); }
  } catch (err) {
    await stopCamera(boxId);
    throw err;
  }
}

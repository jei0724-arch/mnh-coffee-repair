// 바코드 → 부품 연결과 카메라 스캔
// 품번·SKU가 아닌 바코드는 한 번 연결해 두면 다음부터 바로 인식한다 (parts/barcodes 문서, 관리자만)
import { db } from "./firebase-config.js";
import { findByCode, getPart } from "./admin-parts.js";
import { barcodeAcceptor } from "./erp-calc.js";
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

// 같은 바코드가 연속으로 확인되면 카메라를 끄고 onCode 호출
export async function startCamera(boxId, viewId, onCode) {
  if (scanner) return;
  document.getElementById(boxId).classList.remove('hidden');
  try {
    await loadLibrary();
    // 부품 라벨에 거의 없고 일부만 잘못 읽히기 쉬운 형식(ITF, Codabar)은 제외
    const F = window.Html5QrcodeSupportedFormats;
    const current = new window.Html5Qrcode(viewId, {
      formatsToSupport: [F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.QR_CODE, F.DATA_MATRIX],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true }, // 휴대폰 내장 인식기가 있으면 사용
      verbose: false,
    });
    scanner = current;
    let done = false;
    const accept = barcodeAcceptor((text) => !!resolveBarcode(text).part);
    await current.start(
      { facingMode: 'environment' },
      {
        fps: 10,
        // 라벨의 바코드 하나만 들어가도록 세로를 좁게
        qrbox: (w, h) => ({ width: Math.floor(w * 0.9), height: Math.max(60, Math.floor(h * 0.3)) }),
        videoConstraints: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      },
      async (text) => {
        if (done || !accept(text.trim())) return;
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

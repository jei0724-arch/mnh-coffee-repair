// 바코드 → 부품 연결과 카메라 스캔
// 품번·SKU가 아닌 바코드는 한 번 연결해 두면 다음부터 바로 인식한다 (parts/barcodes 문서, 관리자만)
import { db } from "./firebase-config.js";
import { findByCode, getPart } from "./admin-parts.js";
import { barcodeAcceptor } from "./erp-calc.js";
import { $, showMessage, errorText } from "./erp-common.js";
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
let scannerBox = ''; // 카메라를 켠 화면

export async function stopCamera(boxId) {
  document.getElementById(boxId).classList.add('hidden');
  if (scannerBox !== boxId) return; // 다른 화면의 카메라는 건드리지 않음
  const current = scanner;
  scanner = null;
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
    scannerBox = boxId;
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

// ── 바코드 입력 화면 (정산·재고 공통) ──
// ids: search, scan, close, box, view, message, undo (요소 id)
// onCode: 입력된 글자를 검색칸에서 지운 뒤 호출. addPart(part): 부품을 담고 { text, isError, added } 반환
export function barcodeInput(ids, { onCode, addPart }) {
  let waiting = ''; // 부품과 연결을 기다리는 바코드
  let linked = '';  // 방금 인식한 연결 바코드 (해제 버튼용)

  function say(text, button = '', isError = false) {
    showMessage(ids.message, text, isError);
    $(ids.undo).textContent = button;
    $(ids.undo).classList.toggle('hidden', !button);
  }
  function clear() {
    waiting = '';
    linked = '';
    say('');
  }

  function handle(code) {
    if (!code) return;
    clear();
    $(ids.search).value = '';
    onCode();
    if (/[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(code)) return say('한글이 섞였습니다. 키보드를 영문으로 바꾸고 다시 찍어 주세요.', '', true);
    const found = resolveBarcode(code);
    if (!found.part) {
      waiting = code;
      return say(`처음 보는 바코드(${code})입니다. 위 칸에서 부품을 검색해 선택하면 연결됩니다.`, '연결 안 함');
    }
    const result = addPart(found.part);
    linked = found.linked ? code : '';
    say(`${result.text} (읽은 번호 ${code})`, found.linked ? '잘못 연결됨: 해제' : '', result.isError);
  }

  // 검색 결과에서 고른 부품. 연결을 기다리는 바코드가 있으면 함께 저장
  async function pick(n) {
    const code = waiting;
    clear();
    const part = getPart(n);
    if (!part) return;
    const result = addPart(part);
    if (!code) return;
    if (!result.added) { waiting = code; return say(result.text, '연결 안 함', true); }
    try {
      await linkBarcode(code, n);
      say(`바코드(${code})를 ${part.s} 부품에 연결했습니다.`);
    } catch (err) {
      console.error(err);
      say('바코드 연결 저장 실패: ' + errorText(err), '', true);
    }
  }

  // 바코드 스캐너는 글자를 입력한 뒤 Enter를 보냄
  $(ids.search).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.isComposing) handle(e.target.value.trim());
  });
  $(ids.scan).addEventListener('click', async () => {
    clear();
    try {
      await startCamera(ids.box, ids.view, handle);
    } catch (err) {
      console.error(err);
      say('카메라를 켤 수 없습니다. 브라우저의 카메라 권한을 확인해 주세요.', '', true);
    }
  });
  $(ids.close).addEventListener('click', () => stopCamera(ids.box));
  $(ids.undo).addEventListener('click', async () => {
    const code = linked;
    clear();
    if (!code) return;
    try {
      await unlinkBarcode(code);
      say('연결을 해제했습니다. 잘못 들어간 부품은 빼고 다시 찍어 주세요.');
    } catch (err) {
      console.error(err);
      say('해제 실패: ' + errorText(err), '', true);
    }
  });

  return {
    pick,
    reset() { clear(); stopCamera(ids.box); },
  };
}

// 접속 통계 (관리자 페이지): visit.js 가 남긴 pageviews 를 기간별로 모아 보여 줌
import { db } from "./firebase-config.js";
import { escapeHtml } from "./utils.js";
import { $ } from "./erp-common.js";
import { collection, query, where, orderBy, getDocs, Timestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const PAGE_NAMES = {
  '/': '홈', '/index.html': '홈', '/request.html': '수리 접수', '/contact.html': '문의하기',
  '/gallery.html': '수리 사례', '/case-detail.html': '수리 사례 상세',
  '/breville-870-repair.html': '브레빌 870 수리', '/jura-cleaning.html': '유라 분해세척', '/track.html': '접수 조회', '/confirm.html': '접수 완료',
};
const REF_NAMES = [
  [/naver/, '네이버'], [/google/, '구글'], [/daum|kakao/, '다음·카카오'], [/instagram/, '인스타그램'],
  [/facebook/, '페이스북'], [/youtube/, '유튜브'], [/bing/, '빙'],
];

const dayKey = (d) => d.toLocaleDateString('sv-SE');
const pageName = (p) => PAGE_NAMES[p.replace(/\/+$/, '') || '/'] || p;
const refName = (r) => !r ? '직접 방문·북마크' : (REF_NAMES.find(([re]) => re.test(r))?.[1] || r);

export function duration(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}분 ${sec % 60}초`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}

let loading = false;

export async function loadVisits() {
  if (loading) return;
  loading = true;
  const days = Number($('visitsRange').value);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  $('visitsMessage').textContent = '불러오는 중…';
  $('visitsMessage').className = 'text-xs mt-2 text-gray-500';
  try {
    const snap = await getDocs(query(collection(db, 'pageviews'), where('t', '>=', Timestamp.fromDate(start)), orderBy('t')));
    const rows = snap.docs.map((d) => {
      const x = d.data();
      return { v: x.v, s: x.s, p: x.p || '/', r: x.r || '', m: !!x.m, t: x.t.toDate(), dur: Number(x.dur) || 0 };
    });
    render(rows, start, days);
    $('visitsMessage').textContent = rows.length ? `${new Date().toLocaleTimeString('ko-KR')} 기준` : '아직 기록이 없습니다. 홈페이지를 열어 봐도 계속 0건이면 Firestore 규칙에 pageviews 항목이 게시됐는지 확인해 주세요(설정가이드.md "접속 통계").';
  } catch (err) {
    $('visitsMessage').textContent = err.code === 'permission-denied'
      ? 'Firestore 규칙에 pageviews 항목이 없습니다. 설정가이드.md의 "접속 통계" 규칙을 콘솔에 게시해 주세요.'
      : err.message;
    $('visitsMessage').className = 'text-xs mt-2 text-red-500';
  } finally {
    loading = false;
  }
}

function group(rows, keyFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

function render(rows, start, days) {
  const sessions = group(rows, (r) => r.s);
  const visitors = new Set(rows.map((r) => r.v));
  const sessionTimes = [...sessions.values()].map((list) => list.reduce((a, r) => a + r.dur, 0));
  const avgTime = sessionTimes.length ? sessionTimes.reduce((a, b) => a + b, 0) / sessionTimes.length : 0;
  const bounce = sessions.size ? [...sessions.values()].filter((l) => l.length === 1).length / sessions.size : 0;
  const recent = new Set(rows.filter((r) => Date.now() - r.t < 30 * 60 * 1000).map((r) => r.v));
  const mobile = sessions.size ? [...sessions.values()].filter((l) => l[0].m).length / sessions.size : 0;

  const box = (label, value, note = '') => `<div class="bg-white rounded border border-gray-100 p-4"><div class="text-xs text-gray-400">${label}</div><div class="text-lg font-bold mt-1">${value}</div>${note ? `<div class="text-[11px] text-gray-400 mt-0.5">${note}</div>` : ''}</div>`;
  $('visitsStats').innerHTML = box('방문자', `${visitors.size.toLocaleString()}명`, '같은 기기·브라우저는 1명')
    + box('방문 수', `${sessions.size.toLocaleString()}회`)
    + box('페이지뷰', `${rows.length.toLocaleString()}회`, sessions.size ? `방문당 ${(rows.length / sessions.size).toFixed(1)}페이지` : '')
    + box('평균 머문 시간', duration(avgTime), '한 번 방문할 때')
    + box('한 페이지만 보고 나감', `${Math.round(bounce * 100)}%`)
    + box('최근 30분 방문자', `${recent.size}명`, `모바일 ${Math.round(mobile * 100)}% · PC ${100 - Math.round(mobile * 100)}%`);

  // 날짜별 방문자
  const byDay = group(rows, (r) => dayKey(r.t));
  const dayList = Array.from({ length: days }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const list = byDay.get(dayKey(d)) || [];
    return { label: `${d.getMonth() + 1}/${d.getDate()}`, visitors: new Set(list.map((r) => r.v)).size, views: list.length };
  });
  $('visitsDaily').innerHTML = bars(dayList, (d) => `${d.label} · 방문자 ${d.visitors}명 · 페이지뷰 ${d.views}회`, days > 31 ? 7 : days > 14 ? 3 : 1);

  // 시간대별 방문 (방문 시작 시각 기준)
  const hours = Array.from({ length: 24 }, (_, h) => ({ label: `${h}시`, visitors: 0 }));
  for (const list of sessions.values()) hours[list[0].t.getHours()].visitors++;
  $('visitsHourly').innerHTML = bars(hours, (h) => `${h.label} · 방문 ${h.visitors}회`, 3);

  // 페이지별
  const pages = [...group(rows, (r) => pageName(r.p)).entries()]
    .map(([name, list]) => ({ name, views: list.length, avg: list.reduce((a, r) => a + r.dur, 0) / list.length }))
    .sort((a, b) => b.views - a.views);
  $('visitsPages').innerHTML = table(['페이지', '조회', '평균 머문 시간'], pages.map((p) => [escapeHtml(p.name), `${p.views}회`, duration(p.avg)]));

  // 유입 경로 (방문의 첫 페이지 기준)
  const refs = [...group([...sessions.values()].map((l) => l[0]), (r) => refName(r.r)).entries()]
    .map(([name, list]) => ({ name, count: list.length }))
    .sort((a, b) => b.count - a.count);
  $('visitsRefs').innerHTML = table(['어디서 왔나', '방문', '비율'], refs.map((r) => [escapeHtml(r.name), `${r.count}회`, `${Math.round(r.count / sessions.size * 100)}%`]));
}

function bars(list, tip, labelEvery) {
  const max = Math.max(1, ...list.map((d) => d.visitors));
  return `<div class="flex items-end gap-[2px] h-36">${list.map((d) => `<div class="flex-1 h-full flex flex-col justify-end items-center group relative" title="${tip(d)}">
      <span class="text-[10px] text-gray-500 mb-0.5 ${d.visitors && list.length <= 31 ? '' : 'invisible'}">${d.visitors}</span>
      <div class="w-full max-w-[28px] rounded-t-sm bg-copper group-hover:bg-ink" style="height:${d.visitors ? Math.max(2, d.visitors / max * 100) : 0}%"></div>
    </div>`).join('')}</div>
    <div class="flex gap-[2px] border-t border-gray-200 pt-1">${list.map((d, i) => `<div class="flex-1 text-center text-[10px] text-gray-400 whitespace-nowrap overflow-visible">${i % labelEvery === 0 ? d.label : ''}</div>`).join('')}</div>`;
}

function table(head, rows) {
  if (!rows.length) return '<p class="text-xs text-gray-400">기록이 없습니다.</p>';
  return `<table class="w-full text-sm"><thead><tr class="text-xs text-gray-400 text-left">${head.map((h, i) => `<th class="pb-2 font-normal ${i ? 'text-right' : ''}">${h}</th>`).join('')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${rows.map((r) => `<tr>${r.map((c, i) => `<td class="py-2 ${i ? 'text-right whitespace-nowrap' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

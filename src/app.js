// 의류관리 앱 UI
const STORE_KEY = 'clothes-db-v1';
const $app = document.getElementById('app');
const $top = document.getElementById('top');
const $nav = document.getElementById('nav');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => Math.round(x * 100) + '%';
const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

let db, storageOK = true, seededNow = false;
let lastSavedJson = null; // 마지막으로 저장된 현재본 (이전본 만들 때 사용)

// ---------- 저장 ----------
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { lastSavedJson = raw; return JSON.parse(raw); }
  } catch (e) { storageOK = false; }
  seededNow = true;
  return buildSeedDB();
}
function save() {
  normalizeItemStates(db);
  normalizeSeasonTargets(db);
  syncTerms(db);
  normalizeDailyChecks(db);
  keepPrevVersion(lastSavedJson);
  db.meta.updated = new Date().toISOString();
  sortColors(db.colors);
  const json = JSON.stringify(db);
  try { localStorage.setItem(STORE_KEY, json); lastSavedJson = json; storageOK = true; return true; }
  catch (e) { storageOK = false; return false; }
}
function checkStorage() {
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); } catch (e) { storageOK = false; }
}

// ---------- 공통 ----------
const groupById = (id) => db.groups.find((g) => g.id === id);
const itemById = (id) => db.items.find((i) => i.id === id);
const colorHex = (name) => (db.colors.find((c) => c.name === name) || {}).hex || '#888888';
const typeGroups = (type = db.viewType) => db.groups.filter((g) => g.type === type).sort((a, b) => a.order - b.order);
const groupItems = (gid) => db.items.filter((i) => i.groupId === gid).sort((a, b) => a.order - b.order);
const nextOrder = (gid) => Math.max(0, ...groupItems(gid).map((i) => i.order)) + 1;

// 그룹 소속 의류들의 이번 시즌 사용일(실제) + 착용예정, 날짜순
function groupDates(items) {
  const ids = new Set(items.map((i) => i.id));
  const sid = items[0] && db.currentSeason[items[0].type];
  return db.usage.filter((u) => ids.has(u.itemId) && (u.planned || u.seasonId === sid)).sort((a, b) => a.date.localeCompare(b.date));
}
const datesHtml = (list) => list.length
  ? `<div class="dates">${list.map((u) => (u.planned ? planSpan(u, 'p') : `<span>${md(u.date)}</span>`)).join('')}</div>`
  : '<div class="dates muted">사용일 없음</div>';
// 예정일 표시: 빨간색, 누르면 확정/변경/삭제 창 (날짜가 지난 예정일은 '!' 표시)
const planSpan = (u, cls = 'pl') => `<span class="${cls} pu" data-pu="${u.id}">${md(u.date)}${u.date <= todayStr() ? '!' : ''}</span>`;
function usageBar(st, ratio, dates) {
  return `<div class="row" style="margin-top:6px"><div class="grow"><div class="bar" style="margin:0"><i style="width:${Math.min(100, st.pct * 100)}%"></i>${ratio != null ? `<s style="left:${ratio * 100}%"></s>` : ''}</div></div>
    <span class="muted" style="white-space:nowrap"><b style="color:var(--text)">${st.cur}</b>/${st.tg}회 ${pct(st.pct)} · 달성 ${st.ach}/${st.n}</span></div>` + datesHtml(dates);
}
const nextId = (prefix, arr, len) => prefix + String(Math.max(0, ...arr.map((x) => Number(x.id.slice(prefix.length)) || 0)) + 1).padStart(len, '0');

function textOn(hex) {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) || 0);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111' : '#fff';
}
function chipStyle(item) {
  if (!item.active) return 'background:var(--chip-off);color:#bbb';
  const hex = colorHex(item.color);
  let bg = hex;
  if (/stripe/i.test(item.color)) bg = `repeating-linear-gradient(90deg, ${hex} 0 5px, #cfd3da 5px 6px)`;
  return `background:${bg};color:${textOn(hex)}`;
}
// 옷 모양(색 상자): Length로 정하고, 빈칸이면 종류로 짐작 (데이터는 바꾸지 않음)
function shapeOf(it) {
  const ln = it.length || '', k = it.kind || '', hd = String(it.hood || '').trim().toLowerCase();
  // 길이: Length로, 빈칸이면 종류로 짐작. 허리줄은 웨이스트밴드만
  const len = /^vest$/i.test(ln.trim()) ? 'vest' : /long/i.test(ln) ? 'long' : /rbd|waist/i.test(ln) ? 'waist' : /short/i.test(ln) ? 'short' : /med/i.test(ln) ? 'medium'
    : /coat|trench/i.test(k) ? 'long' : /blouson/i.test(k) ? 'short' : 'medium';
  // 목 모양: Hood 값마다 설정에서 고른 것(db.neck, 없으면 일반). Hood 칸이 비었으면 종류가 Coat·Trench·Suit면 칼라, 아니면 일반
  const neck = hd ? (db.neck?.[hd] || 'plain') : /coat|trench|suit/i.test(k) ? 'collar' : 'plain';
  return len + '-' + neck;
}
const chip = (item, cls = '', label = '') => `<span class="chipw"><span class="chip ${cls} shp shp-${shapeOf(item)}" style="${chipStyle(item)}">${label}</span></span>`;
const badges = (it) =>
  (it.nx === 'New' ? '<span class="badge b-new">New</span>' : '') +
  (it.nx === 'Ex' ? '<span class="badge b-ex">처분예정</span>' : '') +
  (!it.active ? '<span class="badge b-off">비활성</span>' : '');
const itemTitle = (it) => `${esc(it.brand)} · ${esc(it.color)}`;
// 구입연도 표시: 2자리 (5 → 05)
const yr2 = (yr) => (yr !== '' && yr != null ? String(yr).padStart(2, '0') : '');
const itemSub = (it) => [it.kind, it.material, yr2(it.yr)].filter(Boolean).map(esc).join(' · ');
// 의류를 구별할 수 있도록 모든 속성을 한 줄로
const specLine = (it) => [it.kind, it.hood, it.length, it.fit, it.pad, it.pocket, it.material, yr2(it.yr)]
  .filter(Boolean).map(esc).join(' · ');
// 사용일 짧게: 같은 달이면 월은 처음 한 번만 (9/16,21 · 9/30,10/1,6). 예정일은 빨간색, 누르면 예정일 창
function shortDates(list) {
  let pm = '';
  return list.map((u) => {
    const m = u.date.slice(5, 7);
    const t = (m === pm ? '' : Number(m) + '/') + Number(u.date.slice(8));
    pm = m;
    return u.planned ? `<span class="pl pu" data-pu="${u.id}">${t}${u.date <= todayStr() ? '!' : ''}</span>` : t;
  }).join(',<wbr>');
}
const itemDates = (it, s = itemStats(db, it)) => shortDates([...s.used, ...s.planned].sort((a, b) => a.date.localeCompare(b.date)));
// 색 상자 안 표시: N(New), Ex(처분예정), Off(비활성)
const chipLabel = (it) => (!it.active ? 'Off' : it.nx === 'Ex' ? 'Ex' : it.nx === 'New' ? 'N' : '');
// 홈과 그룹 상세 상단에서 같은 크기·브랜드 상태 표시를 사용한다.
const garmentUsageState = (stats, target) => stats.cur === 0 ? 'unworn' : stats.achieved ? (stats.cur > target ? 'exceeded' : 'achieved') : 'partial';
function usageCountHtml(it, stats) {
  const state = garmentUsageState(stats, it.tg);
  return `<div class="cnt is-${state}${stats.achieved ? ' ach' : ''}" title="${state === 'exceeded' ? '목표 초과' : stats.achieved ? '목표 달성' : ''}">${stats.cur}<span class="muted">/${it.tg}</span></div>`;
}
function garmentStrip(items) {
  return `<div class="boxes home-garments">${items.map((it) => {
    const stats = itemStats(db, it);
    const state = garmentUsageState(stats, it.tg);
    const hasPlan = stats.planned.length > 0;
    const label = { unworn: '미착용', achieved: '목표 달성', exceeded: '목표 초과', partial: '목표 미달' }[state];
    return `<span class="home-garment" data-garment="${esc(it.id)}" title="${esc(it.brand + ' ' + it.color)} · ${stats.cur}/${it.tg}회 · ${label}${hasPlan ? ` · 착용예정 ${stats.planned.length}건` : ''}"><i class="shp shp-${shapeOf(it)}" style="${chipStyle(it)}" aria-hidden="true"></i><span class="home-garment-brand is-${state}${hasPlan ? ' has-plan' : ''}">${esc(Array.from(it.brand || '').slice(0, 5).join(''))}</span></span>`;
  }).join('')}</div>`;
}
// opts: rowAttr(it, x) → 행 속성, sub(it, x) → 추천 사유 등 보조 설명(있을 때만 아래 줄 표시), right(it, x) → 오른쪽 칸, rowClass(it, x), headRight
// 순수 Flexbox·Grid 의류 표(47px): 좌측 3열은 2줄 중앙 정렬(Brand/Color · Hood/Material · Pad/Fit), 우측 2열 블록은 3줄 균등 분배(Type·Pkt / Model·Yr / Dates)
function itemTable(list, { rowAttr = () => '', sub = () => '', right = () => '', rowClass = () => '', headRight = '' } = {}) {
  let t = `<table class="ctbl"><thead><tr>` +
    `<th class="c-cc"></th>` +
    `<th class="c-mid"><div class="fg-left3"><div class="fg-col"><div>Brand</div><div>Color</div></div><div class="fg-col"><div>Hood</div><div>Material</div></div><div class="fg-col"><div>Pad</div><div>Fit</div></div></div>` +
    `<div class="fg-right2"><div class="fg-r2-line"><div>Type</div><div>Pkt</div></div><div class="fg-r2-line"><div>Model</div><div>Yr</div></div><div style="text-align:right">Dates</div></div></th>` +
    `<th class="rt">${headRight}</th></tr></thead><tbody>`;
  for (const x of list) {
    const it = x.it || x;
    const attr = rowAttr(it, x), cls = rowClass(it, x);
    const subHtml = sub(it, x);
    const datesHtml = itemDates(it, x.s);
    t += `<tr class="r1 ${cls}${subHtml ? ' has-sub' : ''}" ${attr}>` +
      `<td class="cc">${chip(it, 'xs', chipLabel(it))}</td>` +
      `<td class="c-mid"><div class="fg-left3">` +
      `<div class="fg-col"><div class="l1">${esc(it.brand) || '&nbsp;'}</div><div class="l2">${esc(it.color) || '&nbsp;'}</div></div>` +
      `<div class="fg-col"><div class="l1">${esc(it.hood) || '&nbsp;'}</div><div class="l2">${esc(it.material) || '&nbsp;'}</div></div>` +
      `<div class="fg-col"><div class="l1">${esc(it.pad) || '&nbsp;'}</div><div class="l2">${esc(it.fit) || '&nbsp;'}</div></div>` +
      `</div><div class="fg-right2">` +
      `<div class="fg-r2-line"><span class="fg-type">${esc(it.kind) || '&nbsp;'}</span><span class="fg-pkt">${esc(it.pocket) || '&nbsp;'}</span></div>` +
      `<div class="fg-r2-line"><span class="fg-model">${esc(it.model) || '&nbsp;'}</span><span class="fg-yr">${esc(yr2(it.yr)) || '&nbsp;'}</span></div>` +
      `<div class="r2-dates">${datesHtml || '&nbsp;'}</div>` +
      `</div></td>` +
      `<td class="rt">${right(it, x)}</td></tr>` +
      (subHtml ? `<tr class="r3 ${cls}"><td><div class="r3-sub">${subHtml}</div></td></tr>` : '');
  }
  return t + '</tbody></table>';
}

// 색상 정렬: 무채색(하양 → 회색 → 검정) 다음 유채색을 색상환 순서(빨주노초파남보)로
function hexHsl(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return { h, s, l };
}
function colorSortKey(hex) {
  const { h, s, l } = hexHsl(hex);
  if (s < 0.15 || l < 0.1 || l > 0.94) return 1 - l; // 무채색: 밝은 것부터 (0~1)
  return 1 + (h >= 345 ? h - 360 : h) / 360 + 0.0001 * (1 - l); // 유채색: 빨강(0°)부터 보라까지
}
const sortColors = (list) => list.sort((a, b) => colorSortKey(a.hex) - colorSortKey(b.hex) || a.name.localeCompare(b.name));

let toastTimer;
function toast(msg, undoFn) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(msg)}</span>` + (undoFn ? '<button>되돌리기</button>' : '');
  if (undoFn) el.querySelector('button').onclick = () => { undoFn(); el.remove(); };
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 4000);
}

function modal(html, onMount, onClose) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  function close() { bg.remove(); onClose?.(); }
  onMount?.(bg.querySelector('.modal'), close);
  return close;
}

// 그 구분 옷을 입을 수 있는 날인지 (FW 8월~다음 해 6월, SS 3월~11월). 아니면 안내하고 false
function okDate(it, date) {
  if (windowYear(it.type, date) != null) return true;
  alert(`${it.type} 옷은 ${WINDOW_TEXT[it.type]}에만 기록할 수 있습니다.\n(${md(date)}은 ${it.type} 기간이 아닙니다)`);
  return false;
}

// 해당 날짜에 이미 기록된 착용 의류 요약(실제·계획 포함)
function existingDayWearLabels(date, excludeItemId = null) {
  return db.usage
    .filter((u) => u.date === date && u.itemId !== excludeItemId)
    .map((u) => {
      const x = itemById(u.itemId);
      return x ? `${x.brand} ${x.color}(${u.planned ? '계획' : '실제'})` : null;
    })
    .filter(Boolean);
}

// 사용 기록 추가. 시즌은 날짜로 정함(그 기간의 시즌이 없으면 시즌 없이 기록 → 시즌을 만들면 자동으로 들어감). 같은 날 중복·기존 착용 의류가 있으면 경고 후 허용
function addUsage(itemId, date, { planned = date > todayStr(), memo = '', silent = false } = {}) {
  const it = itemById(itemId);
  if (!okDate(it, date)) return null;
  const sid = seasonForDate(db, it.type, date);
  if (db.usage.some((u) => u.itemId === itemId && u.date === date)) {
    if (!confirm(`⚠ ${it.brand} ${it.color}은(는) ${md(date)}에 이미 기록되어 있습니다.\n한 번 더 기록할까요?`)) return null;
  } else {
    const others = existingDayWearLabels(date, itemId);
    if (others.length && !confirm(`⚠ ${md(date)}에 이미 착용 의류가 있습니다: ${others.join(', ')}\n추가로 기록할까요?`)) return null;
  }
  const u = { id: nextId('U', db.usage, 4), date, itemId, seasonId: sid, planned, memo };
  db.usage.push(u);
  syncFinal(u); // 지난(종료된) 시즌 날짜면 그 최종본에도
  save();
  if (!silent) toast(`${md(date)} ${u.planned ? '계획' : '실제'} 기록: ${it.brand} ${it.color}`, () => { removeUsage(u.id); render(); });
  return u;
}

// 사용일 추가 창: 날짜와 실제/계획을 고른 뒤 저장
function askUsage(itemId, date = todayStr()) {
  const it = itemById(itemId);
  const kindOf = (d) => (d > todayStr() ? 'plan' : 'real');
  modal(`<h2>사용일 추가</h2>
    <div class="row" style="margin-bottom:10px">${chip(it, 'sm')}<div class="grow"><b>${esc(it.brand)}</b> · ${esc(it.color)} · <b>${esc(it.kind)}</b><div class="muted">${specLine(it)}</div></div></div>
    <form class="form" id="uf">
      <label>날짜</label><input type="date" name="date" value="${date}" required>
      <div class="usage-day-notice" id="uDayNotice" role="status" hidden></div>
      <label>구분</label>
      <div class="seg2"><button type="button" data-k="real">실제 착용</button><button type="button" data-k="plan">계획 (착용예정)</button></div>
      <div class="muted" id="ukHint" style="margin-top:6px"></div>
      <label>메모 (선택)</label><input name="memo" placeholder="행사, 날씨 등">
      <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" id="ucancel">취소</button><button class="btn pri">저장</button></div>
    </form>`, (m, close) => {
    const f = m.querySelector('#uf');
    let kind = kindOf(date);
    const paint = () => {
      m.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
      const d = f.date.value, today = todayStr();
      const notice = m.querySelector('#uDayNotice');
      const existing = d ? existingDayWearLabels(d) : [];
      notice.hidden = !existing.length;
      notice.textContent = existing.length ? `⚠ ${md(d)}에 이미 착용 의류가 있습니다: ${existing.join(', ')}` : '';
      m.querySelector('#ukHint').textContent =
        kind === 'plan' && d <= today ? '⚠ 계획은 내일 이후 날짜만 가능합니다.' :
        kind === 'real' && d > today ? '⚠ 실제 착용은 오늘까지의 날짜만 가능합니다.' :
        kind === 'plan' ? '빨간 날짜로 표시됩니다. 그날 입으면 날짜를 눌러 실제로 확정하세요.' : '';
    };
    m.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { kind = b.dataset.k; paint(); }));
    f.date.onchange = () => { kind = kindOf(f.date.value); paint(); };
    paint();
    m.querySelector('#ucancel').onclick = close;
    f.onsubmit = (e) => {
      e.preventDefault();
      const d = f.date.value, today = todayStr();
      if (!d) return;
      if (kind === 'plan' && d <= today) return alert('계획은 내일 이후 날짜만 가능합니다.');
      if (kind === 'real' && d > today) return alert('실제 착용은 오늘까지의 날짜만 가능합니다.');
      if (addUsage(itemId, d, { planned: kind === 'plan', memo: f.memo.value.trim() })) { close(); render(); }
    };
  });
}
function removeUsage(uid) {
  const u0 = db.usage.find((u) => u.id === uid);
  db.usage = db.usage.filter((u) => u.id !== uid);
  syncFinal(u0, true); // 지난 시즌 기록이면 최종본에서도 지움
  save();
}

// 사용일 관리 창 (전체 표의 사용일 칸): 날짜 추가, 계획 → 실제 변경, 삭제
function manageDates(itemId) {
  const it = itemById(itemId);
  const sid = db.currentSeason[it.type];
  const restore = keepScroll();
  let toReal = null; // 실제로 바꾸는 중인 기록 ID
  const close = modal('<div id="dm"></div>', (m, close) => {
    const paint = () => {
      const list = db.usage.filter((u) => u.itemId === itemId && (u.planned || u.seasonId === sid)).sort((a, b) => a.date.localeCompare(b.date));
      m.querySelector('#dm').innerHTML = `<h2>사용일</h2>
        <div class="row" style="margin-bottom:8px">${chip(it, 'sm')}<div class="grow"><b>${esc(it.brand)}</b> · ${esc(it.color)} · <b>${esc(it.kind)}</b><div class="muted">${specLine(it)}</div></div></div>
        ${list.length ? list.map((u) => `<div class="list-date">
          <span class="grow">${md(u.date)} (${weekday(u.date)}) <span class="badge ${u.planned ? 'b-plan' : 'b-new'}">${u.planned ? '계획' : '실제'}</span>${u.memo ? `<div class="muted">${esc(u.memo)}</div>` : ''}</span>
          ${toReal === u.id
            ? `<input type="date" id="rd" value="${u.date <= todayStr() ? u.date : todayStr()}" max="${todayStr()}" style="width:140px"><button class="btn sm pri" data-ok="${u.id}">확인</button>`
            : `${u.planned ? `<button class="btn sm" data-real="${u.id}">실제로 변경</button>` : ''}<button class="btn sm danger" data-del="${u.id}">삭제</button>`}
          </div>`).join('') : '<div class="muted">이번 시즌 사용일 없음</div>'}
        ${toReal ? '<div class="muted" style="margin-top:6px">실제로 입은 날짜를 고르세요 (오늘까지)</div>' : ''}
        <div class="row" style="margin-top:14px">${it.active ? '<button class="btn pri" id="dmAdd">+ 날짜 추가</button>' : ''}<span class="grow"></span><button class="btn" id="dmClose">닫기</button></div>`;
      m.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
        const u = db.usage.find((x) => x.id === b.dataset.del);
        if (confirm(`${md(u.date)} ${u.planned ? '계획' : '실제'} 기록을 삭제할까요?`)) { removeUsage(u.id); paint(); }
      }));
      m.querySelectorAll('[data-real]').forEach((b) => (b.onclick = () => { toReal = b.dataset.real; paint(); }));
      m.querySelector('[data-ok]')?.addEventListener('click', () => {
        const u = db.usage.find((x) => x.id === toReal);
        const d = m.querySelector('#rd').value;
        if (!d) return;
        if (d > todayStr()) return alert('실제 착용은 오늘까지의 날짜만 가능합니다.');
        if (!okDate(it, d)) return;
        if (db.usage.some((x) => x !== u && x.itemId === itemId && x.date === d) && !confirm(`⚠ ${md(d)}에 이미 기록되어 있습니다.
한 번 더 기록할까요?`)) return;
        Object.assign(u, { date: d, planned: false, seasonId: seasonForDate(db, it.type, d) });
        syncFinal(u);
        save(); toReal = null; paint();
        toast(`${md(d)} 실제 착용으로 변경: ${it.brand} ${it.color}`);
      });
      m.querySelector('#dmAdd')?.addEventListener('click', () => { close(); askUsage(itemId); });
      m.querySelector('#dmClose').onclick = close;
    };
    paint();
  }, restore);
}

// 화면을 다시 그린 뒤 보던 위치(위아래, 표 좌우)로 돌아가는 함수를 돌려줌
function keepScroll() {
  const y = scrollY, x = document.querySelector('.tblwrap')?.scrollLeft || 0;
  return () => {
    render();
    const t = document.querySelector('.tblwrap');
    if (t) t.scrollLeft = x;
    window.scrollTo(0, y);
  };
}

// 예정일 창: 실제로 확정(날짜 선택), 예정일 변경, 삭제. 예정일은 날짜가 지나도 자동으로 바뀌지 않음
function planAction(uid) {
  const u = db.usage.find((x) => x.id === uid);
  if (!u) return;
  const it = itemById(u.itemId);
  const today = todayStr();
  const past = u.date <= today;
  modal(`<h2>착용예정 ${md(u.date)} (${weekday(u.date)})${past ? ' <span class="badge b-plan">확인 필요</span>' : ''}</h2>
    <div class="row" style="margin-bottom:10px">${chip(it, 'sm')}<div class="grow"><b>${esc(it.brand)}</b> · ${esc(it.color)} · <b>${esc(it.kind)}</b><div class="muted">${specLine(it)}</div></div></div>
    ${u.memo ? `<div class="muted" style="margin-bottom:8px">메모: ${esc(u.memo)}</div>` : ''}
    <div class="form">
      <label>실제로 입은 날짜 (오늘까지)</label>
      <div class="row"><input type="date" id="paReal" value="${past ? u.date : today}" max="${today}" style="flex:1"><button class="btn pri" id="paOk">실제로 확정</button></div>
      <label>예정일 바꾸기 (내일 이후)</label>
      <div class="row"><input type="date" id="paPlan" value="${past ? addDays(today, 1) : u.date}" min="${addDays(today, 1)}" style="flex:1"><button class="btn" id="paMove">예정일 변경</button></div>
    </div>
    <div class="row" style="margin-top:16px"><button class="btn danger" id="paDel">예정 삭제</button><span class="grow"></span><button class="btn" id="paClose">닫기</button></div>`, (m, close) => {
    m.querySelector('#paClose').onclick = close;
    m.querySelector('#paOk').onclick = () => {
      const d = m.querySelector('#paReal').value;
      if (!d) return;
      if (d > todayStr()) return alert('실제 착용은 오늘까지의 날짜만 가능합니다.');
      if (!okDate(it, d)) return;
      if (db.usage.some((x) => x !== u && x.itemId === u.itemId && x.date === d) && !confirm(`⚠ ${it.brand} ${it.color}은(는) ${md(d)}에 이미 기록되어 있습니다.\n한 번 더 기록할까요?`)) return;
      Object.assign(u, { date: d, planned: false, seasonId: seasonForDate(db, it.type, d) });
      syncFinal(u);
      save(); close();
      toast(`${md(d)} 실제 착용으로 확정: ${it.brand} ${it.color}`);
    };
    m.querySelector('#paMove').onclick = () => {
      const d = m.querySelector('#paPlan').value;
      if (!d || d <= todayStr()) return alert('예정일은 내일 이후 날짜만 가능합니다.');
      if (!okDate(it, d)) return;
      Object.assign(u, { date: d, seasonId: seasonForDate(db, it.type, d) }); save(); close();
      toast(`예정일 변경: ${md(d)} ${it.brand} ${it.color}`);
    };
    m.querySelector('#paDel').onclick = () => {
      if (!confirm(`${md(u.date)} 착용예정을 삭제할까요?`)) return;
      removeUsage(u.id); close();
    };
  }, keepScroll());
}
// 빨간 예정일을 누르면 어느 화면에서든 예정일 창 (행/카드 이동보다 먼저 처리)
document.addEventListener('click', (e) => {
  const subRow = e.target.closest('tr.r3');
  if (subRow && !e.target.closest('[data-pu],button,a')) {
    subRow.previousElementSibling?.click();
    return;
  }
  const p = e.target.closest('[data-pu]');
  if (!p) return;
  e.preventDefault(); e.stopPropagation();
  planAction(p.dataset.pu);
}, true);

// ---------- 라우팅 ----------
function go(hash) { location.hash = hash; }
window.addEventListener('hashchange', render);

function setTop({ title, back, seg, brand }) {
  $top.innerHTML =
    (back ? '<button class="back" id="backBtn" aria-label="뒤로">‹</button>' : '') +
    `<h1${brand ? ' class="brand"' : ''}>${esc(title)}</h1>` +
    (seg ? `<div class="seg">${['FW', 'SS'].map((t) => `<button data-t="${t}" class="${db.viewType === t ? 'on' : ''}">${t}</button>`).join('')}</div>` : '');
  if (back) document.getElementById('backBtn').onclick = () => (history.length > 1 ? history.back() : go('#/'));
  $top.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { db.viewType = b.dataset.t; save(); render(); }));
}
function setNav(active) {
  const tabs = [['#/', '⌂', '홈', 'home'], ['#/day', '✎', '날짜기록', 'day'], ['#/cal', '▦', '달력', 'cal'], ['#/settings', '⚙', '설정', 'settings']];
  $nav.innerHTML = tabs.map(([h, ic, t, k]) => `<a href="${h}" class="${active === k ? 'on' : ''}"><b>${ic}</b>${t}</a>`).join('');
}

function render() {
  normalizeItemStates(db);
  document.querySelector('.fab')?.remove();
  const [, view, arg, mode] = (location.hash || '#/').split('/');
  const views = { '': viewHome, group: viewGroup, item: viewItem, day: viewDay, wear: viewWear, checks: viewWearChecks, cal: viewCal, settings: viewSettings, end: viewEnd, past: viewPast, targets: viewTargets };
  if (view === 'day') viewDay(arg ? decodeURIComponent(arg) : undefined, mode === 'input');
  else (views[view] || viewHome)(arg ? decodeURIComponent(arg) : undefined);
  window.scrollTo(0, !view && homeSearch.active ? homeSearch.scrollY : 0);
}

// ---------- 홈 ----------
// 검색은 화면 상태로만 유지하며 새로 열면 초기화한다.
const homeSearch = { active: false, query: '', scope: 'current', scrollY: 0 };
window.addEventListener('scroll', () => {
  if (homeSearch.active && (location.hash || '#/') === '#/') homeSearch.scrollY = scrollY;
});
function searchItems(query, scope = homeSearch.scope) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return db.items.filter((it) => {
    if (scope !== 'all' && it.type !== db.viewType) return false;
    const fields = ['brand', 'color', 'model', 'kind', 'material', 'hood', 'length', 'fit', 'pad', 'pocket', 'memo'];
    const text = [...fields.map((f) => it[f] || ''), groupById(it.groupId)?.name || ''].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
function updateSearchResults() {
  const target = document.getElementById('searchResults');
  if (!target) return;
  if (!homeSearch.query.trim()) {
    target.innerHTML = '<div class="empty">브랜드, 색상, 모델명 등으로 의류를 검색하세요.</div>'; return;
  }
  const found = searchItems(homeSearch.query);
  let h = `<div class="section-t" role="status">검색 결과 ${found.length}벌</div>`;
  if (!found.length) h += '<div class="empty">검색 결과가 없습니다.</div>';
  for (const type of ['FW', 'SS']) for (const group of typeGroups(type)) {
    const items = found.filter((it) => it.groupId === group.id).sort((a, b) => a.order - b.order);
    if (!items.length) continue;
    h += `<div class="section-t">${type} · ${esc(group.name)} <span class="muted">${items.length}벌</span></div>` +
      itemTable(items, { rowAttr: (it) => `data-search-item="${esc(it.id)}"`, rowClass: (it) => it.active ? '' : 'off',
        right: (it) => { const s = itemStats(db, it); return `${s.cur}/${it.tg}`; } });
  }
  target.innerHTML = h;
  target.querySelectorAll('[data-search-item]').forEach((row) => (row.onclick = () => {
    homeSearch.scrollY = scrollY; go('#/item/' + row.dataset.searchItem);
  }));
}
function bindHomeSearch() {
  const input = document.getElementById('clothesSearch');
  if (!input) return;
  const update = () => { homeSearch.query = input.value; updateSearchResults(); };
  input.addEventListener('input', (e) => { if (!e.isComposing) update(); });
  input.addEventListener('compositionend', update);
  document.getElementById('searchScope').onchange = (e) => { homeSearch.scope = e.target.value; updateSearchResults(); };
  document.getElementById('clearSearch').onclick = () => {
    homeSearch.query = ''; homeSearch.active = false; homeSearch.scrollY = 0; render();
  };
  updateSearchResults();
}
let homeRecommendationsOpen = false;
// 실제·계획을 한 목록에 표시하고, 각 행에서 구분한다.
function wearListHtml(records, empty = '등록된 옷이 없습니다.', confirmToday = false) {
  return `<div class="card">${records.length ? records.map((u) => {
    const it = itemById(u.itemId);
    const group = confirmToday ? Array.from(groupById(it.groupId)?.name || '').slice(0, 5).join('') : '';
    const spec = [group, it.kind, it.pad, it.hood, it.length, it.fit, it.pocket, it.material].filter(Boolean).map(esc).join(' · ');
    const dateLabel = confirmToday ? `${md(u.date)}(${weekday(u.date)}) ${u.planned ? '계획' : '실제착용'}` : `${md(u.date)} (${weekday(u.date)}) · ${u.planned ? '계획' : '실제착용'}`;
    return `<a class="list-date plan1" data-wear="${esc(u.id)}" ${confirmToday && u.planned && u.date === todayStr() ? `data-pu="${esc(u.id)}"` : ''} href="#/item/${it.id}">${chip(it, 'sm')}<span class="grow ell"><b>${esc(it.brand)}</b>${spec ? ' · ' + spec : ''}</span><span class="pc">${itemStats(db, it).cur}/${it.tg}</span><span class="badge ${u.planned ? 'b-plan' : ''}">${dateLabel}${u.planned && u.date < todayStr() ? ' !' : ''}</span></a>`;
  }).join('') : `<div class="muted">${empty}</div>`}</div>`;
}
function viewHome() {
  setTop({ title: 'Silk Wardrobe', seg: true, brand: true }); // 앱 이름: 대문자 + 넓은 자간
  setNav('home');
  const type = db.viewType;
  const groups = typeGroups(type);
  const allItems = db.items.filter((i) => i.type === type && itemStateInfo(db, i).visible);
  const tot = groupStats(db, allItems);
  const prog = seasonProgress(db, type, tot.tg);
  // 미확정 착용 계획(오늘·미래·지난 계획)만 안내 메시지보다 먼저 표시한다. 오늘 확정된 실제착용과 빈 카드는 숨긴다.
  const today = todayStr();
  const wearing = db.usage.filter((u) => itemById(u.itemId)?.type === type && u.planned)
    .sort((a, b) => (b.date === today) - (a.date === today) || a.date.localeCompare(b.date));
  const due = wearing.filter((u) => u.date < today).length;
  const todayPlanned = wearing.some((u) => u.date === today);
  let h = wearing.length
    ? `<section id="homeWear"><div class="section-t home-wear-title"><span class="grow">착용 계획</span>${todayPlanned ? '<span class="muted" id="todayPlanNotice">오늘 옷 눌러 확정</span>' : ''}${due ? ` <span class="badge b-plan">지난 계획 ${due}건 확인</span>` : ''}</div>${wearListHtml(wearing, '', true)}</section>`
    : '';
  h += banners('top');
  const missing = missingWearDays(db);
  if (missing.length) h += `<div class="missing-wear" id="missingWear" role="link" tabindex="0" aria-label="착용정보 미입력 ${missing.length}일. 가장 최근 미입력 날짜 입력"><span id="missingWearText"></span></div>`;
  h += `<button class="btn sm${homeRecommendationsOpen ? ' pri' : ''}" id="homeRecommendationsToggle" aria-expanded="${homeRecommendationsOpen}" aria-controls="homeRecommendations" style="margin-bottom:10px">추천의류 ${homeRecommendationsOpen ? '▴' : '▾'}</button>`;
  if (homeRecommendationsOpen) h += `<section id="homeRecommendations"><div class="recommend-header"><span class="section-t grow">오늘 추천의류 · ${md(todayStr())}</span></div>${recommendationListHtml(todayStr(), dayRecommendations(todayStr()))}</section>`;
  let stats = '';
  if (!prog) {
    h += `<div class="card"><div class="title">${type} 진행중인 시즌이 없습니다</div><p class="muted">설정 → ${type} 시즌에서 새 시즌을 만들고 시작하세요. 지난 시즌은 [지난 시즌 보기]로 볼 수 있습니다.</p><a class="btn pri" href="#/settings">설정으로</a></div>`;
  } else {
    const s = prog.season;
    stats = `<div class="section-t">시즌 통계</div><div class="card">
      <div class="row"><div class="grow"><div class="title">${esc(s.name)}</div><div class="muted">${s.start} ~ ${s.end} · 경과 ${pct(prog.ratio)}</div></div></div>
      <div class="stat3" style="margin-top:10px">
        <div><b>${tot.cur}<span class="muted">/${tot.tg}</span></b><span class="muted">사용 ${pct(tot.pct)}</span></div>
        <div><b>${prog.expected}</b><span class="muted">예상 횟수</span></div>
        <div><b>${tot.ach}<span class="muted">/${tot.n}</span></b><span class="muted">목표달성</span></div>
      </div>
      <div class="bar"><i style="width:${Math.min(100, tot.pct * 100)}%"></i><s style="left:${prog.ratio * 100}%"></s></div>
      <div class="muted" style="margin-top:4px">막대 = 사용률, 주황선 = 예상(경과율)</div>
    </div>`;
  }

  h += lastYearHtml(todayStr(), type, '작년 오늘');

  const mode = homeSearch.active ? 'search' : db.homeMode === 'table' ? 'table' : 'group';
  h += `<div class="row" style="margin:14px 2px 6px"><span class="section-t grow" style="margin:0">${mode === 'search' ? '의류 검색' : mode === 'table' ? '전체 표' : '그룹'}</span>
    <div class="seg2 sm"><button data-mode="group" class="${mode === 'group' ? 'on' : ''}">그룹별</button><button data-mode="table" class="${mode === 'table' ? 'on' : ''}">전체 표</button></div>
    <button data-mode="search" class="btn sm${mode === 'search' ? ' pri' : ''}" aria-pressed="${mode === 'search'}" style="margin-left:8px">검색</button></div>`;
  if (mode === 'search') h += `<div class="card form">
    <label for="clothesSearch">의류 검색</label><input id="clothesSearch" type="search" value="${esc(homeSearch.query)}" placeholder="예: Barbour Navy" autocomplete="off" aria-controls="searchResults">
    <div class="row" style="margin-top:8px"><select id="searchScope" aria-label="검색 범위" style="flex:1"><option value="current" ${homeSearch.scope === 'current' ? 'selected' : ''}>현재 ${type}</option><option value="all" ${homeSearch.scope === 'all' ? 'selected' : ''}>FW·SS 전체</option></select><button class="btn sm" id="clearSearch">검색 초기화</button></div>
    <div class="muted" style="margin-top:6px">여러 단어를 입력하면 모두 포함된 의류를 찾습니다. 비활성 의류도 포함합니다.</div></div><div id="searchResults"></div>`;
  else if (mode === 'table') h += homeTable(groups, true);
  else {
    for (const g of groups) {
      const items = groupItems(g.id).filter((it) => itemStateInfo(db, it).visible);
      const st = groupStats(db, items);
      h += `<div class="gcard" data-g="${g.id}">
        <div class="row"><span class="name grow">${esc(g.name)}</span><span class="muted">${tempLabel(g)} · ${st.n}벌 ›</span></div>
        ${garmentStrip(items)}
        ${usageBar(st, prog?.ratio, groupDates(items))}
      </div>`;
    }
  }
  if (!groups.length && prog) h += `<div class="empty">그룹이 없습니다. 설정에서 그룹을 추가하세요.</div>`;
  const lastFinal = finalsOf(type)[0];
  if (lastFinal) stats += `<button class="btn block" onclick="go('#/past/${lastFinal.id}')" style="margin-bottom:10px">지난 시즌 보기 (${esc(lastFinal.seasonName)})</button>`;
  h += stats + banners('bottom');
  $app.innerHTML = h;
  const missingWear = document.getElementById('missingWear');
  if (missingWear) {
    const openMissingDay = () => go('#/day/' + missing[missing.length - 1]);
    missingWear.addEventListener('click', (e) => { if (!e.target.closest('a')) openMissingDay(); });
    missingWear.addEventListener('keydown', (e) => {
      if (e.target === missingWear && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMissingDay(); }
    });
  }
  document.getElementById('homeRecommendationsToggle').onclick = () => {
    const restore = keepScroll(); homeRecommendationsOpen = !homeRecommendationsOpen; restore();
  };
  $app.querySelectorAll('#homeRecommendations [data-add]').forEach((row) => (row.onclick = () => askUsage(row.dataset.add, todayStr())));
  fitMissingWearSummary();
  $app.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => go('#/group/' + b.dataset.g)));
  $app.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
    homeSearch.active = b.dataset.mode === 'search'; homeSearch.scrollY = 0;
    if (!homeSearch.active) { db.homeMode = b.dataset.mode; save(); }
    render();
    if (homeSearch.active) { document.getElementById('clothesSearch').focus(); document.getElementById('clothesSearch').scrollIntoView({ block: 'center' }); }
  }));
  bindHomeSearch();
  $app.querySelectorAll('tr[data-i]').forEach((tr) => (tr.onclick = (e) => {
    const dm = e.target.closest('[data-dm]');
    dm ? manageDates(dm.dataset.dm) : go('#/item/' + tr.dataset.i);
  }));
  bindBanners();
  if (groups.length) {
    const fab = document.createElement('button');
    fab.className = 'btn pri fab';
    fab.textContent = '+ 의류 추가';
    fab.onclick = () => editItem(null);
    document.body.appendChild(fab);
  }
}
// 출력물과 같은 형식의 전체 표: 그룹 머리줄(집계) + 의류 행(옷 색으로 칠함) + 사용일 열
function homeTable(groups, datesAfterColor = false) {
  const cols = ['Cur', 'Tg', 'NX', 'Yr', 'Brand', 'Color', 'Model', 'Hood', 'Length', 'Fit', 'Pad', 'Pocket', 'Material', 'Type', '달성'];
  cols.splice(datesAfterColor ? 6 : cols.length, 0, 'Dates');
  let t = `<div class="tblwrap"><table class="sheet"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
  for (const g of groups) {
    const items = groupItems(g.id).filter((it) => itemStateInfo(db, it).visible);
    const st = groupStats(db, items);
    t += `<tr class="ghead" data-g="${g.id}"><td colspan="${cols.length}"><b>${esc(g.name)}</b> <span class="muted">${tempLabel(g)}</span>
      <span class="gst">사용 <b>${st.cur}</b>/${st.tg} (${pct(st.pct)}) · 달성 <b>${st.ach}</b>/${st.n} (${pct(st.n ? st.ach / st.n : 0)})</span></td></tr>`;
    for (const it of items) {
      const s = itemStats(db, it);
      const hex = colorHex(it.color);
      const rowBg = it.active ? `color-mix(in srgb, ${hex} 22%, var(--card))` : '#3a3a3a';
      const strong = it.active ? `background:${hex};color:${textOn(hex)}` : 'background:#2c2c2c;color:#aaa';
      const dates = [...s.used, ...s.planned].sort((a, b) => a.date.localeCompare(b.date))
        .map((u) => (u.planned ? planSpan(u) : md(u.date))).join(' ');
      const datesCell = `<td class="dt" data-dm="${it.id}">${dates || '<span class="muted">+</span>'}</td>`;
      t += `<tr data-i="${it.id}" class="${it.active ? '' : 'off'}" style="background:${rowBg}">
        <td class="num">${s.cur || '-'}</td><td class="num">${esc(it.tg)}</td><td>${esc(it.nx)}</td><td class="num">${yr2(it.yr)}</td>
        <td style="${strong}" class="b">${esc(it.brand)}</td><td style="${strong}">${esc(it.color)}</td>${datesAfterColor ? datesCell : ''}<td>${esc(it.model)}</td>
        <td>${esc(it.hood)}</td><td>${esc(it.length)}</td><td>${esc(it.fit)}</td><td>${esc(it.pad)}</td><td>${esc(it.pocket)}</td>
        <td>${esc(it.material)}</td><td class="b">${esc(it.kind)}</td>
        <td class="chk">${s.achieved ? '<i></i>' : '-'}</td>${datesAfterColor ? '' : datesCell}</tr>`;
    }
  }
  return t + `</tbody></table></div><div class="muted" style="margin:4px 2px 0">좌우로 밀어서 보세요 · Dates 칸을 누르면 날짜 입력·변경 · 다른 칸을 누르면 상세 · 빨간 날짜 = 계획</div>`;
}
const tempLabel = (g) => g.temp || '';

// part: 'top' = 자동저장 경고만, 'bottom' = 나머지 안내, 생략 = 전부
function banners(part) {
  let h = '';
  if (!storageOK && part !== 'bottom') h += `<div class="banner red">⚠ 이 방식으로 열면 브라우저 자동저장이 되지 않습니다. 변경 후 반드시 <b>설정 → 엑셀로 저장</b>을 하세요.</div>`;
  if (part === 'top') return h;
  if (seededNow) h += `<div class="banner">처음 실행이라 <b>초기 데이터(출력물 기준)</b>로 시작했습니다. 백업 엑셀이 있으면 <a href="#" id="bnImport">엑셀 불러오기</a>.</div>`;
  const lb = db.meta.lastBackup;
  if (!seededNow && (!lb || daysBetween(lb.slice(0, 10), todayStr()) >= 7))
    h += `<div class="banner">마지막 엑셀 백업: <b>${lb ? lb.slice(0, 10) : '없음'}</b> · <a href="#" id="bnBackup">지금 엑셀로 저장</a></div>`;
  return h;
}
function bindBanners() {
  document.getElementById('bnImport')?.addEventListener('click', (e) => { e.preventDefault(); importXlsx(); });
  document.getElementById('bnBackup')?.addEventListener('click', (e) => { e.preventDefault(); exportXlsx(); });}

// ---------- 그룹 ----------
let groupFilter = { showOff: false, sort: 'order', edit: false };
const groupSorts = { order: '기본순', less: '목표 미달순', last: '오래 안 입은 순' };
function viewGroup(gid) {
  const g = groupById(gid);
  if (!g) return go('#/');
  const all = groupItems(gid);
  const st = groupStats(db, all.filter((it) => itemStateInfo(db, it).visible));
  const prog = seasonProgress(db, g.type, st.tg);
  setTop({ title: `${g.name}  ${tempLabel(g)}`, back: true });
  setNav('home');
  const editing = groupFilter.edit;
  let items = all.map((it) => ({ it, s: itemStats(db, it) }));
  if (!editing) {
    if (!groupFilter.showOff) items = items.filter((x) => itemStateInfo(db, x.it).visible);
    if (groupFilter.sort === 'less') items.sort((a, b) => (a.s.cur - a.it.tg) - (b.s.cur - b.it.tg));
    if (groupFilter.sort === 'last') items.sort((a, b) => (a.s.last || '').localeCompare(b.s.last || ''));
  }
  const today = todayStr();

  let h = `<div class="card" id="groupSummary">
      ${garmentStrip(all.filter((it) => groupFilter.showOff || itemStateInfo(db, it).visible))}
      ${usageBar(st, prog?.ratio, groupDates(all))}
    </div>
    <div class="tabs group-tabs">` + (editing
      ? `<button data-edit class="on">✓ 순서 편집 완료</button>`
      : `<button data-sort class="on" aria-haspopup="dialog" aria-label="정렬 기준 변경: ${groupSorts[groupFilter.sort]}">${groupSorts[groupFilter.sort]} ▾</button>
      <button data-edit>⇅ 순서·그룹 편집</button>
      <button data-off class="${groupFilter.showOff ? 'on' : ''}">비활성 표시</button>`) + `</div>`;

  if (editing) {
    const others = typeGroups(g.type);
    h += `<div class="muted" style="margin:0 2px 8px">↑↓로 순서를 바꾸고, 오른쪽에서 그룹을 고르면 그 그룹의 맨 뒤로 옮겨집니다.</div>`;
    h += items.map(({ it, s }, i) => {
      const dates = itemDates(it, s);
      const headSub = itemSub(it);
      const restSpec = [it.hood, it.length, it.fit, it.pad, it.pocket].filter(Boolean).map(esc).join(' · ');
      return `<div class="item order-card ${it.active ? '' : 'off'}" data-order-item="${it.id}">
      <b class="muted order-num">${i + 1}</b>${chip(it, 'sm')}
      <div class="grow"><div class="order-head"><div class="title">${itemTitle(it)}</div>${headSub ? `<span class="order-head-sub">${headSub}</span>` : ''}</div>
        <div class="muted order-meta"><span class="order-spec" title="${restSpec}">${restSpec}</span>${dates ? `<span class="order-dates">${dates}</span>` : ''}</div>
        <div class="row order-actions">
          <button class="btn sm" data-mv="${it.id}" data-d="-1" ${i === 0 ? 'disabled' : ''}>↑ 위로</button>
          <button class="btn sm" data-mv="${it.id}" data-d="1" ${i === items.length - 1 ? 'disabled' : ''}>↓ 아래로</button>
          <select data-mg="${it.id}" aria-label="다른 그룹으로 이동" style="flex:1">${others.map((o) => `<option value="${o.id}" ${o.id === gid ? 'selected' : ''}>${o.id === gid ? '그룹 이동' : '→ ' + esc(o.name)}</option>`).join('')}</select>
        </div></div>
    </div>`;
    }).join('');
  } else {
    h += `<div class="clist">` + itemTable(items, {
      headRight: '사용',
      rowAttr: (it) => `data-i="${it.id}"`,
      rowClass: (it) => (it.active ? '' : 'off'),
      right: (it, { s }) => `<div class="rtw">${usageCountHtml(it, s)}` +
        (it.active ? `<button class="wear" data-wear="${it.id}" aria-label="사용일 추가">+</button>` : '<span class="wear-sp"></span>') + `</div>`,
    }) + `</div>`;
    if (!items.length) h += `<div class="empty">의류가 없습니다.</div>`;
  }
  $app.innerHTML = h;
  $app.querySelector('[data-sort]')?.addEventListener('click', () => {
    const restore = keepScroll();
    modal(`<h2 id="groupSortTitle">정렬 기준</h2><div style="display:grid;gap:8px">${Object.entries(groupSorts).map(([value, label]) =>
      `<button class="btn block ${groupFilter.sort === value ? 'pri' : ''}" data-sort-choice="${value}" aria-pressed="${groupFilter.sort === value}">${label}</button>`).join('')}</div>`, (el, close) => {
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'groupSortTitle');
      el.querySelectorAll('[data-sort-choice]').forEach((b) => (b.onclick = () => {
        groupFilter.sort = b.dataset.sortChoice;
        close();
        restore();
      }));
    });
  });
  $app.querySelector('[data-off]')?.addEventListener('click', () => { groupFilter.showOff = !groupFilter.showOff; render(); });
  $app.querySelector('[data-edit]').onclick = () => { groupFilter.edit = !groupFilter.edit; render(); };
  $app.querySelectorAll('[data-i]').forEach((el) => (el.onclick = (e) => { if (!e.target.closest('[data-wear]')) go('#/item/' + el.dataset.i); }));
  $app.querySelectorAll('[data-wear]').forEach((b) => (b.onclick = () => askUsage(b.dataset.wear, today)));
  $app.querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
    const id = b.dataset.mv;
    const cardTop = b.closest('[data-order-item]').getBoundingClientRect().top;
    const restore = keepScroll();
    const i = all.findIndex((x) => x.id === b.dataset.mv);
    const j = i + Number(b.dataset.d);
    if (i < 0 || j < 0 || j >= all.length) return;
    [all[i].order, all[j].order] = [all[j].order, all[i].order];
    save(); restore();
    const card = [...$app.querySelectorAll('[data-order-item]')].find((el) => el.dataset.orderItem === id);
    const rect = card.getBoundingClientRect();
    const top = $top.getBoundingClientRect().bottom + 8;
    const bottom = $nav.getBoundingClientRect().top - 8;
    // 옮긴 카드가 같은 화면 위치에 머물고, 위·아래 메뉴에 가리지 않게 한다.
    const targetTop = Math.max(top, Math.min(cardTop, bottom - rect.height));
    window.scrollBy(0, rect.top - targetTop);
    card.querySelector(`[data-mv][data-d="${b.dataset.d}"]:not(:disabled)`)?.focus({ preventScroll: true });
  }));
  $app.querySelectorAll('[data-mg]').forEach((sel) => (sel.onchange = () => {
    const it = itemById(sel.dataset.mg);
    const to = groupById(sel.value);
    it.groupId = to.id;
    it.order = 1e9; // 옮긴 그룹의 맨 뒤
    normalizeOrder(db);
    save();
    toast(`${it.brand} ${it.color} → ${to.name}`);
    render();
  }));
  if (!editing) {
    const fab = document.createElement('button');
    fab.className = 'btn pri fab';
    fab.textContent = '+ 의류 추가';
    fab.onclick = () => editItem(null, gid);
    document.body.appendChild(fab);
  }
}

// ---------- 의류 상세 ----------
function viewItem(id) {
  const it = itemById(id);
  if (!it) return go('#/');
  const g = groupById(it.groupId);
  const s = itemStats(db, it);
  const all = db.usage.filter((u) => u.itemId === id).sort((a, b) => b.date.localeCompare(a.date));
  setTop({ title: `${it.brand} ${it.color}`, back: true });
  setNav('home');
  const f = (k, v) => (v !== '' && v != null ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '');

  let h = `<div class="card item-hero"><div class="row">${chip(it, 'lg')}<div class="grow">
      <div class="title item-hero-title">${itemTitle(it)}${badges(it)}${s.achieved ? '<span class="badge b-ok">목표 달성</span>' : ''}</div>
      <div class="muted item-hero-sub">${esc(g?.name)} · ${itemSub(it)}</div>
      <div class="item-hero-stats">
        <span>착용 <b>${s.cur}</b>/${it.tg}</span>
        <span class="sep">·</span>
        <span>마지막 <b>${s.last ? md(s.last) : '-'}</b></span>
        <span class="sep">·</span>
        <span>예정 <b class="${s.planned.length ? 'pl' : ''}">${s.planned.length}</b></span>
      </div>
    </div></div></div>
    ${itemMediaHtml(it, all)}
    ${pastSeasonsHtml(it)}
    <div class="card">
      <div class="row" style="margin-bottom:8px"><div class="title grow">상세 정보</div><button class="btn sm" id="editBtn">수정</button></div>
      <dl class="kv kv2">
        ${f('그룹', g?.name)}${f('Brand', it.brand)}${f('Color', it.color)}${f('Model', it.model)}${f('Yr', yr2(it.yr))}${f('NX', it.nx === 'Ex' ? 'Ex (처분예정)' : it.nx)}
        ${f('Tg N.', it.tg)}${f('Hood', it.hood)}${f('Length', it.length)}${f('Fit', it.fit)}${f('Pad', it.pad)}
        ${f('Pocket', it.pocket)}${f('소재', it.material)}${f('종류', it.kind)}${f('상태', it.active ? '활성' : '비활성')}${f('ID', it.id)}${it.memo ? `<dt>메모</dt><dd class="wide">${esc(it.memo)}</dd>` : ''}
      </dl>
    </div>
    ${itemStateSection(it)}`;
  $app.innerHTML = h;
  bindItemMedia(it);
  document.getElementById('editBtn').onclick = () => editItem(id);
  bindItemStateSection(it);
}

// 실제 기록의 날짜 바꾸기 (지난 시즌 기록도 가능, 시즌은 새 날짜로 다시 정함). 오늘까지만
function redateUsage(uid) {
  const u = db.usage.find((x) => x.id === uid);
  const it = itemById(u.itemId);
  modal(`<h2>사용일 날짜 바꾸기</h2>
    <div class="muted" style="margin-bottom:8px">${esc(it.brand)} · ${esc(it.color)} · ${u.date} (${weekday(u.date)})${u.seasonId !== db.currentSeason[it.type] ? ` · ${esc(seasonById(u.seasonId)?.name || '')}` : ''}</div>
    <form class="form" id="rf"><label>새 날짜 (오늘까지)</label><input type="date" name="d" value="${u.date}" max="${todayStr()}" required>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" id="rcancel">취소</button><button class="btn pri">저장</button></div></form>`, (m, close) => {
    const f = m.querySelector('#rf');
    m.querySelector('#rcancel').onclick = close;
    f.onsubmit = (e) => {
      e.preventDefault();
      const d = f.d.value;
      if (!d || d === u.date) return close();
      if (d > todayStr()) return alert('실제 착용은 오늘까지의 날짜만 가능합니다.');
      if (!okDate(it, d)) return;
      if (db.usage.some((x) => x !== u && x.itemId === u.itemId && x.date === d) && !confirm(`⚠ ${md(d)}에 이미 기록되어 있습니다.\n그래도 바꿀까요?`)) return;
      syncFinal(u, true);
      Object.assign(u, { date: d, seasonId: seasonForDate(db, it.type, d) });
      syncFinal(u); save(); close(); render();
      toast(`날짜 변경: ${md(d)} ${it.brand} ${it.color}`);
    };
  });
}

// ---------- 의류 추가/수정 ----------
const FIELDS = [['brand', 'Brand'], ['model', 'Model'], ['hood', 'Hood'], ['length', 'Length'], ['fit', 'Fit'], ['pad', 'Pad'], ['pocket', 'Pocket'], ['material', '소재'], ['kind', '종류']];
// 기존 값 목록 + "새로 입력" 선택 상자
function combo(name, values, cur, { none = '— 없음 —', newLabel = '+ 새로 입력…' } = {}) {
  const list = [...new Set([...values, cur].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return `<select name="${name}" data-combo>${none !== null ? `<option value="">${none}</option>` : ''}${list.map((v) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}<option value="__new">${newLabel}</option></select>
    <input name="${name}__new" placeholder="새 값 입력" hidden style="margin-top:4px">`;
}
// Hood에 새 값을 입력할 때 옷 그림의 목 모양도 함께 고름(설정 → 속성 값 → Hood 에서 나중에 바꿀 수 있음)
const neckPick = `<label class="neckpick" hidden style="margin-top:4px">그림 모양 <select name="hood__neck" style="width:auto;padding:4px 6px">${Object.entries(NECK_NAME).map(([k, t]) => `<option value="${k}" ${k === 'plain' ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
function editItem(id, gid) {
  const isNew = !id;
  if (isNew && !gid) gid = typeGroups()[0]?.id;
  if (isNew && !gid) return alert('먼저 설정에서 그룹을 만드세요.');
  const type = isNew ? groupById(gid).type : itemById(id).type;
  const it = isNew ? { type, groupId: gid, active: true, tg: 2, nx: 'New', yr: new Date().getFullYear() % 100, brand: '', color: '', model: '', hood: '', length: '', fit: '', pad: '', pocket: '', material: '', kind: '', memo: '' } : { ...itemById(id), active: itemById(id).active };
  const vals = (k) => db.terms[k] || [];
  const groups = typeGroups(type);
  const html = `<h2>${isNew ? '의류 추가' : '의류 수정'}</h2><form class="form" id="f">
    <div class="two">
      <div><label>그룹</label><select name="groupId" data-combo>${groups.map((g) => `<option value="${g.id}" ${g.id === it.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}<option value="__new">+ 새 그룹…</option></select>
        <input name="groupId__new" placeholder="새 그룹 이름" hidden style="margin-top:4px"></div>
      <div><label>상태</label>${isNew ? '<select name="active"><option value="1">활성</option><option value="0">비활성</option></select>' : `<div class="muted">${it.active ? '활성' : '비활성'} · 의류 상세의 ‘시즌별 상태’에서 변경</div>`}</div>
    </div>
    <label>Brand *</label>${combo('brand', vals('brand'), it.brand, { none: '— 선택 —' })}
    <label>Color *</label>
    <input type="hidden" name="color" value="${esc(db.colors.find((c) => c.name === it.color) ? it.color : '')}">
    <div class="cpick">${sortColors([...db.colors]).map((c) => `<button type="button" class="cp ${c.name === it.color ? 'on' : ''}" data-c="${esc(c.name)}"><i style="background:${esc(c.hex)}"></i>${esc(c.name)}</button>`).join('')}<button type="button" class="cp" data-c="__new">+ 새 색상…</button></div>
    <div class="row" id="newHexRow" hidden style="margin-top:6px"><input type="color" name="color__hex" value="#888888" style="width:52px;height:38px;padding:2px;flex:none"><input name="color__new" placeholder="새 색상 이름 (예: Camel)"></div>
    <div class="two">
      <div><label>Tg N. (목표)</label><input name="tg" type="number" min="0" inputmode="numeric" value="${esc(it.tg)}"></div>
      <div><label>NX</label><select name="nx">${[['', '-'], ['New', 'New'], ['Ex', 'Ex (처분예정)']].map(([v, t]) => `<option value="${v}" ${it.nx === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Yr (구입연도 2자리)</label><input name="yr" type="number" inputmode="numeric" placeholder="예: 24" value="${esc(yr2(it.yr))}"></div>
      ${FIELDS.slice(1).map(([k, t]) => `<div><label>${t}</label>${combo(k, vals(k), it[k])}${k === 'hood' ? neckPick : ''}</div>`).join('')}
    </div>
    <label>메모</label><textarea name="memo" rows="2">${esc(it.memo)}</textarea>
    <div class="row" style="margin-top:14px">
      ${isNew ? '' : '<button type="button" class="btn danger" id="delItem">삭제</button>'}
      <span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">저장</button>
    </div></form>`;
  modal(html, (m, close) => {
    const f = m.querySelector('#f');
    m.querySelectorAll('.cp').forEach((b) => (b.onclick = () => {
      f.color.value = b.dataset.c;
      m.querySelectorAll('.cp').forEach((x) => x.classList.toggle('on', x === b));
      const isNewColor = b.dataset.c === '__new';
      m.querySelector('#newHexRow').hidden = !isNewColor;
      if (isNewColor) f.color__new.focus();
    }));
    f.querySelectorAll('[data-combo]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const inp = f.elements[sel.name + '__new'];
        inp.hidden = sel.value !== '__new';
        const np = sel.parentNode.querySelector('.neckpick'); if (np) np.hidden = inp.hidden; // Hood 새 값: 그림 모양도 고름
        if (!inp.hidden) inp.focus();
      });
    });
    m.querySelector('#cancel').onclick = close;
    m.querySelector('#delItem')?.addEventListener('click', () => {
      const n = db.usage.filter((u) => u.itemId === id).length;
      if (!confirm(`${it.brand} ${it.color}을(를) 삭제할까요?\n사용기록 ${n}건도 함께 삭제됩니다.\n(입지 않게 된 옷은 삭제 대신 '비활성'을 권장합니다)`)) return;
      db.items = db.items.filter((x) => x.id !== id);
      db.usage = db.usage.filter((u) => u.itemId !== id);
      save(); close(); history.back();
    });
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      const pick = (k) => (v[k] === '__new' ? (v[k + '__new'] || '').trim() : (v[k] || '').trim());
      const brand = normalizeTerm('brand', pick('brand'));
      const color = normalizeTerm('color', pick('color'));
      if (!brand) return alert('Brand를 고르거나 새로 입력하세요.');
      if (!color) return alert('색상을 고르거나 새로 입력하세요.');
      let groupId = v.groupId;
      if (groupId === '__new') {
        const name = pick('groupId');
        if (!name) return alert('새 그룹 이름을 입력하세요.');
        groupId = nextId('G', db.groups, 1);
        db.groups.push({ id: groupId, type, name, temp: '', order: Math.max(0, ...groups.map((g) => g.order)) + 1 });
      }
      if (!db.colors.find((c) => c.name === color)) db.colors.push({ name: color, hex: v.color__hex || '#888888' });
      const out = { ...it, groupId, brand, color, tg: Number(v.tg) || 0, nx: v.nx, yr: normalizeYr(v.yr), memo: v.memo.trim() };
      delete out.active;
      if (isNew) { out.stateHistory = []; if (v.active === '0') setItemState(db, out, false); }
      for (const [k] of FIELDS.slice(1)) out[k] = normalizeTerm(k, pick(k));
      if (v.hood === '__new' && out.hood) { const nk = neckKey(out.hood); if (v.hood__neck === 'plain') delete db.neck[nk]; else db.neck[nk] = v.hood__neck; }
      if (isNew) { out.id = nextId('C', db.items, 3); out.order = nextOrder(out.groupId); db.items.push(out); }
      else {
        if (out.groupId !== itemById(id).groupId) out.order = 1e9; // 옮긴 그룹의 맨 뒤
        Object.assign(itemById(id), out);
        normalizeOrder(db);
      }
      save(); close();
      if (isNew) { toast(`추가됨: ${brand} ${color}`); go('#/item/' + out.id); } else render();
    };
  });
}

function newColorPrompt() {
  const name = (prompt('새 색상 이름 (예: Camel)') || '').trim();
  if (!name) return null;
  if (!db.colors.find((c) => c.name === name)) {
    const hex = (prompt('색상 코드 (예: #c19a6b). 나중에 설정 → 색상에서 바꿀 수 있습니다.', '#888888') || '#888888').trim();
    db.colors.push({ name, hex: /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#888888' });
    save();
  }
  return name;
}

// ---------- 날짜별 기록 ----------
// 날짜가 비어 있는 것과 사용자가 착용하지 않았다고 확인한 것을 구분한다.
function fitMissingWearSummary() {
  const text = document.getElementById('missingWearText');
  if (!text) return;
  const days = missingWearDays(db).reverse();
  let count = Math.min(8, days.length);
  do {
    text.innerHTML = `착용정보 미입력: ${days.slice(0, count).map((date) => `<a href="#/day/${date}" aria-label="${date} 날짜기록 입력">${md(date)}</a>`).join(', ')} <a href="#/checks" aria-label="미입력 날짜 전체 보기">${count < days.length ? `… 등 총 ${days.length}일` : '전체'}</a>`;
    if (text.scrollWidth <= text.clientWidth || !count) break;
    count--;
  } while (count >= 0);
}
window.addEventListener('resize', fitMissingWearSummary);
function editWearCheckStart() {
  modal(`<h2>착용 확인 시작일</h2><form class="form" id="wearStartForm">
    <label for="wearStartDate">시작일</label><input id="wearStartDate" type="date" value="${db.dailyChecks.start}" min="${addDays(todayStr(), -365 * 5)}" max="${todayStr()}" required>
    <p class="muted">이 날짜부터 오늘까지 FW·SS 전체의 미확인 날짜를 알려줍니다. 기록과 없음 확인은 5년간 보관합니다.</p>
    <div class="row"><span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">저장</button></div></form>`, (m, close) => {
    m.querySelector('#cancel').onclick = close;
    m.querySelector('#wearStartForm').onsubmit = (e) => {
      e.preventDefault();
      const start = m.querySelector('#wearStartDate').value;
      if (!validDay(start) || start > todayStr() || start < addDays(todayStr(), -365 * 5)) return;
      db.dailyChecks.start = start; save(); close(); render();
    };
  });
}
function viewWearChecks() {
  setTop({ title: '착용 확인', back: true }); setNav('day');
  const days = missingWearDays(db).reverse();
  $app.innerHTML = `<div class="card"><div class="row"><span class="grow">확인 시작일: ${db.dailyChecks.start}</span><button class="btn sm" id="wearStartEdit">변경</button></div><p class="muted">오늘까지 FW·SS 전체에서 실제 착용 기록이나 ‘착용 의류 없음’ 확인이 없는 날짜입니다. 날짜를 눌러 확인하세요.</p></div>
    <div class="section-t">착용정보 미입력 ${days.length}일</div><div class="card">${days.length ? days.map((d) => `<a class="list-date" href="#/day/${d}"><span class="grow">${d} (${weekday(d)})${d === todayStr() ? ' · 오늘' : ''}</span><span>입력 / 확인 ›</span></a>`).join('') : '<div class="muted">미확인 날짜가 없습니다.</div>'}</div>`;
  document.getElementById('wearStartEdit').onclick = editWearCheckStart;
}
function markNoWear(date) {
  if (!validDay(date) || date > todayStr() || date < addDays(todayStr(), -365 * 5)) return;
  const records = db.usage.filter((u) => u.date === date);
  if (records.some((u) => !u.planned)) return alert('실제 착용 기록이 있는 날입니다. 착용 의류 없음으로 확인할 수 없습니다.');
  if (records.some((u) => u.planned)) return alert('착용예정이 남아 있습니다. 먼저 실제 착용 확정·예정 변경·삭제를 해주세요.');
  if (!confirm(`${date}에 등록된 의류를 착용하지 않았음을 확인할까요?`)) return;
  db.dailyChecks.none.push(date); save(); render();
}
function noWearControls(date) {
  if (!validDay(date) || date > todayStr() || date < addDays(todayStr(), -365 * 5) || db.usage.some((u) => u.date === date)) return '';
  return `<div class="no-wear-actions" id="noWearActions">${db.dailyChecks.none.includes(date)
    ? '<span id="noWearStatus">착용 의류 없음으로 확인됨</span><button class="btn sm" id="noWearUndo">확인 취소</button>'
    : '<button class="btn block" id="noWearConfirm">착용의류 없는 날로 확인</button>'}</div>`;
}
function bindNoWearControls(date) {
  document.getElementById('noWearConfirm')?.addEventListener('click', () => markNoWear(date));
  document.getElementById('noWearUndo')?.addEventListener('click', () => {
    db.dailyChecks.none = db.dailyChecks.none.filter((d) => d !== date);
    save(); render();
  });
}
let pickGroup = null;
const daySearch = { active: false, query: '', scope: 'current' };
// 인접 그룹 이동 방향: FW는 1/10 이전 위(-1)·이후 아래(+1), SS는 8/1 이전 위(-1)·이후 아래(+1)
function adjacentGroupDirection(type, date) {
  const mmdd = date.slice(5);
  if (type === 'FW') return mmdd >= '08-01' || mmdd < '01-10' ? -1 : 1;
  return mmdd < '08-01' ? -1 : 1;
}
// 오늘 → 내일 → 어제 순으로 같은 그룹 다음·다다음(그룹당 최대 2벌), 부족하면 날짜 기준 인접 그룹 보충
function dayRecommendations(date) {
  const excluded = new Set(db.usage.filter((u) => u.date === date || (u.planned && u.date >= date)).map((u) => u.itemId));
  const selected = [], seen = new Set(), groupCount = new Map();
  const add = (it, reason) => {
    if (selected.length >= 4) return false;
    const wy = windowYear(it.type, date);
    if (wy == null || !itemStateInfo(db, it, wy).active || excluded.has(it.id) || seen.has(it.id)) return false;
    if (itemStats(db, it).achieved) return false;
    if ((groupCount.get(it.groupId) || 0) >= 2) return false;
    seen.add(it.id);
    groupCount.set(it.groupId, (groupCount.get(it.groupId) || 0) + 1);
    selected.push({ it, reason });
    return true;
  };
  const sameSeason = db.usage.map((u) => ({ u, it: itemById(u.itemId) })).filter(({ u, it }) => {
    if (!it) return false;
    const wy = windowYear(it.type, date);
    return wy != null && windowYear(it.type, u.date) === wy;
  });
  if (!sameSeason.length) return selected;

  const anchorSpecs = [
    { day: date, label: '오늘 착용' },
    { day: addDays(date, 1), label: '내일 일정' },
    { day: addDays(date, -1), label: '어제 착용' },
  ];
  let anchors = anchorSpecs.map(({ day, label }) => {
    const items = [], ids = new Set();
    for (const { u, it } of sameSeason) if (u.date === day && !ids.has(it.id)) { ids.add(it.id); items.push(it); }
    return { day, label, items };
  }).filter((a) => a.items.length);

  if (!anchors.length) {
    const nearest = [...sameSeason].sort((a, b) => {
      const da = Math.abs(daysBetween(date, a.u.date)), dbDist = Math.abs(daysBetween(date, b.u.date));
      return da - dbDist || (a.u.date < date ? 0 : 1) - (b.u.date < date ? 0 : 1);
    })[0];
    const items = [], ids = new Set();
    for (const { u, it } of sameSeason) if (u.date === nearest.u.date && !ids.has(it.id)) { ids.add(it.id); items.push(it); }
    anchors = [{ day: nearest.u.date, label: `최근 기록(${md(nearest.u.date)})`, items }];
  }

  // 1단계: 오늘 → 내일 → 어제 순으로 같은 그룹 다음·다다음 추천 (그룹당 최대 2벌)
  for (const a of anchors) {
    for (const base of a.items) {
      if (selected.length >= 4) return selected;
      if ((groupCount.get(base.groupId) || 0) >= 2) continue;
      const group = groupItems(base.groupId), at = group.findIndex((i) => i.id === base.id);
      if (at < 0) continue;
      const following = group.slice(at + 1).concat(group.slice(0, at));
      let picked = 0;
      for (const cand of following) {
        if (add(cand, `${a.label} 그룹 다음`)) {
          if (++picked >= 2 || selected.length >= 4) break;
        }
      }
    }
  }

  // 2단계: 4벌 미만이면 첫 기준 그룹에서 날짜 방향(FW 1/10, SS 8/1) 인접 그룹으로 이동해 그룹당 최대 2벌씩 보충
  if (selected.length < 4) {
    const first = anchors[0].items[0], groups = typeGroups(first.type);
    const at = groups.findIndex((g) => g.id === first.groupId);
    if (at >= 0 && groups.length > 1) {
      const dir = adjacentGroupDirection(first.type, date);
      const forward = [], backward = [];
      for (let i = at + dir; i >= 0 && i < groups.length; i += dir) forward.push(groups[i]);
      for (let i = at - dir; i >= 0 && i < groups.length; i -= dir) backward.push(groups[i]);
      const dirText = dir < 0 ? '상위 그룹' : '하위 그룹';
      const oppText = dir < 0 ? '하위 그룹' : '상위 그룹';
      for (const [list, text] of [[forward, dirText], [backward, oppText]]) {
        for (const g of list) {
          if ((groupCount.get(g.id) || 0) >= 2) continue;
          for (const cand of groupItems(g.id)) {
            add(cand, `${text} 추천`);
            if (selected.length >= 4 || (groupCount.get(g.id) || 0) >= 2) break;
          }
          if (selected.length >= 4) return selected;
        }
      }
    }
  }
  return selected;
}
function recommendationListHtml(date, recommendations) {
  return recommendations.length ? `<div class="clist">` + itemTable(recommendations, {
    rowAttr: (it) => `data-add="${esc(it.id)}"`,
    sub: (it, { reason }) => {
      const s = itemStats(db, it);
      return (s.achieved ? `<span class="badge b-ok" style="margin:0 4px 0 0">목표 달성 · ${s.cur}/${esc(it.tg)}회</span>` : '') +
        `${esc(reason)} · ${esc(groupById(it.groupId)?.name)}`;
    },
    rowClass: (it) => db.usage.some((u) => u.date === date && u.itemId === it.id) ? 'sel' : '',
    right: (it) => { const n = db.usage.filter((u) => u.date === date && u.itemId === it.id).length;
      return `<span class="wear ${n ? 'done' : ''}">${n ? '✓' + (n > 1 ? n : '') : '+'}</span>`; },
  }) + `</div>` : '<div class="card muted">착용 기록 기준으로 추천할 의류가 없습니다.</div>';
}
function updateDaySearch(date) {
  const target = document.getElementById('daySearchResults');
  if (!target) return;
  if (!daySearch.query.trim()) {
    target.innerHTML = '<div class="empty">브랜드, 색상, 모델명 등으로 의류를 검색하세요.</div>'; return;
  }
  const found = searchItems(daySearch.query, daySearch.scope).filter((it) => itemStateInfo(db, it, windowYear(it.type, date)).active);
  let h = `<div class="section-t" role="status">검색 결과 ${found.length}벌</div>`;
  if (!found.length) h += '<div class="empty">검색 결과가 없습니다.</div>';
  for (const type of ['FW', 'SS']) for (const group of typeGroups(type)) {
    const items = found.filter((it) => it.groupId === group.id).sort((a, b) => a.order - b.order);
    if (!items.length) continue;
    h += `<div class="section-t">${type} · ${esc(group.name)}</div>` + itemTable(items, {
      rowAttr: (it) => `data-add="${esc(it.id)}"`,
      rowClass: (it) => db.usage.some((u) => u.date === date && u.itemId === it.id) ? 'sel' : '',
      right: (it) => { const n = db.usage.filter((u) => u.date === date && u.itemId === it.id).length;
        return `<span class="wear ${n ? 'done' : ''}">${n ? '✓' + (n > 1 ? n : '') : '+'}</span>`; },
    });
  }
  target.innerHTML = h;
  target.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => askUsage(b.dataset.add, date)));
}
function viewDay(date, inputOnly = false) {
  date = date || todayStr();
  setTop({ title: '날짜별 기록', seg: true });
  setNav('day');
  const recs = db.usage.filter((u) => u.date === date).map((u) => ({ u, it: itemById(u.itemId) })).filter((x) => x.it);
  const groups = typeGroups();
  if (!pickGroup || !groups.find((g) => g.id === pickGroup)) pickGroup = groups[0]?.id;
  const isFuture = date > todayStr();
  const label = date === todayStr() ? '오늘' : isFuture ? '예정' : '';

  let h = `<div class="card"><div class="row" style="gap:6px">
      <button class="btn" id="prev">‹</button>
      <input type="date" id="dt" value="${date}" style="flex:1;text-align:center">
      <button class="btn" id="next">›</button></div>
      <div class="muted" style="text-align:center;margin-top:6px">${weekday(date)}요일 ${label ? `· <b>${label}</b>` : ''}${date !== todayStr() ? ' · <a href="#/day">오늘로</a>' : ''}</div></div>
    `;
  if (!inputOnly && recs.length) h += `<section id="dayWear"><div class="section-t">${md(date)} 착용 의류</div>${wearListHtml(recs.map(({ u }) => u))}</section>`;
  const showRecommendations = inputOnly || date >= todayStr() || !recs.length;
  if (showRecommendations) {
    const recommendations = dayRecommendations(date);
    h += `<section id="dayRecommendations"><div class="recommend-header">
      <span class="section-t grow">추천의류</span>
      <button class="btn sm${daySearch.active ? ' pri' : ''}" id="daySearchToggle" aria-pressed="${daySearch.active}">검색</button></div>`;
    h += recommendationListHtml(date, recommendations);
    h += `</section>`;
    h += noWearControls(date);
  } else {
    h += `<div class="row" style="justify-content:flex-end;margin-bottom:6px"><button class="btn sm${daySearch.active ? ' pri' : ''}" id="daySearchToggle" aria-pressed="${daySearch.active}">검색</button></div>`;
  }
  if (daySearch.active) h += `<div class="card form"><label for="dayClothesSearch">의류 검색</label>
    <input id="dayClothesSearch" type="search" value="${esc(daySearch.query)}" placeholder="예: Barbour Navy" autocomplete="off" aria-controls="daySearchResults">
    <div class="row" style="margin-top:8px"><select id="daySearchScope" aria-label="검색 범위" style="flex:1"><option value="current" ${daySearch.scope === 'current' ? 'selected' : ''}>현재 ${db.viewType}</option><option value="all" ${daySearch.scope === 'all' ? 'selected' : ''}>FW·SS 전체</option></select><button class="btn sm" id="daySearchClear">검색 초기화</button></div></div><div id="daySearchResults"></div>`;
  h += `<section id="dayGroupItems"><div class="section-t">${isFuture ? '계획 입력 · 그룹별 의류' : '그룹별 의류'}</div>`;
  h += `<div class="tabs">${groups.map((g) => `<button data-pg="${g.id}" class="${g.id === pickGroup ? 'on' : ''}">${esc(g.name)}</button>`).join('')}</div>`;
  const cands = pickGroup ? groupItems(pickGroup).filter((i) => itemStateInfo(db, i, windowYear(i.type, date)).active) : [];
  const nOn = (it) => recs.filter((r) => r.it.id === it.id).length;
  h += cands.length ? `<div class="clist">` + itemTable(cands, {
    rowAttr: (it) => `data-add="${it.id}"`,
    rowClass: (it) => (nOn(it) ? 'sel' : ''),
    right: (it) => { const n = nOn(it); return `<span class="wear ${n ? 'done' : ''}">${n ? '✓' + (n > 1 ? n : '') : '+'}</span>`; },
  }) + `</div>` : '<div class="empty">활성 의류가 없습니다.</div>';
  h += `</section>`;
  h += lastYearHtml(date, db.viewType, '작년 이날');
  $app.innerHTML = h;
  const to = (d) => go('#/day/' + d + (inputOnly ? '/input' : ''));
  document.getElementById('prev').onclick = () => to(addDays(date, -1));
  document.getElementById('next').onclick = () => to(addDays(date, 1));
  document.getElementById('dt').onchange = (e) => e.target.value && to(e.target.value);
  bindNoWearControls(date);
  document.getElementById('daySearchToggle').onclick = () => {
    daySearch.active = !daySearch.active; render();
    if (daySearch.active) document.getElementById('dayClothesSearch').focus();
  };
  if (daySearch.active) {
    const input = document.getElementById('dayClothesSearch');
    const update = () => { daySearch.query = input.value; updateDaySearch(date); };
    input.addEventListener('input', (e) => { if (!e.isComposing) update(); });
    input.addEventListener('compositionend', update);
    document.getElementById('daySearchScope').onchange = (e) => { daySearch.scope = e.target.value; updateDaySearch(date); };
    document.getElementById('daySearchClear').onclick = () => { daySearch.query = ''; daySearch.active = false; render(); };
    updateDaySearch(date);
  }
  $app.querySelectorAll('[data-pg]').forEach((b) => (b.onclick = () => { pickGroup = b.dataset.pg; render(); }));
  $app.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => askUsage(b.dataset.add, date)));
}

// ---------- 달력 ----------
function calendarDateRoute(date) {
  const hasRecords = db.usage.some((u) => u.date === date && itemById(u.itemId));
  return `#/${hasRecords ? 'wear' : 'day'}/${date}`;
}
// 달력에서 기록을 조회할 때는 등록된 옷만 보여 주고, 추가 입력은 날짜기록에서 한다.
function viewWear(date = todayStr()) {
  setTop({ title: '날짜별 기록', back: true });
  setNav('cal');
  const records = db.usage.filter((u) => u.date === date && itemById(u.itemId));
  if (!records.length) return go('#/day/' + date);
  $app.innerHTML = `<div class="card"><div class="row" style="gap:6px">
    <button class="btn" id="prev">‹</button><input type="date" id="dt" value="${date}" style="flex:1;text-align:center"><button class="btn" id="next">›</button>
    </div><div class="muted" style="text-align:center;margin-top:6px">${weekday(date)}요일</div></div>
    <section id="wearRecords"><div class="section-t">${md(date)} 착용 의류</div>${wearListHtml(records)}</section>
    <div class="row" style="justify-content:flex-end"><button class="btn" id="wearSearch">검색</button><button class="btn" id="wearAdd">착용옷 입력</button></div>`;
  document.getElementById('prev').onclick = () => go(calendarDateRoute(addDays(date, -1)));
  document.getElementById('next').onclick = () => go(calendarDateRoute(addDays(date, 1)));
  document.getElementById('dt').onchange = (e) => e.target.value && go(calendarDateRoute(e.target.value));
  document.getElementById('wearSearch').onclick = () => { daySearch.active = true; daySearch.query = ''; go('#/day/' + date + '/input'); };
  document.getElementById('wearAdd').onclick = () => { daySearch.active = false; go('#/day/' + date + '/input'); };
}
function viewCal(ym) {
  ym = ym || todayStr().slice(0, 7);
  setTop({ title: '달력', seg: true });
  setNav('cal');
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = addDays(ym + '-01', -first.getDay());
  const prevYm = new Date(y, m - 2, 1), nextYm = new Date(y, m, 1);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const byDate = {};
  for (const u of db.usage) {
    const it = itemById(u.itemId);
    if (it && it.type === db.viewType) (byDate[u.date] ||= []).push({ u, it });
  }
  const today = todayStr();
  const noWearDates = new Set(db.dailyChecks.none);
  let monthCnt = 0;
  let h = `<div class="row" style="margin-bottom:8px"><button class="btn" id="pm">‹</button><div class="grow title" style="text-align:center;font-size:17px">${y}년 ${m}월</div><button class="btn" id="nm">›</button></div>
    <div class="cal">${WEEK.map((w) => `<div class="h">${w}</div>`).join('')}`;
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const recs = byDate[d] || [];
    const inMonth = d.slice(0, 7) === ym;
    if (inMonth) monthCnt += recs.filter((r) => !r.u.planned).length;
    h += `<button class="d ${inMonth ? '' : 'out'} ${d === today ? 'today' : ''}" data-d="${d}">
      <span>${Number(d.slice(8))}</span>
      ${noWearDates.has(d) ? '<span class="no-wear" aria-label="착용 의류 없음 확인" title="착용 의류 없음 확인">X</span>' : ''}
      <span class="dots">${recs.slice(0, 6).map(({ u, it }) => `<i class="${u.planned ? 'p' : ''}" style="${chipStyle(it)}"></i>`).join('')}</span></button>`;
    if (i === 34 && addDays(start, 35).slice(0, 7) !== ym) break;
  }
  h += `</div><div class="muted" style="margin-top:8px">${m}월 착용 ${monthCnt}회 · 칸의 색 = 입은 옷 색상, 점선 = 착용예정, X = 착용 의류 없음 확인 · 날짜를 누르면 기록 화면</div>`;
  $app.innerHTML = h;
  document.getElementById('pm').onclick = () => go('#/cal/' + fmt(prevYm));
  document.getElementById('nm').onclick = () => go('#/cal/' + fmt(nextYm));
  $app.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => go(calendarDateRoute(b.dataset.d))));
}

// ---------- 설정 ----------
const FIELD_LABEL = { brand: 'Brand', model: 'Model', hood: 'Hood', length: 'Length', fit: 'Fit', pad: 'Pad', pocket: 'Pocket', material: '소재', kind: '종류' };
const openTerms = new Set();
function viewSettings() {
  setTop({ title: '설정', seg: true });
  setNav('settings');
  const type = db.viewType;
  const groups = typeGroups(type);
  const usedColors = new Set(db.items.map((i) => i.color));

  let h = banners() + `<div class="section-t">엑셀 백업 / 복원</div><div class="card">
      <button class="btn pri block" id="exp">엑셀로 저장 (최신본: 현재 데이터 전체)</button>
      <button class="btn block" id="imp" style="margin-top:8px">엑셀 불러오기 (현재 데이터 교체)</button>
      <div class="muted" style="margin-top:8px">마지막 최신본: ${db.meta.lastExportName ? `<b>${esc(db.meta.lastExportName)}</b>` : '없음'}</div>
      <div class="muted" style="margin-top:4px">마지막 백업: ${db.meta.lastBackup ? db.meta.lastBackup.slice(0, 16).replace('T', ' ') : '없음'} · 자동저장: ${storageOK ? '사용 중' : '<b style="color:var(--bad)">불가 — 엑셀 저장 필수</b>'}</div>
      <div class="muted" style="margin-top:4px">구글드라이브·카톡으로 보내기: 엑셀로 저장 후 <b>내 파일 → 다운로드</b>에서 파일을 길게 눌러 <b>공유</b></div>
    </div>` + photoManagerHtml() + `<div class="section-t">착용 확인</div><div class="card"><div class="row"><span class="grow">확인 시작일: ${db.dailyChecks.start}</span><button class="btn sm" id="wearStartEdit">변경</button></div><a class="btn block" href="#/checks" style="margin-top:8px">미확인 날짜 보기 (${missingWearDays(db).length}일)</a></div>` + versionSectionHtml() + seasonSectionHtml(type);
  h += `<div class="section-t">${type} 그룹</div><div class="card">` +
    groups.map((g, i) => `<div class="list-date"><span class="grow"><b>${esc(g.name)}</b> <span class="muted">${tempLabel(g)} · ${groupItems(g.id).length}벌</span></span>
      <button class="btn sm" data-gm="${g.id}" data-d="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn sm" data-gm="${g.id}" data-d="1" ${i === groups.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="btn sm" data-ge="${g.id}">수정</button></div>`).join('') +
    `<button class="btn block" id="gAdd" style="margin-top:8px">+ 그룹 추가</button>
    <div class="muted" style="margin-top:6px">↑↓로 순서 변경 · 수정에서 이름, 기온·추천월, 삭제</div></div>
    <div class="section-t">속성 값</div><div class="card">
      <div class="muted" style="margin-bottom:6px">의류 추가/수정에서 고르는 값 목록입니다. 수정하면 FW·SS의 해당 의류도 함께 바뀝니다. 쓰는 의류가 없는 값(0벌)만 삭제할 수 있습니다.</div>` +
    TERM_FIELDS.map((f) => {
      const list = [...(db.terms[f] || [])].sort((a, b) => a.localeCompare(b));
      const nUse = (v) => db.items.filter((x) => x[f] === v).length;
      const unused = list.filter((v) => !nUse(v)).length;
      const yrValues = f === 'brand' ? [...new Set(db.items.map((x) => yr2(x.yr)))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : Number(b) - Number(a))) : [];
      const yrHtml = f === 'brand' ? `<details class="terms"${openTerms.has('yr') ? ' open' : ''} data-tf="yr"><summary><b>Yr (구입연도)</b> <span class="muted">${yrValues.filter(Boolean).length}개 연도</span></summary>` +
        yrValues.map((y) => {
          const matched = db.items.filter((x) => yr2(x.yr) === y);
          const fw = matched.filter((x) => x.type === 'FW').length;
          const ss = matched.filter((x) => x.type === 'SS').length;
          const detail = [fw ? `FW ${fw}` : '', ss ? `SS ${ss}` : ''].filter(Boolean).join(' · ');
          return `<div class="list-date"><span class="grow">${y ? `${esc(y)}년` : '미입력'} <span class="muted">${matched.length}벌${detail ? ` (${detail})` : ''}</span></span></div>`;
        }).join('') + `</details>` : '';
      return `<details class="terms"${openTerms.has(f) ? ' open' : ''} data-tf="${f}"><summary><b>${FIELD_LABEL[f]}</b> <span class="muted">${list.length}개${unused ? ` · 안 쓰는 값 ${unused}` : ''}</span></summary>` +
        (f === 'hood' ? '<div class="muted" style="margin:4px 0">오른쪽에서 옷 그림의 목 모양(후드 / 칼라 / 일반)을 고릅니다. 새 값은 일반입니다.</div>' : '') +
        list.map((v) => { const n = nUse(v); return `<div class="list-date"><span class="grow">${esc(v)} <span class="muted">${n}벌</span></span>` +
          (f === 'hood' ? `<select data-nk="${esc(v)}" style="width:auto;padding:4px 6px">${Object.entries(NECK_NAME).map(([k, t]) => `<option value="${k}" ${(db.neck[neckKey(v)] || 'plain') === k ? 'selected' : ''}>${t}</option>`).join('')}</select>` : '') +
          `<button class="btn sm" data-te="${f}" data-v="${esc(v)}">수정</button>${n ? '' : `<button class="btn sm danger" data-td="${f}" data-v="${esc(v)}">삭제</button>`}</div>`; }).join('') +
        `</details>` + yrHtml;
    }).join('') + `</div>
    <div class="section-t">색상 (${db.colors.length})</div><div class="card">` +
    db.colors.map((c, i) => `<div class="list-date"><input type="color" data-ci="${i}" value="${esc(c.hex)}" style="width:44px;height:34px;padding:2px">
      <span class="grow">${esc(c.name)} <span class="muted">${esc(c.hex)} · ${db.items.filter((x) => x.color === c.name).length}벌</span></span>
      <button class="btn sm" data-cr="${i}">이름</button>${usedColors.has(c.name) ? '' : `<button class="btn sm danger" data-cd="${i}">삭제</button>`}</div>`).join('') +
    `<button class="btn block" id="cAdd" style="margin-top:8px">+ 색상 추가</button></div>
    <div class="section-t">기타</div><div class="card">
      <button class="btn block danger" id="reset">초기 데이터(출력물 기준)로 되돌리기</button>
      <div class="muted" style="margin-top:6px">이 기기 화면 폭: <b>${innerWidth}px</b> (360px 이상이면 의류 목록이 한 화면 폭에 맞음)</div>
      <div class="muted" style="margin-top:6px">데이터 ${db.items.length}벌 · 사용기록 ${db.usage.length}건 · 최종수정 ${db.meta.updated.slice(0, 16).replace('T', ' ')}</div></div>`;
  $app.innerHTML = h;
  bindBanners();
  document.getElementById('exp').onclick = exportXlsx;
  document.getElementById('imp').onclick = importXlsx;
  document.getElementById('wearStartEdit').onclick = editWearCheckStart;
  bindPhotoManager();
  bindSeasonSection(type);
  bindVersionSection();
  $app.querySelectorAll('[data-gm]').forEach((b) => (b.onclick = () => {
    const i = groups.findIndex((g) => g.id === b.dataset.gm);
    const j = i + Number(b.dataset.d);
    groups.forEach((g, k) => (g.order = k + 1)); // 순서 번호 정리 후 맞바꿈
    [groups[i].order, groups[j].order] = [groups[j].order, groups[i].order];
    save(); render();
  }));
  $app.querySelectorAll('details[data-tf]').forEach((d) => d.addEventListener('toggle', () => { d.open ? openTerms.add(d.dataset.tf) : openTerms.delete(d.dataset.tf); }));
  $app.querySelectorAll('[data-te]').forEach((b) => (b.onclick = () => editTerm(b.dataset.te, b.dataset.v)));
  // Hood 값의 옷 그림 목 모양: 고르면 그 값을 쓰는 옷 그림이 모두 바뀜
  $app.querySelectorAll('[data-nk]').forEach((s) => (s.onchange = () => {
    const k = neckKey(s.dataset.nk);
    if (s.value === 'plain') delete db.neck[k]; else db.neck[k] = s.value;
    save(); toast(`${s.dataset.nk} → ${NECK_NAME[s.value]} 그림`);
  }));
  $app.querySelectorAll('[data-td]').forEach((b) => (b.onclick = () => {
    const f = b.dataset.td, v = b.dataset.v;
    if (db.items.some((x) => x[f] === v)) return alert('이 값을 쓰는 의류가 있어 삭제할 수 없습니다.');
    if (!confirm(`${FIELD_LABEL[f]} 값 '${v}'을(를) 목록에서 삭제할까요?`)) return;
    db.terms[f] = db.terms[f].filter((x) => x !== v);
    const y = scrollY; save(); render(); window.scrollTo(0, y);
  }));
  $app.querySelectorAll('[data-ge]').forEach((b) => (b.onclick = () => editGroup(b.dataset.ge)));
  document.getElementById('gAdd').onclick = () => editGroup(null);
  $app.querySelectorAll('[data-ci]').forEach((inp) => (inp.onchange = () => { db.colors[inp.dataset.ci].hex = inp.value; save(); render(); }));
  $app.querySelectorAll('[data-cr]').forEach((b) => (b.onclick = () => {
    const c = db.colors[b.dataset.cr];
    const n = (prompt('색상 이름 변경 (이 색을 쓰는 의류도 함께 바뀝니다)', c.name) || '').trim();
    if (!n || n === c.name) return;
    if (db.colors.find((x) => x.name === n)) return alert('이미 있는 이름입니다.');
    db.items.forEach((x) => { if (x.color === c.name) x.color = n; });
    c.name = n; save(); render();
  }));
  $app.querySelectorAll('[data-cd]').forEach((b) => (b.onclick = () => { db.colors.splice(b.dataset.cd, 1); save(); render(); }));
  document.getElementById('cAdd').onclick = () => { if (newColorPrompt()) render(); };
  document.getElementById('reset').onclick = () => {
    if (!confirm('현재 데이터를 모두 지우고 초기 데이터로 되돌릴까요?\n먼저 엑셀로 저장해 두는 것을 권장합니다.')) return;
    if (!confirm('정말 되돌릴까요? 되돌릴 수 없습니다.')) return;
    db = buildSeedDB(); normalizeGroups(db); ensureNeck(db); moveModels(db); save(); render();
  };
}

// 속성 값 이름과 이를 쓰는 현재본의 의류를 함께 변경
function editTerm(field, oldValue) {
  const count = db.items.filter((it) => it[field] === oldValue).length;
  const y = scrollY;
  openTerms.add(field);
  modal(`<h2>${esc(FIELD_LABEL[field])} 값 수정</h2><form class="form" id="termEdit">
    <label>기존 값</label><div>${esc(oldValue)}</div>
    <label>새 이름</label><input name="value" value="${esc(oldValue)}" required>
    <div class="muted" id="termPreview" style="margin-top:6px"></div>
    <p>이 값을 사용하는 의류 <b>${count}벌</b>도 함께 변경됩니다.<br><span class="muted">FW·SS와 비활성 의류를 포함합니다. 지난 시즌 최종본은 당시 표기를 유지합니다.</span></p>
    <div id="termError" role="alert" style="color:var(--bad)"></div>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">저장</button></div>
    </form>`, (m, close) => {
    const form = m.querySelector('#termEdit'), input = form.elements.namedItem('value');
    const preview = m.querySelector('#termPreview'), error = m.querySelector('#termError');
    const update = () => { preview.textContent = '저장될 이름: ' + normalizeTerm(field, input.value); error.textContent = ''; };
    input.oninput = update;
    update();
    m.querySelector('#cancel').onclick = close;
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = normalizeTerm(field, input.value);
      if (!value) { error.textContent = '새 이름을 입력하세요.'; return; }
      if (value === oldValue) { close(); return; }
      const key = (v) => normalizeTerm(field, v).toLowerCase();
      if ((db.terms[field] || []).some((v) => v !== oldValue && key(v) === key(value))) {
        error.textContent = '이미 있는 이름입니다. 다른 이름을 입력하세요.'; return;
      }
      if (field === 'hood') {
        const oldKey = neckKey(oldValue), newKey = neckKey(value);
        const shape = db.neck[oldKey] || 'plain';
        if (oldKey !== newKey) delete db.neck[oldKey];
        if (shape === 'plain') delete db.neck[newKey]; else db.neck[newKey] = shape;
      }
      db.terms[field] = db.terms[field].map((v) => v === oldValue ? value : v);
      db.items.forEach((it) => { if (it[field] === oldValue) it[field] = value; });
      save(); close(); render(); window.scrollTo(0, y);
      toast(`${oldValue} → ${value} · ${count}벌 변경됨`);
    };
  });
}

function editGroup(gid) {
  const type = db.viewType;
  const g = gid ? groupById(gid) : { name: '', temp: '' };
  modal(`<h2>${gid ? '그룹 수정' : '그룹 추가'}</h2><form class="form" id="f">
    <label>그룹명</label><input name="name" value="${esc(g.name)}" required>
    <label>기온 · 추천월</label><input name="temp" value="${esc(g.temp)}" placeholder="예: -9 ~ 0℃ · 12~1월">
    <div class="muted" style="margin-top:4px">자유롭게 적습니다. 그룹 이름 옆에 그대로 표시됩니다.</div>
    <div class="row" style="margin-top:14px">${gid ? '<button type="button" class="btn danger" id="gDel">삭제</button>' : ''}
    <span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">저장</button></div></form>`, (m, close) => {
    const f = m.querySelector('#f');
    m.querySelector('#cancel').onclick = close;
    m.querySelector('#gDel')?.addEventListener('click', () => { close(); deleteGroup(gid); });
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = { name: f.name.value.trim(), temp: f.temp.value.trim() };
      if (gid) Object.assign(g, v);
      else db.groups.push({ id: nextId('G', db.groups, 1), type, order: Math.max(0, ...typeGroups(type).map((x) => x.order)) + 1, ...v });
      save(); close(); render();
    };
  });
}

// 그룹 삭제: 소속 의류가 있으면 옮길 그룹을 고른 뒤 옮기고 삭제 (사용기록은 그대로)
function deleteGroup(gid) {
  const g = groupById(gid);
  const items = groupItems(gid);
  const others = typeGroups(g.type).filter((x) => x.id !== gid);
  const finish = () => { db.groups = db.groups.filter((x) => x.id !== gid); typeGroups(g.type).forEach((x, i) => (x.order = i + 1)); save(); render(); };
  if (!items.length) { if (confirm(`'${g.name}' 그룹을 삭제할까요?`)) finish(); return; }
  if (!others.length) return alert('옮길 다른 그룹이 없습니다. 먼저 그룹을 추가하세요.');
  modal(`<h2>그룹 삭제</h2><form class="form" id="f">
    <p>'${esc(g.name)}' 그룹에 의류 <b>${items.length}벌</b>이 있습니다. 어느 그룹으로 옮길까요?<br><span class="muted">옮긴 의류는 그 그룹의 맨 뒤에 놓이고, 사용기록은 그대로 남습니다.</span></p>
    <select name="to">${others.map((o) => `<option value="${o.id}">${esc(o.name)} ${tempLabel(o)}</option>`).join('')}</select>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn danger">옮기고 삭제</button></div></form>`, (m, close) => {
    const f = m.querySelector('#f');
    m.querySelector('#cancel').onclick = close;
    f.onsubmit = (e) => {
      e.preventDefault();
      const to = groupById(f.to.value);
      items.forEach((it, i) => { it.groupId = to.id; it.order = 1e9 + i; });
      normalizeOrder(db);
      close(); finish();
      toast(`${items.length}벌 → ${to.name}, '${g.name}' 삭제됨`);
    };
  });
}

// ---------- 엑셀 ----------
// 공유 버튼(Web Share)은 두지 않음: 안드로이드 크롬이 .xlsx 공유를 막음(Permission denied). 다운로드 후 '내 파일'에서 공유하도록 안내
// 현재 데이터 전체(+ 5년 치 시즌 최종본)를 엑셀 파일로. kind: 최신본 / 시즌최종본 (정보 시트에 적음)
function saveFullXlsx(name, kind) {
  const wb = dbToWorkbook(XLSX, db, kind);
  addFinalsToWorkbook(wb);
  XLSX.writeFile(wb, name);
  db.meta.lastBackup = new Date().toISOString();
  seededNow = false;
}
// 엑셀로 저장 = 최신본. 다운로드 폴더에 최신본은 하나만 두도록 이전 파일을 지우라고 안내
function exportXlsx() {
  const d = new Date();
  const name = `의류관리_최신본_${todayStr().replace(/-/g, '')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.xlsx`;
  const prev = db.meta.lastExportName;
  saveFullXlsx(name, '최신본');
  db.meta.lastExportName = name;
  save();
  render();
  alert(`저장됨: ${name} (다운로드 폴더)` + (prev && prev !== name ? `\n\n다운로드 폴더에서 이전 최신본 「${prev}」을(를) 지우세요. 최신본은 하나만 두면 됩니다.` : '') +
    '\n\n드라이브·카톡으로 보내려면 내 파일 → 다운로드에서 파일을 길게 눌러 공유하세요.');
}
function importXlsx() {
  const inp = document.getElementById('fileIn');
  inp.value = '';
  inp.onchange = async () => {
    const file = inp.files[0];
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      const nd = workbookToDb(XLSX, wb);
      const finals = readFinalsFromWorkbook(wb);
      const info = wb.Sheets['정보'] ? Object.fromEntries(XLSX.utils.sheet_to_json(wb.Sheets['정보'], { defval: '' }).map((r) => [r['항목'], r['값']])) : {};
      if (!confirm(`${file.name}\n${info['파일종류'] ? info['파일종류'] + ' · ' : ''}저장 ${info['저장일시'] || '알 수 없음'}\n의류 ${nd.items.length}벌, 사용기록 ${nd.usage.length}건\n\n현재 데이터를 이 파일로 교체할까요?\n(파일을 저장한 뒤에 넣은 기록은 사라집니다)`)) return;
      nd.viewType = db.viewType;
      nd.meta.lastBackup = db.meta.lastBackup;
      nd.meta.lastExportName = db.meta.lastExportName;
      normalizeGroups(nd); // 구형 엑셀의 줄임말 그룹명 호환
      moveModels(nd); // 구형 엑셀의 Hood 칸 모델명 호환
      relinkSeasons(nd);
      db = nd;
      if (finals.length) { const keep = loadSnaps().filter((x) => !finals.some((f) => f.id === x.id)); saveSnaps([...keep, ...finals]); }
      seededNow = false;
      save();
      toast('불러오기 완료');
      go('#/');
      render();
    } catch (e) {
      alert('불러오기 실패: ' + e.message);
    }
  };
  inp.click();
}

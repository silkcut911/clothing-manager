// 시즌 관리(만들기 → 진행 → 종료), 시즌 최종본, 지난 시즌 보기, 작년 오늘, 5년 보관
// FW와 SS는 각각 따로 종료한다

// ---------- 시즌 최종본 (브라우저에 따로 보관) ----------
const SNAP_KEY = 'clothes-snaps-v1';
function loadSnaps() {
  try { return JSON.parse(localStorage.getItem(SNAP_KEY) || '[]').map((f) => { normalizeItemStates(snapDb(f)); return f; }); } catch (e) { return []; }
}
function saveSnaps(list) {
  list.forEach((f) => normalizeItemStates(snapDb(f)));
  try { localStorage.setItem(SNAP_KEY, JSON.stringify(list)); return true; }
  catch (e) { alert('저장 공간이 부족해 시즌 최종본을 저장하지 못했습니다. 엑셀로 저장해 두세요.'); return false; }
}
function migrateStateSnapshots() {
  try {
    const raw = localStorage.getItem(SNAP_KEY);
    if (!raw) return;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    list.forEach((f) => normalizeItemStates(snapDb(f)));
    if (JSON.stringify(list) !== raw) saveSnaps(list);
  } catch (e) { /* 읽을 수 없는 기존 백업은 덮어쓰지 않는다. */ }
}
const seasonById = (id) => db.seasons.find((s) => s.id === id);
// 종료된 시즌의 실제 기록 (잠그지 않음: 고치면 그 시즌 최종본에도 반영 — syncFinal)
const isPastRec = (u) => !u.planned && seasonById(u.seasonId)?.status === 'ended';
// 최종본: 그 구분의 종료된 시즌들, 최근 시즌부터
const finalsOf = (type) => loadSnaps().filter((x) => x.type === type && x.kind === 'final').sort((a, b) => (b.seasonStart || '').localeCompare(a.seasonStart || ''));

// 한 구분(FW/SS)의 데이터만 떼어 냄. cut 이면 실제 기록은 기준일까지, 예정일은 날짜와 상관없이 예정 그대로
function typeData(type, { baseDate = todayStr(), cut = false } = {}) {
  normalizeItemStates(db);
  const items = db.items.filter((i) => i.type === type);
  const ids = new Set(items.map((i) => i.id));
  return {
    seasons: db.seasons.filter((s) => s.type === type),
    groups: db.groups.filter((g) => g.type === type),
    items,
    usage: db.usage.filter((u) => ids.has(u.itemId) && (u.planned || !cut || u.date <= baseDate)),
    colors: db.colors,
    currentSeason: db.currentSeason[type],
  };
}
function makeSnap(type, kind, { name = '', baseDate = todayStr(), cut = false, seasonId = db.currentSeason[type] } = {}) {
  const s = seasonById(seasonId);
  return {
    id: 'S' + Date.now() + Math.random().toString(36).slice(2, 5),
    type, kind, name, baseDate, cut, seasonId,
    seasonName: s?.name || '', seasonStart: s?.start || '',
    created: new Date().toISOString(),
    data: JSON.parse(JSON.stringify(typeData(type, { baseDate, cut }))),
  };
}
function addSnap(snap) { return saveSnaps([...loadSnaps(), snap]); }

// 최종본을 앱 전체 구조로 (지난 시즌 보기용)
function snapDb(snap) {
  const d = snap.data;
  return {
    version: 1, seasons: d.seasons, currentSeason: { FW: null, SS: null, [snap.type]: snap.kind === 'final' ? snap.seasonId : d.currentSeason },
    viewType: snap.type, groups: d.groups, colors: d.colors, items: d.items, usage: d.usage, terms: db.terms, meta: { lastBackup: null, updated: snap.created },
  };
}
// 지난 시즌 기록을 고치면 그 시즌 최종본에도 같은 내용 반영 (지난 시즌 보기·작년 오늘이 고친 내용을 보여 주도록)
function syncFinal(u, removed = false) {
  if (!u || u.planned || seasonById(u.seasonId)?.status !== 'ended') return;
  const list = loadSnaps();
  let hit = false;
  for (const f of list) {
    if (f.kind !== 'final' || f.seasonId !== u.seasonId) continue;
    const rest = f.data.usage.filter((x) => x.id !== u.id);
    f.data.usage = removed ? rest : [...rest, { ...u }];
    hit = true;
  }
  if (hit) saveSnaps(list);
}

// ---------- 의류 상태: 적용 시즌과 상태의 이력 ----------
function stateSeasonCaption(type, year) {
  if (year == null) return '시즌 미지정';
  return db.seasons.find((s) => s.type === type && seasonYear(s) === year)?.name ||
    (type === 'FW' ? `FW ${year}-${String(year + 1).slice(-2)}` : `SS ${year}`);
}
function itemStateSection(it) {
  return `<section class="card" id="itemStates"><div class="row"><b class="grow">시즌별 상태</b><button class="btn sm" id="stateAdd">상태 변경</button></div>
    <p class="muted state-note">비활성 처리한 시즌까지 표시하고 다음 시즌부터 숨깁니다. 비활성 저장 시 사진은 삭제됩니다. 지난 시즌도 수정할 수 있습니다.</p>
    ${it.stateHistory.length ? it.stateHistory.map((e, n) => `<div class="list-date"><span class="grow">${esc(stateSeasonCaption(it.type, e.season))}</span><span>${e.status === 'active' ? '활성' : '비활성'}</span><button class="btn sm" data-state-edit="${n}">수정</button></div>`).join('') : '<div class="muted">활성 · 상태 변경 이력 없음</div>'}</section>`;
}
function bindItemStateSection(it) {
  document.getElementById('stateAdd').onclick = () => editItemState(it.id);
  $app.querySelectorAll('[data-state-edit]').forEach((button) => {
    button.onclick = () => editItemState(it.id, Number(button.dataset.stateEdit));
  });
}
// 바뀐 시즌 이후 최종본의 상태만 갱신한다. 목표와 착용 기록은 건드리지 않는다.
function saveItemStateHistory(it, history, affectedYear, deletePhoto = false) {
  const previousFinals = loadSnaps(), finals = JSON.parse(JSON.stringify(previousFinals));
  for (const f of finals.filter((f) => f.type === it.type)) {
    const s = f.data.seasons.find((s) => s.id === f.seasonId);
    const year = s ? seasonYear(s) : Number((f.seasonStart || '').slice(0, 4));
    const old = f.data.items.find((x) => x.id === it.id);
    if (old && (affectedYear == null || year >= affectedYear)) old.stateHistory = history.map((e) => ({ ...e }));
  }
  if (!saveSnaps(finals)) return false;
  const previousHistory = it.stateHistory, photo = it.photo, hadPhoto = Object.hasOwn(it, 'photo'), meta = { ...db.meta };
  // 재활성 이력을 지워 현재 상태가 비활성으로 바뀌는 경우도 포함한다.
  deletePhoto ||= itemStateInfo(db, it).active && !itemStateInfo(db, { ...it, stateHistory: history }).active;
  it.stateHistory = history.map((e) => ({ ...e }));
  if (deletePhoto) delete it.photo;
  if (save()) {
    if (deletePhoto) invalidateItemPhoto(it.id);
    return true;
  }
  it.stateHistory = previousHistory;
  if (hadPhoto) it.photo = photo; else delete it.photo;
  Object.assign(db.meta, meta);
  saveSnaps(previousFinals);
  alert('저장 공간이 부족해 상태를 저장하지 못했습니다. 기존 상태와 사진을 유지합니다. 엑셀로 백업한 뒤 다시 시도하세요.');
  return false;
}
function editItemState(id, index = null) {
  const it = itemById(id), old = index == null ? null : it.stateHistory[index];
  const years = [...new Set([...db.seasons.filter((s) => s.type === it.type).map(seasonYear),
    ...it.stateHistory.filter((e) => e.season != null).map((e) => e.season)])].sort((a, b) => b - a);
  const initialYear = old ? old.season : years.includes(itemStateYear(db, it)) ? itemStateYear(db, it) : years[0] ?? null;
  const initialStatus = old?.status || (it.active ? 'inactive' : 'active');
  modal(`<h2>${old ? '시즌별 상태 수정' : '시즌별 상태 변경'}</h2><form class="form" id="stateForm">
    <p>${itemTitle(it)}</p><label for="stateSeason">적용 시즌</label><select id="stateSeason" name="season">${years.map((year) => `<option value="${year}" ${initialYear === year ? 'selected' : ''}>${esc(stateSeasonCaption(it.type, year))}</option>`).join('')}<option value="" ${initialYear == null ? 'selected' : ''}>시즌 미지정</option></select>
    <label for="stateStatus">상태</label><select id="stateStatus" name="status"><option value="active" ${initialStatus === 'active' ? 'selected' : ''}>활성</option><option value="inactive" ${initialStatus === 'inactive' ? 'selected' : ''}>비활성</option></select>
    <p class="muted state-note" id="stateEffect"></p><div class="row" style="margin-top:12px">${old ? '<button type="button" class="btn danger" id="stateRemove">이력 삭제</button>' : ''}<span class="grow"></span><button type="button" class="btn" id="stateCancel">취소</button><button class="btn pri" type="submit">저장</button></div></form>`, (m, close) => {
    const form = m.querySelector('#stateForm');
    const effect = () => {
      const season = form.elements.season.value === '' ? null : Number(form.elements.season.value);
      const caption = stateSeasonCaption(it.type, season);
      m.querySelector('#stateEffect').textContent = season == null ? '적용 시즌을 모르는 기존 상태로 보관합니다.' :
        form.elements.status.value === 'active' ? `${caption}부터 다시 표시하고 추천·목표 설정에 포함합니다.` :
          `${caption}에는 회색으로 표시하고 목표·실적을 유지합니다. 다음 ${it.type} 시즌부터 기본 목록과 추천·목표 대상에서 제외합니다.`;
      if (form.elements.status.value === 'inactive') m.querySelector('#stateEffect').textContent += ' 저장하면 현재 의류 사진도 삭제됩니다.';
    };
    form.onchange = effect; effect();
    m.querySelector('#stateCancel').onclick = close;
    m.querySelector('#stateRemove')?.addEventListener('click', () => {
      const history = it.stateHistory.filter((e, n) => n !== index);
      if (saveItemStateHistory(it, history, old.season)) { close(); render(); }
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const season = form.elements.season.value === '' ? null : Number(form.elements.season.value);
      const history = it.stateHistory.filter((e, n) => n !== index);
      if (index != null && history.some((e) => e.season === season)) return alert('이 시즌의 이력이 이미 있습니다. 해당 이력에서 수정하세요.');
      const next = { stateHistory: history };
      setItemState(db, next, form.elements.status.value === 'active', season);
      const affectedYear = old && (old.season == null || season == null) ? null : old ? Math.min(old.season, season) : season;
      if (saveItemStateHistory(it, next.stateHistory, affectedYear, form.elements.status.value === 'inactive')) { close(); render(); toast('시즌별 상태를 저장했습니다'); }
    };
  });
}

// 5년 보관: 5년이 지난 사용일, 종료된 시즌과 그 최종본은 정리 (시작할 때)
function pruneOld() {
  const cutoff = addDays(todayStr(), -365 * 5);
  const old = new Set(db.seasons.filter((s) => s.status === 'ended' && s.end < cutoff).map((s) => s.id));
  db.usage = db.usage.filter((u) => u.planned || u.date >= cutoff);
  db.seasons = db.seasons.filter((s) => !old.has(s.id));
  const snaps = loadSnaps();
  const keep = snaps.filter((x) => !(x.kind === 'final' && old.has(x.seasonId)));
  if (keep.length !== snaps.length) saveSnaps(keep);
}

// ---------- 설정: 시즌 칸 ----------
function seasonSectionHtml(type) {
  const list = db.seasons.filter((s) => s.type === type);
  const rank = { active: 0, ready: 1, ended: 2 };
  list.sort((a, b) => rank[a.status] - rank[b.status] || b.start.localeCompare(a.start));
  const finals = finalsOf(type);
  const row = (s) => {
    const fin = finals.find((f) => f.seasonId === s.id);
    const btns = s.status === 'active'
      ? `<button class="btn sm" data-se="${s.id}">기간 수정</button><button class="btn sm" data-targets="${s.id}">목표 횟수 전체 설정</button><button class="btn sm danger" data-send="${s.id}">이번 시즌 종료</button>`
      : s.status === 'ready'
        ? `<button class="btn sm" data-se="${s.id}">기간 수정</button><button class="btn sm pri" data-sstart="${s.id}">시즌 시작</button><button class="btn sm danger" data-sdel="${s.id}">삭제</button>`
        : fin ? `<button class="btn sm" onclick="go('#/past/${fin.id}')">보기</button>` : '<span class="muted">최종본 없음</span>';
    return `<div class="list-date" style="flex-wrap:wrap"><span style="flex:1 1 100%"><span class="badge ${s.status === 'active' ? 'b-new' : s.status === 'ready' ? 'b-plan' : 'b-off'}" style="margin:0 6px 0 0">${SEASON_STATUS[s.status]}</span><b>${esc(s.name)}</b>
      <div class="muted">${s.start} ~ ${s.end} · 사용일 집계 ${countWindow(type, seasonYear(s)).join(' ~ ')}</div></span><span class="row" style="gap:4px;margin-left:auto;flex-wrap:wrap">${btns}</span></div>`;
  };
  const ids = new Set(db.items.filter((i) => i.type === type).map((i) => i.id));
  const orphan = db.usage.filter((u) => ids.has(u.itemId) && !u.seasonId).sort((a, b) => a.date.localeCompare(b.date));
  // 시즌이 없는 사용일: 옷 이름과 함께, 누르면 그 옷의 의류 상세(거기서 날짜·삭제)
  const orphanHtml = orphan.length ? `<div class="banner" style="margin:0 0 8px">시즌이 없는 사용일 <b>${orphan.length}건</b> · 그 기간의 시즌을 만들면 자동으로 들어갑니다. 눌러서 의류 상세에서 고칠 수 있습니다.` +
    orphan.map((u) => { const it = itemById(u.itemId); return `<a class="list-date" href="#/item/${it.id}" style="color:inherit;text-decoration:none;padding:6px 0">${chip(it, 'sm')}<span class="grow">${u.date}${u.planned ? ' (예정)' : ''} · <b>${esc(it.brand)}</b> ${esc(it.color)} ${esc(it.kind)}</span>›</a>`; }).join('') + `</div>` : '';
  return `<div class="section-t">${type} 시즌</div><div class="card">${orphanHtml}${list.map(row).join('') || `<div class="muted">${type} 시즌이 없습니다.</div>`}
    <button class="btn block" id="sAdd" style="margin-top:8px">+ 새 시즌 만들기</button>
    <div class="muted" style="margin-top:6px">새 시즌은 미리 만들어 둘 수 있습니다(준비중). 진행중 시즌을 직접 종료하면 최종본이 저장되고, 전체 데이터를 엑셀(시즌최종본)로도 받을 수 있습니다. 그다음 준비중 시즌을 시작하세요. 날짜가 지나도 자동으로 바뀌지 않습니다. 사용일은 날짜로 시즌이 정해집니다(${type} ${WINDOW_TEXT[type]}).</div></div>`;
}
function bindSeasonSection(type) {
  document.getElementById('sAdd').onclick = () => editSeason(null, type);
  $app.querySelectorAll('[data-se]').forEach((b) => (b.onclick = () => editSeason(b.dataset.se, type)));
  $app.querySelectorAll('[data-send]').forEach((b) => (b.onclick = () => go('#/end/' + b.dataset.send)));
  $app.querySelectorAll('[data-sstart]').forEach((b) => (b.onclick = () => startSeason(b.dataset.sstart)));
  $app.querySelectorAll('[data-targets]').forEach((b) => (b.onclick = () => go('#/targets/' + b.dataset.targets)));
  $app.querySelectorAll('[data-sdel]').forEach((b) => (b.onclick = () => {
    const s = seasonById(b.dataset.sdel);
    if (!confirm(`준비중인 ${s.name}을(를) 삭제할까요?`)) return;
    db.seasons = db.seasons.filter((x) => x.id !== s.id); relinkSeasons(db); save(); render();
  }));
}

// 시즌 만들기/기간 수정 (만들면 '준비중')
function editSeason(sid, type) {
  const s = sid ? seasonById(sid) : null;
  const last = db.seasons.filter((x) => x.type === type).sort((a, b) => b.start.localeCompare(a.start))[0];
  const y = last ? Number(last.start.slice(0, 4)) + 1 : new Date().getFullYear();
  const def = s || (type === 'FW' ? { name: `FW ${y}-${String(y + 1).slice(2)}`, start: `${y}-09-01`, end: `${y + 1}-04-30` } : { name: `SS ${y}`, start: `${y}-05-01`, end: `${y}-09-30` });
  modal(`<h2>${s ? '시즌 기간 수정' : `${type} 새 시즌 만들기`}</h2><form class="form" id="f">
    <label>이름</label><input name="name" value="${esc(def.name)}" required>
    <div class="two"><div><label>시작일</label><input type="date" name="start" value="${def.start}" required></div><div><label>종료일</label><input type="date" name="end" value="${def.end}" required></div></div>
    ${s ? '' : '<div class="muted" style="margin-top:6px">준비중으로 만들어집니다. 지금 시즌은 그대로 계속 쓰고, 나중에 [시즌 시작]을 누르면 시작됩니다.</div>'}
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">저장</button></div></form>`, (m, close) => {
    const f = m.querySelector('#f');
    m.querySelector('#cancel').onclick = close;
    f.onsubmit = (e) => {
      e.preventDefault();
      const v = { name: f.name.value.trim(), start: f.start.value, end: f.end.value };
      if (!v.name || v.start >= v.end) return alert('이름과 기간을 확인하세요.');
      const dup = db.seasons.find((x) => x !== s && x.type === type && seasonYear(x) === seasonYear({ type, ...v }));
      if (dup) return alert(`같은 집계 기간의 시즌(${dup.name})이 이미 있습니다.`);
      if (s) Object.assign(s, v);
      else {
        let id = `${type}${v.start.slice(0, 4)}`;
        while (seasonById(id)) id += 'b';
        db.seasons.push({ id, type, status: 'ready', ...v });
      }
      relinkSeasons(db); // 그 기간에 이미 기록된 사용일이 이 시즌으로 들어감
      save(); close(); render();
    };
  });
}

// ---------- 시즌 종료: 검토 화면에서 확인·수정한 뒤 직접 종료 ----------
function viewEnd(sid) {
  const s = seasonById(sid);
  if (!s || s.status !== 'active') return go('#/settings');
  const type = s.type;
  setTop({ title: `${s.name} 종료`, back: true });
  setNav('settings');
  const items = db.items.filter((i) => i.type === type);
  const tot = groupStats(db, items);
  const ids = new Set(items.map((i) => i.id));
  const planned = db.usage.filter((u) => u.planned && ids.has(u.itemId)).sort((a, b) => a.date.localeCompare(b.date));
  const due = planned.filter((u) => u.date <= todayStr());
  let h = `<div class="card"><div class="title">${esc(s.name)} · ${s.start} ~ ${s.end}</div>
      <div class="stat3" style="margin-top:10px">
        <div><b>${tot.cur}<span class="muted">/${tot.tg}</span></b><span class="muted">사용 ${pct(tot.pct)}</span></div>
        <div><b>${tot.ach}<span class="muted">/${tot.n}</span></b><span class="muted">목표달성</span></div>
        <div><b>${planned.length}</b><span class="muted">예정</span></div>
      </div>
      <p class="muted" style="margin-top:10px">종료하면 <b>${esc(s.name)} 최종본</b>이 저장됩니다. 지난 착용 기록과 시즌별 상태는 의류 상세에서 나중에도 수정할 수 있습니다.</p></div>`;
  if (due.length) {
    h += `<div class="section-t">⚠ 확인 필요한 예정일 ${due.length}건 (누르면 확정·변경·삭제)</div><div class="card">` +
      due.map((u) => { const it = itemById(u.itemId); return `<div class="list-date" data-pu="${u.id}" style="cursor:pointer">${chip(it, 'sm')}<span class="grow">${itemTitle(it)}</span><span class="badge b-plan">${md(u.date)} 지남</span></div>`; }).join('') +
      `<div class="muted" style="margin-top:6px">날짜가 지난 예정일을 정리해야 종료할 수 있습니다.</div></div>`;
  }
  const future = planned.length - due.length;
  if (future) h += `<div class="card muted">아직 오지 않은 예정일 ${future}건은 다음 시즌을 시작할 때 새 시즌으로 넘어갑니다.</div>`;
  h += `<div class="section-t">전체 목록 (Dates 칸을 눌러 사용일 수정, 다른 칸은 의류 상세)</div>` + homeTable(typeGroups(type));
  h += `<div class="card" style="margin-top:12px">
      <label class="row" style="gap:8px"><input type="checkbox" id="endOk" style="width:auto"> 내용을 확인했고 ${esc(s.name)}을(를) 종료합니다</label>
      <button class="btn danger block" id="endBtn" style="margin-top:10px" disabled>이번 시즌 종료하고 최종본 저장</button>
      <a class="btn block" href="#/settings" style="margin-top:8px">아직 종료하지 않음</a></div>`;
  $app.innerHTML = h;
  $app.querySelectorAll('tr[data-i]').forEach((tr) => (tr.onclick = (e) => {
    const dm = e.target.closest('[data-dm]');
    dm ? manageDates(dm.dataset.dm) : go('#/item/' + tr.dataset.i);
  }));
  $app.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => go('#/group/' + b.dataset.g)));
  const ok = document.getElementById('endOk'), btn = document.getElementById('endBtn');
  ok.onchange = () => (btn.disabled = !ok.checked || due.length > 0);
  btn.onclick = () => {
    if (due.length) return alert('날짜가 지난 예정일을 먼저 정리하세요.');
    if (!confirm(`${s.name}을(를) 종료할까요?\n최종본이 저장됩니다. 지난 시즌 기록은 나중에도 고칠 수 있습니다.`)) return;
    const snap = makeSnap(type, 'final', { name: `${s.name} 최종본`, seasonId: s.id });
    if (!addSnap(snap)) return;
    s.status = 'ended';
    db.currentSeason[type] = null;
    save();
    if (confirm(`${s.name}을(를) 종료하고 최종본을 저장했습니다.\n지금까지의 전체 데이터를 엑셀(시즌최종본)로 저장할까요? (권장)`))
      saveFullXlsx(`의류관리_시즌최종본_${s.name.replace(/\s+/g, '')}_${todayStr().replace(/-/g, '')}.xlsx`, '시즌최종본');
    go('#/settings');
  };
}

// ---------- 목표 횟수 전체 설정 (입력 중에는 저장하지 않음) ----------
function targetContext(s) {
  const isActive = (it) => itemStateInfo(db, it, seasonYear(s)).active;
  const items = db.items.filter((it) => it.type === s.type).sort((a, b) =>
    (groupById(a.groupId)?.order || 0) - (groupById(b.groupId)?.order || 0) || a.order - b.order);
  const prev = finalsOf(s.type).find((f) => f.seasonId !== s.id && f.seasonStart < s.start);
  const previous = (id) => {
    const it = prev?.data.items.find((it) => it.id === id);
    return it ? { tg: it.tg, cur: prev.data.usage.filter((u) => u.itemId === id && !u.planned && u.seasonId === prev.seasonId).length } : null;
  };
  const original = Object.fromEntries(items.map((it) => [it.id, s.originalTargets?.[it.id] ?? it.tg]));
  return { s, items, prev, previous, original, isActive };
}
function targetEditorHtml(ctx, starting = false) {
  const { s, items, prev, previous, isActive } = ctx;
  const rows = (list) => {
    let groupId;
    return list.map((it) => {
      const heading = groupId !== it.groupId ? `<div class="section-t">${esc(groupById(it.groupId)?.name || '그룹 없음')}</div>` : '';
      groupId = it.groupId;
      const p = previous(it.id);
      const line1 = [it.brand, it.pad, it.hood, it.kind, it.pocket].filter(Boolean).map(esc).join(' · ');
      const line2 = [it.color, it.fit, it.material, it.model, it.length, yr2(it.yr), it.nx, !it.active ? '비활성' : ''].filter(Boolean).map(esc).join(' · ');
      return heading + `<div class="target-item" data-target-item="${esc(it.id)}">${chip(it, 'sm', chipLabel(it))}<div class="target-body">
        <div class="target-spec target-spec-main" title="${esc([it.brand, it.pad, it.hood, it.kind, it.pocket].filter(Boolean).join(' · '))}">${line1}</div>
        <div class="target-spec" title="${esc([it.color, it.fit, it.material, it.model, it.length, yr2(it.yr), it.nx, it.memo].filter(Boolean).join(' · '))}">${line2 || '&nbsp;'}</div>
        <div class="target-values"><span class="muted">${p ? `지난 목표 ${p.tg}회 / 실제 <b>${p.cur}회</b>` : '지난 기록 없음'}</span><span class="target-count-edit"><button type="button" class="target-edit" data-target-edit aria-expanded="false" aria-label="${esc(it.brand + ' ' + it.color)} 목표 수정">새 목표 <b data-target-value>${esc(it.tg)}</b>회</button><span class="target-adjust" hidden><span>새 목표</span><button type="button" data-target-step="-1" aria-label="목표 1회 줄이기">−</button><input aria-label="${esc(it.brand + ' ' + it.color)} 새 목표" type="number" name="tg_${esc(it.id)}" min="0" step="1" inputmode="numeric" required value="${esc(it.tg)}"><button type="button" data-target-step="1" aria-label="목표 1회 늘리기">+</button></span></span>
        ${starting ? `<select class="target-action" aria-label="${esc(it.brand + ' ' + it.color)} 처리" name="act_${esc(it.id)}">${[['keep', '유지'], ['off', '비활성'], ['del', '제외']].map(([v, t]) => `<option value="${v}" ${v === (isActive(it) ? 'keep' : 'off') ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}</div></div></div>`;
    }).join('');
  };
  return `<p class="muted target-note">${prev ? `참조: ${esc(prev.seasonName)} · 실제 착용 횟수 기준` : '참조할 지난 시즌 최종본이 없습니다.'}</p>
    ${s.targetOrigin === '기능 도입' ? '<p class="muted target-note">기존 시즌의 원래 목표는 기능을 처음 적용했을 때의 목표입니다.</p>' : starting ? '<p class="muted target-note">시즌 시작 시 확정한 목표를 원래 목표로 보관합니다.</p>' : ''}
    <div class="target-tools"><button type="button" class="btn sm" id="targetFill" ${prev ? '' : 'disabled'}>지난 시즌 실제 횟수로 일괄 채우기</button><button type="button" class="btn sm" id="targetReset">이번 시즌 원래 목표로 되돌리기</button></div>
    <p class="muted target-note">${starting ? '유지 선택' : '활성'} 의류에 적용 · 지난 기록이 없는 옷은 입력값 유지${starting ? '<br>시작 전 되돌리기 기준: 현재 등록된 목표' : ''}</p>
    <div class="target-total" id="targetTotal" aria-live="polite"></div>
    ${rows(items.filter(isActive)) || '<p class="muted">활성 의류가 없습니다.</p>'}
    ${items.some((it) => !isActive(it)) ? `<details class="target-inactive"><summary>비활성 의류 (${items.filter((it) => !isActive(it)).length}벌)</summary>${rows(items.filter((it) => !isActive(it)))}</details>` : ''}`;
}
function bindTargetEditor(root, ctx, starting = false) {
  const input = (it) => root.elements['tg_' + it.id];
  const active = (it) => starting ? root.elements['act_' + it.id].value === 'keep' : ctx.isActive(it);
  const update = () => {
    for (const it of ctx.items) {
      const field = input(it), control = field.closest('.target-count-edit');
      control.querySelector('[data-target-value]').textContent = field.value;
      control.classList.toggle('is-changed', field.value !== '' && field.validity.valid && Number(field.value) !== Number(it.tg));
    }
    const list = ctx.items.filter(active);
    const before = list.reduce((sum, it) => sum + (it.tg || 0), 0);
    const after = list.reduce((sum, it) => sum + (Number(input(it).value) || 0), 0);
    root.querySelector('#targetTotal').textContent = `활성 ${list.length}벌 · 목표 합계 ${before}회 → ${after}회`;
  };
  root.querySelector('#targetFill').onclick = () => {
    for (const it of ctx.items.filter(active)) {
      const p = ctx.previous(it.id);
      if (p) input(it).value = p.cur;
    }
    update();
  };
  root.querySelector('#targetReset').onclick = () => {
    for (const it of ctx.items.filter(active)) input(it).value = ctx.original[it.id];
    update();
  };
  root.addEventListener('input', update);
  root.addEventListener('change', update);
  const closeEditors = () => root.querySelectorAll('.target-item.is-editing').forEach((row) => {
    row.classList.remove('is-editing');
    row.querySelector('.target-edit').hidden = false;
    row.querySelector('.target-edit').setAttribute('aria-expanded', 'false');
    row.querySelector('.target-adjust').hidden = true;
  });
  root.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-target-edit]');
    if (toggle) {
      closeEditors();
      const row = toggle.closest('.target-item');
      row.classList.add('is-editing'); toggle.hidden = true; toggle.setAttribute('aria-expanded', 'true');
      row.querySelector('.target-adjust').hidden = false;
      row.querySelector('[data-target-step="1"]').focus({ preventScroll: true });
      return;
    }
    const step = e.target.closest('[data-target-step]');
    if (step) {
      const field = step.closest('.target-adjust').querySelector('input');
      const current = Number(field.value);
      field.value = Math.max(0, (Number.isInteger(current) ? current : 0) + Number(step.dataset.targetStep));
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (!e.target.closest('.target-count-edit')) closeEditors();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const toggle = e.target.closest('.target-item')?.querySelector('.target-edit');
    closeEditors(); toggle?.focus();
  });
  root.addEventListener('focusout', () => {
    requestAnimationFrame(() => {
      if (!root.querySelector('.target-count-edit:focus-within')) closeEditors();
    });
  });
  update();
}
function readTargetValues(form, items) {
  const values = Object.fromEntries(items.map((it) => [it.id, Number(form.elements['tg_' + it.id].value)]));
  return items.every((it) => form.elements['tg_' + it.id].value.trim() !== '' && Number.isInteger(values[it.id]) && values[it.id] >= 0) ? values : null;
}
function viewTargets(sid) {
  const s = seasonById(sid);
  setTop({ title: '목표 횟수 전체 설정', back: true }); setNav('settings');
  if (!s || s.status !== 'active') {
    $app.innerHTML = '<div class="card">진행중인 시즌에서 목표 횟수를 설정할 수 있습니다.</div>'; return;
  }
  const ctx = targetContext(s);
  $app.innerHTML = `<h2>${esc(s.name)}</h2><form id="targetForm">${targetEditorHtml(ctx)}<div class="target-footer"><button type="button" class="btn" id="targetCancel">취소</button><button class="btn pri" type="submit">전체 적용</button></div></form>`;
  const form = document.getElementById('targetForm');
  bindTargetEditor(form, ctx);
  document.getElementById('targetCancel').onclick = () => go('#/settings');
  form.onsubmit = (e) => {
    e.preventDefault();
    const values = readTargetValues(form, ctx.items);
    if (!values) { alert('목표 횟수는 0 이상의 정수로 입력하세요.'); return; }
    for (const it of ctx.items) it.tg = values[it.id];
    save(); go('#/settings'); toast('목표 횟수를 전체 적용했습니다');
  };
}

// ---------- 준비중 시즌 시작: 목록 정리(유지/비활성/제외, 새 목표) ----------
function startSeason(sid) {
  const s = seasonById(sid);
  const type = s.type;
  const act = db.seasons.find((x) => x.type === type && x.status === 'active');
  if (act) {
    if (confirm(`진행중인 ${act.name}을(를) 먼저 종료해야 합니다.\n종료 검토 화면으로 갈까요?`)) go('#/end/' + act.id);
    return;
  }
  const ctx = targetContext(s), { items } = ctx;
  modal(`<h2>${esc(s.name)} 시작 · 목록 정리</h2>
    <div class="muted target-note" style="margin-bottom:8px">이 시즌에 적용되는 상태를 불러왔습니다. ‘비활성’은 이 시즌까지 표시하고 다음 시즌부터 숨기며 사진은 삭제합니다. 처분예정은 활성과 별개입니다. New는 산 해와 다음 해까지만 남습니다.</div>
    <form id="f"><div class="target-start">${targetEditorHtml(ctx, true)}</div>
    <div class="muted" style="margin-top:6px">'제외'는 목록에서 삭제합니다. 지난 시즌 기록은 최종본에 남습니다.</div>
    <div class="row" style="margin-top:12px"><span class="grow"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn pri">${esc(s.name)} 시작</button></div></form>`, (m, close) => {
    const f = m.querySelector('#f');
    bindTargetEditor(f, ctx, true);
    m.querySelector('#cancel').onclick = close;
    f.onsubmit = (e) => {
      e.preventDefault();
      const targets = readTargetValues(f, items);
      if (!targets) { alert('목표 횟수는 0 이상의 정수로 입력하세요.'); return; }
      const v = Object.fromEntries(new FormData(f));
      const del = items.filter((it) => v['act_' + it.id] === 'del');
      if (del.length && !confirm(`${del.length}벌을 목록에서 제외(삭제)합니다. 계속할까요?`)) return;
      const previousDb = JSON.stringify(db);
      for (const it of items) {
        const a = v['act_' + it.id];
        it.tg = targets[it.id];
        if (a !== 'del' && (a === 'keep') !== itemStateInfo(db, it, seasonYear(s)).active)
          setItemState(db, it, a === 'keep', seasonYear(s));
        if (a === 'off') delete it.photo;
      }
      // New는 산 해와 다음 해까지 (예: SS 2027 시작 → 26·27년 산만 New 유지)
      const sy = Number(s.start.slice(2, 4));
      for (const it of items) if (it.nx === 'New' && Number(it.yr) < sy - 1) it.nx = '';
      const delIds = new Set(del.map((i) => i.id));
      db.items = db.items.filter((i) => !delIds.has(i.id));
      db.usage = db.usage.filter((u) => !delIds.has(u.itemId));
      normalizeOrder(db);
      s.status = 'active';
      db.currentSeason[type] = s.id;
      s.originalTargets = Object.fromEntries(db.items.filter((it) => it.type === type).map((it) => [it.id, it.tg]));
      s.targetOrigin = '시즌 시작';
      if (!save()) {
        db = JSON.parse(previousDb); normalizeItemStates(db); close(); render();
        alert('저장 공간이 부족해 시즌을 시작하지 못했습니다. 기존 시즌과 의류 사진을 유지합니다. 엑셀로 백업한 뒤 다시 시도하세요.');
        return;
      }
      items.filter((it) => v['act_' + it.id] === 'off').forEach((it) => invalidateItemPhoto(it.id));
      close();
      toast(`${s.name} 시작`);
      go('#/');
    };
  });
}

// ---------- 지난 시즌 보기 (최종본) ----------
let pastShowOff = false;
function viewPast(snapId) {
  const snap = loadSnaps().find((x) => x.id === snapId);
  if (!snap) return go('#/settings');
  setTop({ title: `${snap.seasonName} (지난 시즌)`, back: true });
  setNav('home');
  const live = db;
  db = snapDb(snap); // 화면을 그리는 동안만 최종본 데이터로
  normalizeItemStates(db);
  let h;
  try {
    const items = db.items.filter((it) => pastShowOff || itemStateInfo(db, it).visible);
    const tot = groupStats(db, items);
    const s = db.seasons.find((x) => x.id === snap.seasonId) || {};
    h = `<div class="banner">${esc(snap.seasonName)} 최종본 (${snap.created.slice(0, 10)} 저장) · 사용일은 의류 상세에서 고칠 수 있습니다</div>
      <div class="card"><div class="title">${esc(snap.seasonName)}</div><div class="muted">${s.start || ''} ~ ${s.end || ''}</div>
      <div class="stat3" style="margin-top:10px">
        <div><b>${tot.cur}<span class="muted">/${tot.tg}</span></b><span class="muted">사용 ${pct(tot.pct)}</span></div>
        <div><b>${tot.ach}<span class="muted">/${tot.n}</span></b><span class="muted">목표달성</span></div>
        <div><b>${tot.n}</b><span class="muted">의류</span></div>
      </div></div>`;
    h += `<button class="btn sm${pastShowOff ? ' pri' : ''}" id="pastInactive">비활성 표시</button>`;
    for (const g of [...db.groups].sort((a, b) => a.order - b.order)) {
      const list = items.filter((i) => i.groupId === g.id).sort((a, b) => a.order - b.order);
      if (!list.length) continue;
      const st = groupStats(db, list);
      h += `<div class="section-t">${esc(g.name)} <span class="muted">${tempLabel(g)} · ${st.cur}/${st.tg}회 · 달성 ${st.ach}/${st.n}</span></div><div class="clist">` +
        itemTable(list, { headRight: '사용', right: (it) => `<div class="rtw">${usageCountHtml(it, itemStats(db, it))}</div>` }) + `</div>`;
    }
  } finally { db = live; }
  $app.innerHTML = h;
  document.getElementById('pastInactive').onclick = () => { const restore = keepScroll(); pastShowOff = !pastShowOff; restore(); };
  $app.querySelectorAll('[data-pu]').forEach((e) => e.removeAttribute('data-pu')); // 보기 전용 (고치기는 의류 상세의 사용일 기록에서)
}

// ---------- 의류 상세: 지난 시즌에 입은 날 ----------
function pastSeasonsHtml(it) {
  const ended = db.seasons.filter((s) => s.type === it.type && s.status === 'ended').sort((a, b) => b.start.localeCompare(a.start));
  const rows = ended.map((s) => {
    const list = db.usage.filter((u) => u.itemId === it.id && !u.planned && u.seasonId === s.id).sort((a, b) => a.date.localeCompare(b.date));
    const fin = finalsOf(it.type).find((f) => f.seasonId === s.id);
    const tg = fin?.data.items.find((x) => x.id === it.id)?.tg;
    return `<div class="list-date"><span class="grow"><b>${esc(s.name)}</b> <span class="muted">${list.length}${tg != null ? '/' + tg : ''}회</span>
      <div class="muted">${list.length ? shortDates(list) : '입은 날 없음'}</div></span></div>`;
  });
  return rows.length ? `<div class="card"><div class="title" style="margin-bottom:4px">지난 시즌</div>${rows.join('')}</div>` : '';
}

// ---------- 작년 오늘 / 작년 이날 ----------
// 지금 데이터와 최종본의 실제 기록을 합쳐서 찾음 (목록에서 뺀 옷도 나옴). 그날 없으면 앞뒤 3일
function lastYearWorn(date, type) {
  const [y, m, d] = date.split('-').map(Number);
  let target = `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, m === 2 ? 28 : 31)).padStart(2, '0')}`;
  const items = new Map(), recs = new Map();
  for (const f of finalsOf(type)) {
    f.data.items.forEach((i) => items.set(i.id, i));
    f.data.usage.forEach((u) => { if (!u.planned) recs.set(u.id + u.date, u); });
  }
  db.items.filter((i) => i.type === type).forEach((i) => items.set(i.id, i));
  db.usage.forEach((u) => { if (!u.planned && items.has(u.itemId)) recs.set(u.id + u.date, u); });
  const all = [...recs.values()];
  for (const off of [0, -1, 1, -2, 2, -3, 3]) {
    const day = addDays(target, off);
    const list = all.filter((u) => u.date === day && items.get(u.itemId)?.type === type);
    if (list.length) return { day, off, list: list.map((u) => ({ u, it: items.get(u.itemId) })) };
  }
  return null;
}
function lastYearHtml(date, type, label) {
  const r = lastYearWorn(date, type);
  if (!r) return '';
  const title = r.off === 0 ? `${label} (${r.day} ${weekday(r.day)})` : `${label} · 기록이 없어 가까운 날 ${md(r.day)} (${weekday(r.day)})`;
  return `<div class="section-t">${title}</div><div class="card">` + r.list.map(({ it }) =>
    `<${db.items.includes(it) ? `a href="#/item/${it.id}"` : 'div'} class="list-date" style="color:inherit;text-decoration:none">${chip(it, 'sm')}<span class="grow">${itemTitle(it)}<div class="muted">${specLine(it)}</div></span></${db.items.includes(it) ? 'a' : 'div'}>`).join('') + `</div>`;
}

// ---------- 전체 엑셀에 시즌 최종본 포함 (5년 치 모두, 불러올 때 복원용. 사용일은 사용기록 시트에 이미 있음) ----------
function addFinalsToWorkbook(wb) {
  const finals = ['FW', 'SS'].flatMap((t) => finalsOf(t));
  if (!finals.length) return;
  const restore = [];
  for (const f of finals) {
    const json = JSON.stringify(f);
    for (let i = 0, k = 0; i < json.length; i += 30000, k++) restore.push({ 'ID': f.id, '조각': k, '데이터': json.slice(i, i + 30000) });
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(restore), '최종본(복원용)');
}
function readFinalsFromWorkbook(wb) {
  const ws = wb.Sheets['최종본(복원용)'];
  if (!ws) return [];
  const parts = {};
  for (const r of XLSX.utils.sheet_to_json(ws, { defval: '' })) (parts[r['ID']] ||= []).push(r);
  return Object.values(parts).map((ps) => {
    try { return JSON.parse(ps.sort((a, b) => a['조각'] - b['조각']).map((p) => p['데이터']).join('')); } catch (e) { return null; }
  }).filter(Boolean);
}

// ---------- 이전본: 그날 처음 고치기 직전 상태(FW·SS 전체)를 자동 보관 → 잘못 고친 날 되돌리기 ----------
const PREV_KEY = 'clothes-prev-v1';   // { day: 마지막으로 고친 날, savedAt, data } = 오늘 고치기 전 버전
const UNDO_KEY = 'clothes-undo-v1';   // 되돌리기 직전의 오늘 버전 (다시 오늘 버전으로 돌아갈 때)
const readVer = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const writeVer = (k, v) => { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch (e) { /* 공간 부족 시 이전본만 포기 */ } };
// save() 직전에 호출: 마지막으로 고친 날이 오늘이 아니면, 그때까지의 상태를 이전본으로 남김
function keepPrevVersion(lastJson) {
  const today = todayStr();
  if (!lastJson || db.meta.editDay === today) { db.meta.editDay = today; return; }
  const last = JSON.parse(lastJson);
  writeVer(PREV_KEY, { day: last.meta.editDay || (last.meta.updated || '').slice(0, 10), savedAt: last.meta.updated, data: last });
  db.meta.editDay = today;
}
function versionSectionHtml() {
  const prev = readVer(PREV_KEY), undo = readVer(UNDO_KEY);
  const t = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');
  return `<div class="section-t">되돌리기 (FW·SS 전체)</div><div class="card">
    <div class="list-date"><span class="grow"><b>현재본</b><div class="muted">고칠 때마다 자동 저장 · 최종 ${t(db.meta.updated)}</div></span></div>
    <div class="list-date"><span class="grow"><b>이전본</b><div class="muted">${prev ? `${prev.day || ''} 까지의 상태 · ${t(prev.savedAt)}` : '아직 없음 (다른 날 처음 고칠 때 자동으로 생김)'}</div></span>${prev ? '<button class="btn sm" id="verPrev">이 버전으로 되돌리기</button>' : ''}</div>
    ${undo ? `<div class="list-date"><span class="grow"><b>되돌리기 전 오늘본</b><div class="muted">${t(undo.savedAt)}</div></span><button class="btn sm pri" id="verUndo">오늘본으로 다시</button></div>` : ''}
    <div class="muted" style="margin-top:6px">오늘 잘못 고쳤으면 이전본으로 되돌리세요. 되돌린 뒤에도 '오늘본으로 다시'로 돌아갈 수 있습니다. 시즌 최종본은 바뀌지 않습니다.</div></div>`;
}
function bindVersionSection() {
  document.getElementById('verPrev')?.addEventListener('click', () => {
    const prev = readVer(PREV_KEY);
    if (!confirm(`현재본을 이전본(${prev.day} 까지의 상태)으로 되돌릴까요?\n오늘 고친 버전은 '되돌리기 전 오늘본'으로 남아 다시 돌아갈 수 있습니다.`)) return;
    writeVer(UNDO_KEY, { savedAt: db.meta.updated, data: JSON.parse(JSON.stringify(db)) });
    replaceDb(prev.data);
    toast('이전본으로 되돌렸습니다');
  });
  document.getElementById('verUndo')?.addEventListener('click', () => {
    const undo = readVer(UNDO_KEY);
    if (!confirm('되돌리기 전의 오늘본으로 다시 바꿀까요?')) return;
    writeVer(UNDO_KEY, null);
    replaceDb(undo.data);
    toast('오늘본으로 돌아왔습니다');
  });
}
// 버전 교체: 이전본이 덮이지 않도록 오늘 고친 것으로 표시하고 저장
function replaceDb(data) {
  const view = db.viewType;
  db = JSON.parse(JSON.stringify(data));
  db.viewType = view;
  db.meta.editDay = todayStr();
  normalizeSeasons(db);
  save();
  render();
}

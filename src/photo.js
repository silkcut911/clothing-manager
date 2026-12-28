// 의류 상세: 왼쪽 사용일 1/3, 오른쪽 사진·버튼 2/3.
let photoBusyId = null;
let photoManagerOpen = false;
const photoRevisions = new Map();
const photoRevision = (id) => photoRevisions.get(id) || 0;
const invalidateItemPhoto = (id) => photoRevisions.set(id, photoRevision(id) + 1);

function photoManagerHtml() {
  const items = db.items.filter((it) => it.photo).sort((a, b) => a.type.localeCompare(b.type) ||
    (groupById(a.groupId)?.order || 0) - (groupById(b.groupId)?.order || 0) || a.order - b.order);
  return `<div class="section-t">의류 사진</div><div class="card"><details id="photoManager" ${photoManagerOpen ? 'open' : ''}>
    <summary>의류사진 삭제 (${items.length}벌)</summary>
    <p class="muted">삭제할 의류를 체크한 뒤 ‘선택한 사진 삭제’를 누르세요. FW·SS 전체에서 사진이 있는 의류만 표시합니다. 선택하지 않은 사진과 의류·사용기록은 유지합니다.</p>
    ${items.length ? '<button class="btn danger block" id="deleteSelectedPhotos" disabled>선택한 사진 삭제 (0장)</button>' : ''}
    <div id="photoManagerList">${items.length ? items.map((it) => `<div class="photo-manage-row" data-photo-item="${esc(it.id)}">
      ${itemPhotoInfo(it.photo) ? `<img class="item-photo-image" src="${esc(it.photo)}" width="96" height="138" alt="${esc(it.brand + ' ' + it.color)} 의류 사진" loading="lazy" draggable="false">`
        : '<div class="item-photo-image item-photo-empty">사진 읽기 불가</div>'}
      <div class="grow"><div class="title">${itemTitle(it)}${badges(it)}</div><div class="muted">${esc(it.type)} · ${esc(groupById(it.groupId)?.name || '')}</div>
        <div class="muted">${[it.model, it.kind, it.material].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="photo-manage-actions"><label class="photo-select"><input type="checkbox" data-select-photo="${esc(it.id)}" aria-label="${esc(it.brand + ' ' + it.color)} 사진 삭제 대상으로 선택">선택</label>
          <button class="btn danger" data-delete-photo="${esc(it.id)}">사진 삭제</button></div></div>
    </div>`).join('') : '<div class="muted" id="noItemPhotos">사진이 있는 의류가 없습니다.</div>'}</div>
  </details></div>`;
}
function bindPhotoManager() {
  const details = document.getElementById('photoManager');
  details.addEventListener('toggle', () => { if (details.isConnected) photoManagerOpen = details.open; });
  const batch = details.querySelector('#deleteSelectedPhotos');
  const selected = () => [...details.querySelectorAll('[data-select-photo]:checked')].map((input) => itemById(input.dataset.selectPhoto)).filter((it) => it?.photo);
  details.querySelectorAll('[data-select-photo]').forEach((input) => input.addEventListener('change', () => {
    const count = selected().length;
    batch.disabled = count === 0;
    batch.textContent = `선택한 사진 삭제 (${count}장)`;
  }));
  if (batch) batch.onclick = () => {
    const items = selected();
    if (!items.length || !confirm(`선택한 의류 ${items.length}벌의 사진만 삭제할까요?\n\n` +
      items.map((it) => `${it.type} · ${it.brand} · ${it.color}${it.model ? ' · ' + it.model : ''}`).join('\n'))) return;
    const restore = keepScroll();
    photoManagerOpen = true;
    if (storeItemPhotos(items.map((it) => ({ it, photo: null })))) { restore(); toast(`선택한 사진 ${items.length}장을 삭제했습니다`); }
  };
  details.querySelectorAll('[data-delete-photo]').forEach((button) => (button.onclick = () => {
    const it = itemById(button.dataset.deletePhoto);
    if (!it?.photo || !confirm(`${it.brand} ${it.color}의 사진을 삭제할까요?`)) return;
    const restore = keepScroll();
    photoManagerOpen = true;
    if (storeItemPhoto(it, null)) { restore(); toast('사진을 삭제했습니다'); }
  }));
}
function itemMediaHtml(it, usage) {
  const photo = itemPhotoInfo(it.photo), hasPhoto = !!photo, busy = photoBusyId === it.id;
  let year = '';
  const dates = usage.map((u) => {
    const nextYear = u.date.slice(0, 4);
    const heading = nextYear !== year && (nextYear !== todayStr().slice(0, 4) || year)
      ? `<div class="item-use-year">${nextYear}</div>` : '';
    year = nextYear;
    return heading + `<button class="item-use-date${u.planned ? ' is-planned' : ''}" data-usage-menu="${esc(u.id)}"
      aria-label="${esc(u.date)} (${weekday(u.date)}) ${u.planned ? '착용예정' : '실제 착용'}${u.memo ? ' · 메모 있음' : ''} 메뉴">
      <span>${md(u.date)} (${weekday(u.date)})${u.planned && u.date <= todayStr() ? '!' : ''}${u.memo ? ' ·' : ''}</span><span aria-hidden="true">⋯</span></button>`;
  }).join('');
  if (!hasPhoto) {
    return `<div class="card item-media no-photo" id="itemMedia" aria-busy="${busy}">
      <section class="item-usage" aria-labelledby="itemUsageTitle">
        <div class="item-usage-head">
          <div class="item-media-heading title grow" id="itemUsageTitle">사용일</div>
          <span class="item-photo-status muted" role="status">${busy ? '사진 처리 중…' : ''}</span>
          <button class="btn sm" id="photoChoose" ${busy ? 'disabled' : ''}>사진 등록</button>
        </div>
        <div class="item-usage-list" tabindex="0" aria-label="사용일 목록">${dates || '<div class="muted">기록 없음</div>'}</div>
        <button class="btn sm item-usage-add" id="addBtn" aria-label="사용일 추가">+ 추가</button>
      </section>
    </div>`;
  }
  return `<div class="card item-media" id="itemMedia">
    <section class="item-usage" aria-labelledby="itemUsageTitle">
      <div class="item-media-heading title" id="itemUsageTitle">사용일</div>
      <div class="item-usage-list" tabindex="0" aria-label="사용일 목록">${dates || '<div class="muted">기록 없음</div>'}</div>
      <button class="btn sm item-usage-add" id="addBtn" aria-label="사용일 추가">+ 추가</button>
    </section>
    <section class="item-photo" aria-label="의류 사진" aria-busy="${busy}">
      <div class="item-photo-controls">
        <button class="btn sm" id="photoChoose" ${busy ? 'disabled' : ''}>변경</button>
        <button class="btn sm danger" id="photoDelete" ${busy ? 'disabled' : ''}>삭제</button>
        ${!busy ? `<span class="item-photo-size muted" aria-label="사진 용량">${(photo.bytes / 1024).toFixed(2)}k</span>` : ''}
        <span class="item-photo-status muted" role="status">${busy ? '사진 처리 중…' : ''}</span>
      </div>
      <img class="item-photo-image" src="${esc(it.photo)}" width="96" height="138" alt="${esc(it.brand + ' ' + it.color)} 의류 사진" draggable="false">
    </section>
  </div>`;
}

function bindItemMedia(it) {
  document.getElementById('addBtn').onclick = () => askUsage(it.id);
  $app.querySelectorAll('[data-usage-menu]').forEach((b) => (b.onclick = () => itemUsageMenu(b.dataset.usageMenu)));
  document.getElementById('photoChoose').onclick = () => chooseItemPhoto(it);
  document.getElementById('photoDelete')?.addEventListener('click', () => {
    if (photoBusyId || !confirm('이 의류의 사진을 삭제할까요?')) return;
    if (storeItemPhoto(it, null)) { render(); toast('사진을 삭제했습니다'); }
  });
}

// 좁은 사용일 목록에서는 날짜를 눌러 기존 작업을 선택한다.
function itemUsageMenu(uid) {
  const u = db.usage.find((x) => x.id === uid);
  if (!u) return;
  const season = seasonById(u.seasonId)?.name || '시즌 없음';
  modal(`<h2>${u.date} (${weekday(u.date)})</h2><div class="muted">${esc(season)} · ${u.planned ? '착용예정' : '실제 착용'}</div>
    ${u.memo ? `<p class="item-usage-memo">${esc(u.memo)}</p>` : ''}
    <div class="item-usage-actions">
      ${u.planned ? '<button class="btn pri" id="usagePlan">실제로 확정·예정일 변경</button>' : '<button class="btn" id="usageDate">날짜 변경</button>'}
      <button class="btn" id="usageMemo">메모</button><button class="btn danger" id="usageDelete">삭제</button><button class="btn" id="usageClose">닫기</button>
    </div>`, (m, close) => {
    m.querySelector('#usagePlan')?.addEventListener('click', () => { close(); planAction(uid); });
    m.querySelector('#usageDate')?.addEventListener('click', () => { close(); redateUsage(uid); });
    m.querySelector('#usageMemo').onclick = () => {
      const memo = prompt('메모 (행사, 날씨 등)', u.memo || '');
      if (memo === null) return;
      u.memo = memo.trim(); syncFinal(u); save(); close(); render();
    };
    m.querySelector('#usageDelete').onclick = () => {
      if (!confirm(`${u.date} 기록을 삭제할까요?`)) return;
      removeUsage(uid); close(); render();
    };
    m.querySelector('#usageClose').onclick = close;
  });
}

function chooseItemPhoto(it) {
  if (photoBusyId) return;
  modal(`<h2>의류 사진 ${it.photo ? '변경' : '등록'}</h2>
    <div class="item-usage-actions"><button class="btn pri" id="photoTake">사진 촬영</button>
      <button class="btn" id="photoGallery">갤러리에서 선택</button><button class="btn" id="photoCancel">취소</button></div>`, (m, close) => {
    for (const [button, input] of [['photoTake', 'photoCameraIn'], ['photoGallery', 'photoGalleryIn']]) {
      m.querySelector('#' + button).onclick = () => {
        const picker = document.getElementById(input);
        picker.value = ''; // 같은 사진을 다시 골라도 change 이벤트가 발생하도록.
        const database = db;
        picker.onchange = () => {
          const file = picker.files[0];
          picker.value = '';
          if (file && db === database && itemById(it.id) === it) importItemPhoto(it, file);
        };
        close();
        picker.click(); // 사용자 터치와 같은 호출 안에서 실행해야 스마트폰에서 열린다.
      };
    }
    m.querySelector('#photoCancel').onclick = close;
  });
}

// 사진을 누적하지 않고 의류의 필드 하나만 교체한다. 저장 실패 때는 기존 사진을 복원한다.
function storeItemPhoto(it, photo) {
  return storeItemPhotos([{ it, photo }]);
}
function storeItemPhotos(changes) {
  const previous = changes.map(({ it }) => ({ it, photo: it.photo, hadPhoto: Object.hasOwn(it, 'photo') }));
  const meta = { ...db.meta };
  for (const { it, photo } of changes) {
    if (photo == null) delete it.photo;
    else it.photo = photo;
  }
  if (save()) { changes.forEach(({ it }) => invalidateItemPhoto(it.id)); return true; }
  for (const { it, photo, hadPhoto } of previous) {
    if (hadPhoto) it.photo = photo;
    else delete it.photo;
  }
  Object.assign(db.meta, meta);
  alert('저장 공간이 부족해 사진을 저장하지 못했습니다. 기존 사진은 유지됩니다. 엑셀로 백업한 뒤 다시 시도하세요.');
  return false;
}

async function importItemPhoto(it, file) {
  if (photoBusyId) return;
  const database = db, route = '#/item/' + it.id;
  const revision = photoRevision(it.id);
  const stillHere = () => db === database && itemById(it.id) === it && location.hash === route;
  if (!stillHere()) return;
  photoBusyId = it.id;
  const restore = keepScroll();
  restore();
  try {
    const photo = await shrinkItemPhoto(file);
    // 처리 중 다른 옷·백업 데이터로 이동한 경우 뒤늦게 저장하지 않는다.
    if (stillHere() && photoRevision(it.id) === revision && storeItemPhoto(it, photo)) toast('사진을 저장했습니다');
  } catch (e) {
    if (stillHere()) alert(e.message);
  } finally {
    photoBusyId = null;
    if (stillHere()) restore();
  }
}

async function shrinkItemPhoto(file) {
  if (!file.size || (file.type && !file.type.startsWith('image/'))) throw new Error('사진 파일을 선택하세요.');
  const url = URL.createObjectURL(file), image = new Image();
  const canvas = document.createElement('canvas');
  image.decoding = 'async';
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('사진을 읽지 못했습니다. JPG 또는 PNG 사진을 선택하거나 다시 촬영하세요.'));
      image.src = url;
    });
    // 스마트폰 Chrome의 이미지 디코더가 EXIF 회전·좌우 반전을 반영한다.
    // 수동으로 다시 회전하지 않는다. 큰 원본 크기의 canvas·Base64도 만들지 않는다.
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) throw new Error('사진 크기를 읽지 못했습니다. 다른 사진을 선택하세요.');
    const ratio = ITEM_PHOTO.width / ITEM_PHOTO.height;
    const sw = Math.min(width, height * ratio), sh = sw / ratio;
    canvas.width = ITEM_PHOTO.width; canvas.height = ITEM_PHOTO.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    // 방향 보정된 원본 중앙을 저장 비율로 자른 뒤 작은 출력 크기로 그린다.
    ctx.drawImage(image, (width - sw) / 2, (height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', ITEM_PHOTO.quality));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('JPG 변환에 실패했습니다. 다른 사진을 선택하세요.');
    if (blob.size > ITEM_PHOTO.maxBytes) throw new Error('축소한 사진이 2KB를 넘습니다. 배경이 단순한 사진을 선택하거나 다시 촬영하세요. 기존 사진은 유지됩니다.');
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('사진 저장 준비에 실패했습니다. 다시 시도하세요.'));
      reader.readAsDataURL(blob);
    });
    if (!itemPhotoInfo(data)) throw new Error('사진 변환 결과를 확인하지 못했습니다. 다시 시도하세요.');
    return data;
  } finally {
    image.onload = image.onerror = null;
    image.src = '';
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

// 스마트폰 사진 선택·EXIF 8방향·중앙 자르기·용량 제한·저장/복원·사용일 메뉴.
// node build.js 후 node tools/photo-test.js (smoke-test와 같은 Chrome/puppeteer-core).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const URL = 'file:///' + path.resolve(__dirname, '../dist/clothes.html').replace(/\\/g, '/');
const check = (name, value) => { assert.ok(value, name); console.log('PASS  ' + name); };
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage(), errors = [], alerts = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const acceptDialog = (d) => { alerts.push(d.message()); d.accept(d.type() === 'prompt' ? '사진 테스트 메모' : undefined); };
    page.on('dialog', acceptDialog);
    await page.setViewport({ width: 384, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await page.goto(URL + '#/item/C001');
    const click = (selector) => page.$eval(selector, (el) => el.click());
    const fixture = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const ctx = c.getContext('2d'), colors = ['#e12323', '#23be37', '#1e41d7', '#e6c823'];
      colors.forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect(i % 2 * 320, Math.floor(i / 2) * 240, 320, 240); });
      const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
      const original = new Uint8Array(await jpeg.arrayBuffer());
      window.photoFixtures = {};
      for (let orientation = 1; orientation <= 8; orientation++) {
        const exif = new Uint8Array([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0]);
        photoFixtures[orientation] = new File([original.slice(0, 2), exif, original.slice(2)], 'camera-' + orientation + '.jpg', { type: 'image/jpeg' });
      }
      const oriented = await photoFixtures[6].arrayBuffer();
      return Array.from(new Uint8Array(oriented));
    });
    const fixturePath = path.resolve(__dirname, '../dist/photo-camera-exif6.jpg');
    fs.writeFileSync(fixturePath, Buffer.from(fixture));
    check('사진 없는 기존 데이터: 통합 카드·사진 등록 버튼·제목/빈박스 제거·촬영/갤러리 분리', await page.evaluate(() =>
      !Object.hasOwn(itemById('C001'), 'photo') && document.querySelector('#photoChoose').textContent === '사진 등록' &&
      !document.querySelector('#photoDelete') && !document.querySelector('.item-photo-size') && !document.querySelector('.item-photo-empty') &&
      !document.querySelector('#itemPhotoTitle') && document.querySelector('#itemMedia').classList.contains('no-photo') &&
      document.querySelector('#photoCameraIn').getAttribute('capture') === 'environment' &&
      !document.querySelector('#photoGalleryIn').hasAttribute('capture')));
    check('의류 상세 상단 카드: 아이콘 54×72 유지·높이 축소·시즌별 상태 맨 아래', await page.evaluate(() => {
      const hero = document.querySelector('.item-hero'), icon = hero.querySelector('.chip.lg').getBoundingClientRect();
      const cards = [...document.querySelectorAll('#app > .card')];
      const lastCard = cards[cards.length - 1];
      return Math.round(icon.width) === 54 && Math.round(icon.height) === 72 && hero.offsetHeight < 120 &&
        lastCard.textContent.includes('시즌별 상태');
    }));
    await page.screenshot({ path: path.resolve(__dirname, '../dist/item-detail-nophoto-384.png'), fullPage: true });

    const orientationChecks = await page.evaluate(async () => {
      const expected = [[0,1,2,3], [1,0,3,2], [3,2,1,0], [2,3,0,1], [0,2,1,3], [2,0,3,1], [3,1,2,0], [1,3,0,2]];
      const rgb = [[225,35,35], [35,190,55], [30,65,215], [230,200,35]], results = [];
      for (let n = 1; n <= 8; n++) {
        const data = await shrinkItemPhoto(photoFixtures[n]), img = new Image(); img.src = data; await img.decode();
        const c = document.createElement('canvas'); c.width = 80; c.height = 115;
        const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
        const samples = [[20,28], [60,28], [20,86], [60,86]].map(([x,y]) => Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3));
        results.push({ orientation: n, info: itemPhotoInfo(data), upright: samples.every((pixel, i) => pixel.every((v, ch) => Math.abs(v - rgb[expected[n - 1][i]][ch]) < 45)) });
      }
      return results;
    });
    for (const result of orientationChecks) check('EXIF ' + result.orientation + ': 회전·반전 보정, 80×115 JPG·2KB 이하', result.upright && result.info?.bytes <= 2048);

    const crop = await page.evaluate(async () => {
      const results = [];
      for (const [w, h] of [[600,400], [400,800], [6000,4000]]) {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d'); ctx.fillStyle = '#e12323'; ctx.fillRect(0,0,w,h);
        ctx.fillStyle = '#23be37';
        if (w > h) ctx.fillRect(w * .25,0,w * .5,h); else ctx.fillRect(0,h * .12,w,h * .76);
        const file = await new Promise((r) => c.toBlob(r, 'image/jpeg', .95));
        c.width = c.height = 0;
        const data = await shrinkItemPhoto(file), image = new Image(); image.src = data; await image.decode();
        c.width = 80; c.height = 115; ctx.drawImage(image,0,0);
        const green = [[2,2],[77,2],[2,112],[77,112]].every(([x,y]) => { const p=ctx.getImageData(x,y,1,1).data; return p[1] > p[0] + 80 && p[1] > p[2] + 80; });
        results.push({ w, h, green, info: itemPhotoInfo(data) });
      }
      const c = document.createElement('canvas'); c.width = 40; c.height = 40;
      const transparent = await new Promise((r) => c.toBlob(r, 'image/png'));
      const data = await shrinkItemPhoto(transparent), image = new Image(); image.src = data; await image.decode();
      c.getContext('2d').drawImage(image,0,0,40,40);
      return { results, transparentWhite: [...c.getContext('2d').getImageData(20,20,1,1).data].slice(0,3).every((v) => v > 240) };
    });
    crop.results.forEach((r) => check(r.w + '×' + r.h + ': 중앙 영역만 저장·2KB 이하', r.green && r.info?.bytes <= 2048));
    check('투명 PNG·작은 이미지도 흰 배경 JPG로 처리', crop.transparentWhite);

    await click('#photoChoose');
    await click('#photoCancel');
    check('사진 선택 취소는 데이터와 사진 필드를 변경하지 않음', await page.evaluate(() =>
      !document.querySelector('.modal-bg') && !Object.hasOwn(itemById('C001'), 'photo')));
    await click('#photoChoose');
    const [gallery] = await Promise.all([page.waitForFileChooser(), click('#photoGallery')]);
    await gallery.accept([fixturePath]);
    await page.waitForFunction(() => photoBusyId === null && !!document.querySelector('img.item-photo-image'));
    check('스마트폰 갤러리 선택 흐름 → 축소 JPG만 의류 필드·localStorage 저장', await page.evaluate(() => {
      const it = itemById('C001'), stored = JSON.parse(localStorage.getItem(STORE_KEY)).items.find((x) => x.id === it.id);
      return itemPhotoInfo(it.photo)?.bytes <= 2048 && it.photo === stored.photo && document.querySelector('#photoGalleryIn').value === '';
    }));
    await click('#photoChoose');
    const [camera] = await Promise.all([page.waitForFileChooser(), click('#photoTake')]);
    await camera.accept([fixturePath]);
    await page.waitForFunction(() => photoBusyId === null);
    check('촬영 경로와 같은 사진 재선택도 정상 처리', await page.evaluate(() => !!itemPhotoInfo(itemById('C001').photo)));
    await page.reload();
    await page.waitForSelector('img.item-photo-image');
    check('사진 버튼 아래 용량: JPG 실제 바이트 기준·소수 두 자리·소문자 k·재실행 유지', await page.evaluate(() => {
      const size = document.querySelector('.item-photo-size'), button = document.querySelector('#photoDelete');
      const bytes = atob(itemById('C001').photo.split(',')[1]).length;
      return size.textContent === (bytes / 1024).toFixed(2) + 'k' && /^\d+\.\d{2}k$/.test(size.textContent) &&
        size.parentElement === button.parentElement && size.getBoundingClientRect().top >= button.getBoundingClientRect().bottom;
    }));
    check('새로고침 후 사진 유지·확대창 없음', await page.evaluate(() => {
      document.querySelector('img.item-photo-image').click();
      return !document.querySelector('.modal-bg') && document.querySelector('img.item-photo-image').naturalWidth === 80;
    }));

    check('엑셀 실제 파일 왕복·예전 엑셀·최종본·사진 삭제 필드 호환', await page.evaluate(() => {
      const photo = itemById('C001').photo, wb = dbToWorkbook(XLSX, db);
      const snap = makeSnap('FW', 'final');
      const before = JSON.stringify(snap);
      addSnap(snap); addFinalsToWorkbook(wb);
      const restored = workbookToDb(XLSX, XLSX.read(XLSX.write(wb, { type:'array', bookType:'xlsx' }), { type:'array' }));
      const roundtrip = restored.items.find((it) => it.id === 'C001').photo === photo;
      delete wb.Sheets['의류사진']; wb.SheetNames = wb.SheetNames.filter((s) => s !== '의류사진');
      const legacy = workbookToDb(XLSX, wb).items.every((it) => !Object.hasOwn(it, 'photo'));
      const it = itemById('C001'), hadOtherPhoto = db.items.some((x) => x.id !== it.id && x.photo);
      const saved = storeItemPhoto(it, null);
      const deleted = !Object.hasOwn(it, 'photo') && !Object.hasOwn(JSON.parse(localStorage.getItem(STORE_KEY)).items.find((x) => x.id === it.id), 'photo');
      const snapshotsUnchanged = JSON.stringify(snap) === before && snap.data.items.find((x) => x.id === it.id).photo === photo;
      const restoredSnaps = readFinalsFromWorkbook(XLSX.read(XLSX.write(wb, { type:'array', bookType:'xlsx' }), { type:'array' }));
      const snapshotBackup = restoredSnaps.some((f) => f.id === snap.id && f.data.items.find((x) => x.id === it.id).photo === photo) &&
        loadSnaps().find((f) => f.id === snap.id).data.items.find((x) => x.id === it.id).photo === photo;
      storeItemPhoto(it, photo);
      return roundtrip && legacy && saved && deleted && snapshotsUnchanged && snapshotBackup && !hadOtherPhoto;
    }));
    check('손상·초과 용량·잘못된 크기의 백업 사진은 현재본 교체 전에 거부', await page.evaluate(() => {
      const wb = dbToWorkbook(XLSX, db), old = JSON.stringify(db);
      const c = document.createElement('canvas'); c.width = 81; c.height = 115;
      const values = ['data:image/jpeg;base64,broken', 'data:image/jpeg;base64,' + 'A'.repeat(3000), 'https://example.com/photo.jpg', c.toDataURL('image/jpeg', .2)];
      return values.every((photo) => {
        wb.Sheets['의류사진'] = XLSX.utils.json_to_sheet([{ '의류ID':'C001', '사진':photo }]);
        try { workbookToDb(XLSX, wb); return false; } catch (e) { return JSON.stringify(db) === old; }
      });
    }));
    const failures = await page.evaluate(async () => {
      const it = itemById('C001'), old = it.photo, savedJson = lastSavedJson;
      let rejectedType = false, rejectedCorrupt = false, rejectedBig = false;
      try { await shrinkItemPhoto(new File(['bad'], 'text.txt', {type:'text/plain'})); } catch(e) { rejectedType = true; }
      try { await shrinkItemPhoto(new File(['bad'], 'bad.jpg', {type:'image/jpeg'})); } catch(e) { rejectedCorrupt = true; }
      const c = document.createElement('canvas'); c.width = 80; c.height = 115;
      const ctx = c.getContext('2d'), pixels = ctx.createImageData(80,115); let seed = 1;
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
        pixels.data[i] = seed & 255; pixels.data[i + 1] = seed >>> 8 & 255; pixels.data[i + 2] = seed >>> 16 & 255; pixels.data[i + 3] = 255;
      }
      ctx.putImageData(pixels,0,0);
      const noisy = await new Promise((r) => c.toBlob(r,'image/png'));
      await importItemPhoto(it, noisy);
      rejectedBig = it.photo === old && lastSavedJson === savedJson;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, val) { if (key === STORE_KEY) throw new DOMException('full','QuotaExceededError'); return set.call(this,key,val); };
      const failedDelete = !storeItemPhoto(it, null) && it.photo === old && lastSavedJson === savedJson;
      Storage.prototype.setItem = set;
      return { rejectedType, rejectedCorrupt, rejectedBig, failedDelete };
    });
    for (const [name, ok] of Object.entries(failures)) check('실패 처리: ' + name, ok);
    check('2KB 초과·저장공간 부족 안내', alerts.some((s) => s.includes('2KB를 넘습니다')) && alerts.some((s) => s.includes('저장 공간이 부족')));
    check('처리 중 중복 선택 차단·다른 화면 이동 후 저장 방지', await page.evaluate(async () => {
      const it = itemById('C001'), old = it.photo, shrink = shrinkItemPhoto;
      let release, calls = 0;
      shrinkItemPhoto = () => { calls++; return new Promise((resolve) => { release = resolve; }); };
      try {
        const job = importItemPhoto(it, new Blob(['pending']));
        await importItemPhoto(it, new Blob(['duplicate']));
        location.hash = '#/';
        release(old); await job;
        const unchanged = it.photo === old && photoBusyId === null && calls === 1;
        location.hash = '#/item/C001'; render();
        return unchanged;
      } finally { shrinkItemPhoto = shrink; }
    }));

    // 사용일이 많아도 카드가 길어지지 않고 날짜 작업은 그대로 가능하다.
    await page.evaluate(() => {
      db.usage = db.usage.filter((u) => u.itemId !== 'C001');
      for (let n = 0; n < 12; n++) db.usage.push({ id:'PHOTO-USE-'+n, itemId:'C001', date:addDays(todayStr(),-n), seasonId:db.currentSeason.FW, planned:false, memo:n === 1 ? '기존 메모' : '' });
      db.usage.push({ id:'PHOTO-PLAN', itemId:'C001', date:addDays(todayStr(),1), seasonId:db.currentSeason.FW, planned:true, memo:'' });
      save(); render();
    });
    for (const width of [384,360]) {
      await page.setViewport({ width, height:820, deviceScaleFactor:2, isMobile:true, hasTouch:true });
      check(width + 'px: 1:2 비율·96×138 사진·높이 164px·가로 넘침 없음·사용일 스크롤', await page.evaluate(() => {
        const card = document.querySelector('#itemMedia'), left = card.querySelector('.item-usage'), right = card.querySelector('.item-photo'), image = card.querySelector('.item-photo-image'), list = card.querySelector('.item-usage-list');
        const r = image.getBoundingClientRect();
        return Math.abs(right.offsetWidth / left.offsetWidth - 2) < .03 && r.width === 96 && r.height === 138 && card.offsetHeight === 164 &&
          [left,right,card].every((el) => el.scrollWidth <= el.clientWidth) && document.documentElement.scrollWidth <= innerWidth && list.scrollHeight > list.clientHeight;
      }));
      await page.screenshot({ path:path.resolve(__dirname, '../dist/item-photo-' + width + '.png'), fullPage:true });
    }
    await click('[data-usage-menu="PHOTO-USE-1"]'); await click('#usageMemo');
    check('사용일 메모 메뉴·내용 저장 유지', await page.evaluate(() => db.usage.find((u) => u.id === 'PHOTO-USE-1').memo === '사진 테스트 메모'));
    await click('[data-usage-menu="PHOTO-USE-1"]'); await click('#usageDate');
    await page.$eval('#rf', (f) => f.requestSubmit());
    check('사용일 날짜 변경 메뉴 유지', await page.evaluate(() => !document.querySelector('#rf')));
    await click('[data-usage-menu="PHOTO-PLAN"]'); await click('#usagePlan');
    check('예정일 메뉴는 확정창 하나만 표시', await page.evaluate(() => document.querySelectorAll('.modal-bg').length === 1 && !!document.querySelector('#paOk')));
    await click('#paOk');
    check('계획을 실제로 확정하는 기존 동작 유지', await page.evaluate(() => !db.usage.find((u) => u.id === 'PHOTO-PLAN').planned));
    await click('[data-usage-menu="PHOTO-USE-1"]'); await click('#usageDelete');
    check('사용일 삭제 메뉴 유지', await page.evaluate(() => !db.usage.some((u) => u.id === 'PHOTO-USE-1')));
    await click('#addBtn');
    check('사용일 추가 버튼 유지', await page.evaluate(() => !!document.querySelector('#uf')));
    await click('#ucancel');
    await page.emulateMediaFeatures([{ name:'prefers-color-scheme', value:'dark' }]);
    check('어두운 테마도 사진 고정 크기·계획 색상 유지', await page.evaluate(() => document.querySelector('.item-photo-image').getBoundingClientRect().width === 96));
    await page.emulateMediaFeatures([{ name:'prefers-color-scheme', value:'light' }]);
    await click('#photoDelete');
    check('삭제 버튼: photo 필드 제거·통합 카드(사진 등록 버튼)·용량 숨김', await page.evaluate(() => !Object.hasOwn(itemById('C001'),'photo') && !document.querySelector('.item-photo-empty') && document.querySelector('#photoChoose').textContent === '사진 등록' && !document.querySelector('.item-photo-size')));

    const deletion = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 80; c.height = 115;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#263951'; ctx.fillRect(0,0,80,115);
      const photo = c.toDataURL('image/jpeg', .2);
      const fw = db.items.find((it) => it.type === 'FW'), ss = db.items.find((it) => it.type === 'SS');
      fw.stateHistory = []; setItemState(db, ss, false);
      fw.photo = ss.photo = photo; save();
      return { fw:fw.id, ss:ss.id, photo, usage:JSON.stringify(db.usage) };
    });
    await page.goto(URL + '#/settings');
    await page.waitForSelector('#photoManager');
    await click('#photoManager summary');
    check('설정 사진 관리: FW·SS·비활성 포함, 사진 있는 의류만 표시', await page.evaluate(({fw,ss}) => {
      const ids = [...document.querySelectorAll('[data-photo-item]')].map((el) => el.dataset.photoItem);
      return document.querySelector('#photoManager').open && ids.length === 2 && ids.includes(fw) && ids.includes(ss);
    }, deletion));
    check('사진 삭제 대상은 기본 미선택·선택 없으면 삭제 버튼 비활성', await page.evaluate(() =>
      !document.querySelector('[data-select-photo]:checked') && document.querySelector('#deleteSelectedPhotos').disabled));
    await click('[data-select-photo="' + deletion.fw + '"]');
    check('한 의류만 체크하면 선택 건수 1장·다른 의류는 미선택', await page.evaluate((ss) =>
      document.querySelector('#deleteSelectedPhotos').textContent.includes('1장') &&
      !document.querySelector('[data-select-photo="' + ss + '"]').checked, deletion.ss));
    let confirmation = '';
    page.off('dialog',acceptDialog);
    page.once('dialog',(d) => { confirmation = d.message(); d.dismiss(); });
    await click('#deleteSelectedPhotos');
    page.on('dialog',acceptDialog);
    check('선택 사진 삭제 확인 취소 시 모두 유지·대상 이름과 건수 확인', confirmation.includes('1벌') && confirmation.includes('Peuterey') && await page.evaluate(() =>
      document.querySelectorAll('[data-photo-item]').length === 2 && !document.querySelector('#deleteSelectedPhotos').disabled));
    for (const width of [384,360]) {
      await page.setViewport({ width, height:820, deviceScaleFactor:2, isMobile:true, hasTouch:true });
      check(width + 'px 설정 사진 관리: 사진 96×138 고정·버튼·긴 정보 가로 넘침 없음', await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.photo-manage-row')];
        return rows.every((el) => { const r = el.querySelector('img').getBoundingClientRect(); return r.width === 96 && r.height === 138 && el.scrollWidth <= el.clientWidth; }) && document.documentElement.scrollWidth <= innerWidth;
      }));
      await page.evaluate(() => { document.querySelector('.toast')?.remove(); document.querySelector('nav.bottom').style.visibility = 'hidden'; });
      await (await page.$('#photoManager')).screenshot({path:path.resolve(__dirname,'../dist/photo-manager-' + width + '.png')});
      await page.$eval('nav.bottom',(el) => { el.style.visibility = ''; });
    }
    await click('[data-select-photo="' + deletion.ss + '"]');
    await page.evaluate(() => {
      window.photoTestSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,val) { if (key === STORE_KEY) throw new DOMException('full','QuotaExceededError'); return photoTestSetItem.call(this,key,val); };
    });
    await click('#deleteSelectedPhotos');
    check('선택한 여러 사진 삭제 저장 실패 시 모두 복원·선택 유지', await page.evaluate(({fw,ss,photo}) =>
      itemById(fw).photo === photo && itemById(ss).photo === photo && document.querySelectorAll('[data-select-photo]:checked').length === 2, deletion));
    await page.evaluate(() => { Storage.prototype.setItem = photoTestSetItem; delete window.photoTestSetItem; });
    await click('[data-select-photo="' + deletion.ss + '"]');
    await click('#deleteSelectedPhotos');
    check('설정에서 사진만 삭제·해당 행과 건수 즉시 갱신·다른 의류 보존', await page.evaluate(({fw,ss,usage}) =>
      !Object.hasOwn(itemById(fw),'photo') && !!itemById(ss).photo && JSON.stringify(db.usage) === usage &&
      document.querySelectorAll('[data-photo-item]').length === 1 && document.querySelector('#photoManager').open &&
      document.querySelector('#photoManager summary').textContent.includes('1벌'), deletion));
    await click('[data-delete-photo="' + deletion.ss + '"]');
    check('마지막 사진 삭제 후 빈 목록·0벌 표시', await page.evaluate(() =>
      !!document.querySelector('#noItemPhotos') && !document.querySelector('[data-photo-item]') &&
      document.querySelector('#photoManager summary').textContent.includes('0벌')));
    const unselected = await page.evaluate(({fw,ss,photo}) => {
      const third = db.items.find((it) => it.id !== fw && it.id !== ss);
      for (const it of [itemById(fw),itemById(ss),third]) it.photo = photo;
      save(); render(); return third.id;
    },deletion);
    await click('[data-select-photo="' + deletion.fw + '"]');
    await click('[data-select-photo="' + deletion.ss + '"]');
    await click('#deleteSelectedPhotos');
    check('FW·SS 여러 대상을 선택 삭제해도 미선택 사진과 기록은 보존', await page.evaluate(({fw,ss,photo,third,usage}) =>
      !Object.hasOwn(itemById(fw),'photo') && !Object.hasOwn(itemById(ss),'photo') && itemById(third).photo === photo &&
      JSON.stringify(db.usage) === usage && document.querySelectorAll('[data-photo-item]').length === 1 &&
      document.querySelector('#deleteSelectedPhotos').disabled, {...deletion,third:unselected}));
    await click('[data-delete-photo="' + unselected + '"]');
    await page.reload();
    check('설정 사진 삭제 후 새로고침·엑셀에도 삭제 유지', await page.evaluate(() =>
      !db.items.some((it) => it.photo) && XLSX.utils.sheet_to_json(dbToWorkbook(XLSX,db).Sheets['의류사진']).length === 0));

    await page.evaluate(({fw,photo}) => {
      const it = itemById(fw); it.stateHistory = []; it.photo = photo; save();
      addSnap(makeSnap('FW','final'));
    }, deletion);
    await page.goto(URL + '#/item/' + deletion.fw);
    await click('#stateAdd'); await page.select('#stateStatus','inactive');
    check('비활성 선택 시 사진 삭제 안내', await page.$eval('#stateEffect', (el) => el.textContent.includes('사진도 삭제')));
    await page.$eval('#stateForm', (form) => form.requestSubmit());
    check('비활성 저장: 현재 사진 필드 자동 삭제·기록과 최종본 사진 보존', await page.evaluate(({fw,photo,usage}) =>
      !Object.hasOwn(itemById(fw),'photo') && !itemById(fw).active && JSON.stringify(db.usage) === usage &&
      !Object.hasOwn(JSON.parse(localStorage.getItem(STORE_KEY)).items.find((it) => it.id === fw),'photo') &&
      loadSnaps().some((f) => f.data.items.find((it) => it.id === fw)?.photo === photo), deletion));
    await click('#stateAdd'); await page.select('#stateStatus','active');
    await page.$eval('#stateForm',(form) => form.requestSubmit());
    check('재활성 저장 시 삭제한 사진은 자동 복원하지 않음', await page.evaluate((fw) => itemById(fw).active && !Object.hasOwn(itemById(fw),'photo'), deletion.fw));

    await page.evaluate(({fw,photo}) => { storeItemPhoto(itemById(fw),photo); render(); }, deletion);
    await click('#stateAdd'); await page.select('#stateStatus','inactive');
    const previousFinals = await page.evaluate(() => JSON.stringify(loadSnaps()));
    await page.evaluate(() => {
      window.photoTestSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,val) { if (key === STORE_KEY) throw new DOMException('full','QuotaExceededError'); return photoTestSetItem.call(this,key,val); };
    });
    await page.$eval('#stateForm',(form) => form.requestSubmit());
    check('비활성 저장 실패 시 상태·사진·최종본 상태 복원', await page.evaluate(({fw,photo,finals}) =>
      itemById(fw).active && itemById(fw).photo === photo && JSON.stringify(loadSnaps()) === finals && !!document.querySelector('#stateForm'), {...deletion,finals:previousFinals}));
    await page.evaluate(() => { Storage.prototype.setItem = photoTestSetItem; delete window.photoTestSetItem; });
    await click('#stateCancel');
    check('처리 중 비활성 저장 후 사진 변환이 완료돼도 사진이 되살아나지 않음', await page.evaluate(async (fw) => {
      const it = itemById(fw), photo = it.photo, shrink = shrinkItemPhoto; let release;
      shrinkItemPhoto = () => new Promise((r) => { release = r; });
      try {
        const job = importItemPhoto(it,new Blob(['pending']));
        const year = itemStateYear(db,it);
        const ok = saveItemStateHistory(it,[{season:year,status:'inactive'}],year,true);
        release(photo); await job;
        return ok && !Object.hasOwn(it,'photo') && photoBusyId === null;
      } finally { shrinkItemPhoto = shrink; }
    }, deletion.fw));

    const starting = await page.evaluate(({fw,photo}) => {
      db.seasons.filter((s) => s.type === 'FW').forEach((s) => { s.status = 'ended'; }); db.currentSeason.FW = null;
      const other = db.items.find((it) => it.type === 'FW' && it.id !== fw);
      for (const it of [itemById(fw),other]) { it.stateHistory = []; it.photo = photo; }
      db.seasons.push({id:'PHOTO-START',type:'FW',name:'사진 테스트 시즌',start:'2027-09-01',end:'2028-04-30',status:'ready'});
      save(); return { other:other.id };
    }, deletion);
    await page.goto(URL + '#/settings');
    await page.evaluate(() => startSeason('PHOTO-START'));
    await page.select('[name="act_' + deletion.fw + '"]','off');
    await page.select('[name="act_' + starting.other + '"]','keep');
    await page.$eval('#f',(form) => form.requestSubmit());
    check('시즌 시작에서 비활성 선택은 사진 삭제·유지 선택은 사진 보존', await page.evaluate(({fw,other,photo}) =>
      db.currentSeason.FW === 'PHOTO-START' && !Object.hasOwn(itemById(fw),'photo') && itemById(other).photo === photo,
      {...deletion,...starting}));
    const seasonBeforeFailure = await page.evaluate(({fw,photo}) => {
      db.seasons.filter((s) => s.type === 'FW').forEach((s) => { s.status = 'ended'; }); db.currentSeason.FW = null;
      const it = itemById(fw); it.photo = photo; it.stateHistory = [];
      db.seasons.push({id:'PHOTO-FAIL-START',type:'FW',name:'저장 실패 테스트',start:'2028-09-01',end:'2029-04-30',status:'ready'});
      save(); return JSON.stringify(db);
    }, deletion);
    await page.goto(URL + '#/settings');
    await page.evaluate(() => startSeason('PHOTO-FAIL-START'));
    await page.select('[name="act_' + deletion.fw + '"]','off');
    await page.evaluate(() => {
      window.photoTestSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key,val) { if (key === STORE_KEY) throw new DOMException('full','QuotaExceededError'); return photoTestSetItem.call(this,key,val); };
    });
    await page.$eval('#f',(form) => form.requestSubmit());
    check('시즌 시작 저장 실패 시 시즌·목표·상태·사진 모두 원래대로 복원', await page.evaluate((before) => JSON.stringify(db) === before,seasonBeforeFailure));
    await page.evaluate(() => { Storage.prototype.setItem = photoTestSetItem; delete window.photoTestSetItem; });
    check('전체 사진·사용일 흐름에서 JS 오류 없음', errors.length === 0);
    console.log('OK');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });

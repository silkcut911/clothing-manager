// 회귀 테스트: dist/clothes.html 을 headless Chrome(폰 폭 384px)으로 열어 주요 기능을 확인한다.
// 준비: 아무 폴더에서 `npm i puppeteer-core` 후 NODE_PATH 로 그 node_modules 를 지정하거나, 이 폴더에 설치.
//       Chrome 경로가 다르면 CHROME_PATH 환경변수로 지정.
// 실행: node build.js && node tools/smoke-test.js   → 마지막 줄이 "OK" 이면 통과
const path = require('path');
const fs = require('fs');
const os = require('os');
const puppeteer = require('puppeteer-core');

const URL = 'file:///' + path.resolve(__dirname, '../dist/clothes.html').replace(/\\/g, '/');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); if (!ok) fails.push(name); };

(async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clothes-test-'));
  // GitHub Actions(리눅스)에서는 Chrome 샌드박스가 막혀 있어 끔
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir, args: process.env.CI ? ['--no-sandbox'] : [] });
  const page = await browser.newPage();
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.evaluateOnNewDocument(() => { // 다운로드는 실제로 받지 않음
    const o = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) return; return o.call(this); };
  });
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  await page.goto(URL); await wait(300);

  // 1. 모든 화면 열기
  for (const h of ['#/', '#/group/G1', '#/group/G4', '#/item/C032', '#/day', '#/cal', '#/settings']) { await page.goto(URL + h); await wait(200); }
  await page.evaluate(() => { db.homeMode = 'table'; save(); render(); }); await wait(200);
  check('모든 화면 오류 없음', errors.length === 0, errors.join(' | '));

  // 2. 폰 폭: 그룹 표가 화면 안에 들어가는지
  const fits = [];
  for (const g of ['G1', 'G2', 'G3', 'G4', 'G5', 'G6']) {
    await page.goto(URL + '#/group/' + g); await wait(200);
    fits.push(await page.evaluate(() => { const t = document.querySelector('table.ctbl'); return t.getBoundingClientRect().width <= t.parentElement.clientWidth + 1; }));
  }
  check('384px에서 그룹 표가 화면 폭 안', fits.every(Boolean), JSON.stringify(fits));

  // 그룹 정렬 버튼 통합 + 화면 아래 카드의 연속 순서 이동 회귀
  const groupOriginal = await page.evaluate(() => JSON.stringify(db));
  const reorderGroup = await page.evaluate(() => db.groups.filter((g) => g.type === 'FW')
    .sort((a, b) => groupItems(b.id).length - groupItems(a.id).length)[0].id);
  await page.goto(URL + '#/group/' + reorderGroup); await wait(100);
  for (const [value, label] of [['less', '목표 미달순'], ['last', '오래 안 입은 순'], ['order', '기본순']]) {
    await click('[data-sort]');
    await click('[data-sort-choice="' + value + '"]');
    check('그룹 정렬 선택: ' + label, await page.evaluate(({ value, label }) => {
      const ids = [...document.querySelectorAll('[data-i]')].map((el) => el.dataset.i);
      const stats = ids.map((id) => { const it = itemById(id), s = itemStats(db, it); return value === 'less' ? s.cur - it.tg : s.last || ''; });
      const sorted = value === 'order' ? ids.join() === groupItems(location.hash.split('/')[2]).filter((it) => groupFilter.showOff || itemStateInfo(db, it).visible).map((it) => it.id).join()
        : stats.every((v, i) => !i || stats[i - 1] <= v);
      return sorted && document.querySelectorAll('[data-sort]').length === 1 &&
        document.querySelector('[data-sort]').textContent === label + ' ▾' && !document.querySelector('.modal-bg');
    }, { value, label }));
  }
  for (const width of [384, 360]) {
    await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
    await page.evaluate(() => { groupFilter.sort = 'last'; render(); });
    check(width + 'px 그룹 버튼 가로 넘침 없음', await page.evaluate(() => {
      const tabs = document.querySelector('.group-tabs');
      return tabs.scrollWidth <= tabs.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }));
    await page.screenshot({ path: path.resolve(__dirname, '../dist/group-sort-' + width + '.png'), fullPage: true });
    await click('[data-edit]');
    const movedId = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-order-item]')];
      const card = cards[cards.length - 2]; card.scrollIntoView({ block: 'center' }); return card.dataset.orderItem;
    });
    let tracked = true;
    // 맨 위까지 올린 뒤 맨 아래까지 내려 경계 버튼·저장·카드 노출을 함께 확인한다.
    for (const direction of [-1, 1]) {
      for (let n = 0; n < 100; n++) {
        const result = await page.evaluate(({ id, direction }) => {
          const selector = '[data-order-item="' + id + '"]';
          const card = document.querySelector(selector);
          const button = card.querySelector('[data-d="' + direction + '"]');
          if (button.disabled) return { done: true, ok: true };
          const before = groupItems(itemById(id).groupId).findIndex((it) => it.id === id);
          button.click();
          const after = groupItems(itemById(id).groupId).findIndex((it) => it.id === id);
          const rect = document.querySelector(selector).getBoundingClientRect();
          const saved = JSON.parse(localStorage.getItem(STORE_KEY)).items.find((it) => it.id === id);
          return { done: false, ok: after === before + direction && saved.order === itemById(id).order &&
            rect.top >= document.querySelector('header.top').getBoundingClientRect().bottom &&
            rect.bottom <= document.querySelector('nav.bottom').getBoundingClientRect().top };
        }, { id: movedId, direction });
        tracked = tracked && result.ok;
        if (result.done) break;
        if (n === 99) tracked = false;
      }
    }
    check(width + 'px 연속 위·아래 이동: 순서 저장·카드 화면 유지·처음/끝 경계', tracked);
    await page.screenshot({ path: path.resolve(__dirname, '../dist/group-reorder-' + width + '.png') });
    await click('[data-edit]');
  }
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  await page.evaluate((original) => { db = JSON.parse(original); groupFilter.sort = 'order'; save(); render(); }, groupOriginal);

  // 2-1. SS 추가 데이터: SS 2026 종료(최종본) + SS 2027 준비중, 12벌
  const ss = await page.evaluate(() => {
    const items = db.items.filter((i) => i.type === 'SS');
    const real = db.usage.filter((u) => u.seasonId === 'SS2026' && !u.planned).length;
    const fin = finalsOf('SS')[0];
    return { n: items.length, tg27: items.reduce((a, i) => a + i.tg, 0), real, s26: seasonById('SS2026')?.status, s27: seasonById('SS2027')?.status,
      finTg: fin && fin.data.items.reduce((a, i) => a + i.tg, 0), groups: db.groups.filter((g) => g.type === 'SS').length };
  });
  check('SS 2026·2027 추가', JSON.stringify(ss) === JSON.stringify({ n: 12, tg27: 36, real: 37, s26: 'ended', s27: 'ready', finTg: 35, groups: 3 }), JSON.stringify(ss));

  // 3. 표기 규칙
  const terms = await page.evaluate(() => [normalizeTerm('hood', 'hidden hood'), normalizeTerm('brand', 'Emporio Armani'), normalizeTerm('pocket', '2 Flap + 2 Zip'), normalizeTerm('pad', 'cross quilt'), normalizeYr(2023)]);
  check('표기 규칙', JSON.stringify(terms) === JSON.stringify(['Hdn Hood', 'Emporio A.', '2F+2Z', 'Cross Qlt', 23]), JSON.stringify(terms));

  // 4. 예정일: 날짜가 지나도 자동 전환 안 됨 → 눌러서 확정
  await page.evaluate(() => { db.usage.push({ id: 'U9901', date: addDays(todayStr(), -2), itemId: 'C032', seasonId: db.currentSeason.FW, planned: true, memo: '' }); save(); });
  await page.reload(); await wait(300);
  check('지난 예정일은 그대로 예정', await page.evaluate(() => db.usage.find((u) => u.id === 'U9901').planned === true));
  await page.evaluate(() => planAction('U9901')); await wait(150);
  await click('#paOk'); await wait(200);
  check('예정일 → 실제로 확정', await page.evaluate(() => db.usage.find((u) => u.id === 'U9901').planned === false));

  // 5. 엑셀로 저장 = 최신본 (파일 이름, 이전 최신본 이름 기억), 백업본 칸 없음
  await page.goto(URL + '#/settings'); await wait(200);
  check('설정에 백업본 칸 없음', await page.evaluate(() => !document.getElementById('snapAdd')));
  await click('#exp'); await wait(200);
  await click('#exp'); await wait(200);
  const exp = await page.evaluate(() => db.meta.lastExportName || '');
  check('엑셀로 저장 → 의류관리_최신본_날짜_시각', /^의류관리_최신본_\d{8}_\d{4}\.xlsx$/.test(exp), exp);

  // 6. 시즌: 만들기 → 시작 시도(진행중 있어 종료 화면) → 종료 → 시작
  await page.goto(URL + '#/settings'); await wait(200);
  await click('#sAdd'); await wait(100); await click('#f button.pri'); await wait(200);
  await click('[data-sstart]'); await wait(300);
  check('진행중 시즌이 있으면 종료 검토 화면으로', await page.evaluate(() => location.hash.startsWith('#/end/')));
  while (await page.evaluate(() => { const e = document.querySelector('.list-date[data-pu]'); if (e) e.click(); return !!e; })) { await wait(150); await click('#paOk'); await wait(250); }
  await click('#endOk'); await wait(50); await click('#endBtn'); await wait(400);
  const ended = await page.evaluate(() => ({ cur: db.currentSeason.FW, finals: finalsOf('FW').length }));
  check('시즌 종료 → 최종본', ended.cur === null && ended.finals === 1, JSON.stringify(ended));
  // 지난 시즌 기록도 고칠 수 있고, 고치면 최종본에도 반영
  const past = await page.evaluate(() => {
    const sid = finalsOf('FW')[0].seasonId;
    const recs = db.usage.filter((u) => !u.planned && u.seasonId === sid);
    const [a, b] = recs;
    a.memo = 'past-edit'; syncFinal(a);
    removeUsage(b.id);
    const f = finalsOf('FW')[0];
    return { memo: f.data.usage.find((u) => u.id === a.id)?.memo, removed: !f.data.usage.some((u) => u.id === b.id) && !db.usage.some((u) => u.id === b.id) };
  });
  check('지난 시즌 기록 수정·삭제 → 최종본에도 반영', past.memo === 'past-edit' && past.removed, JSON.stringify(past));
  // 시즌은 옷의 구분 + 날짜로 (FW 8월~다음 해 6월, SS 3월~11월). 기간 밖은 막고, 시즌이 없으면 시즌 없이 기록 → 시즌을 만들면 들어감
  const win = await page.evaluate(() => {
    const fw = db.items.find((i) => i.type === 'FW' && i.active), ss = db.items.find((i) => i.type === 'SS');
    const julBlocked = addUsage(fw.id, '2026-07-15', { silent: true }) === null;
    const decBlocked = addUsage(ss.id, '2025-12-10', { silent: true }) === null;
    const toEnded = addUsage(fw.id, '2027-05-02', { silent: true, planned: false }); // 종료된 FW 2026-27 기간 → 그 최종본에도
    const inFinal = finalsOf('FW')[0].data.usage.some((u) => u.id === toEnded.id);
    const noSeason = addUsage(fw.id, '2025-10-10', { silent: true, planned: false }); // FW 2025-26 시즌 없음
    const orphan = noSeason.seasonId === '';
    db.seasons.push({ id: 'FW2025', type: 'FW', name: 'FW 2025-26', start: '2025-09-01', end: '2026-04-30', status: 'ready' });
    relinkSeasons(db);
    const linked = db.usage.find((u) => u.id === noSeason.id).seasonId === 'FW2025';
    db.seasons = db.seasons.filter((s) => s.id !== 'FW2025');
    db.usage = db.usage.filter((u) => u.id !== noSeason.id); relinkSeasons(db); save();
    return { julBlocked, decBlocked, toEnded: toEnded.seasonId === finalsOf('FW')[0].seasonId, inFinal, orphan, linked };
  });
  check('시즌은 날짜로: 기간 밖 막기, 지난 시즌 추가, 시즌 없으면 나중에 연결', win.julBlocked && win.decBlocked && win.toEnded && win.inFinal && win.orphan && win.linked, JSON.stringify(win));
  await page.goto(URL + '#/settings'); await wait(200);
  const before = await page.evaluate(() => JSON.stringify(db.items.filter((i) => i.type === 'FW').map((i) => [i.id, i.active])));
  await click('[data-sstart]'); await wait(200);
  await click('#f button.pri'); await wait(300);
  const started = await page.evaluate((b) => {
    const sy = Number(seasonById(db.currentSeason.FW).start.slice(2, 4));
    const fw = db.items.filter((i) => i.type === 'FW');
    return { cur: !!db.currentSeason.FW, sameActive: JSON.stringify(fw.map((i) => [i.id, i.active])) === b, exActive: fw.some((i) => i.nx === 'Ex' && i.active), oldNew: fw.filter((i) => i.nx === 'New' && i.yr < sy - 1).length };
  }, before);
  check('새 시즌 시작 (활성/비활성 그대로·Ex도 활성, New는 산 해와 다음 해까지)', started.cur && started.sameActive && started.exActive && started.oldNew === 0, JSON.stringify(started));
  const fid = await page.evaluate(() => finalsOf('FW')[0].id);
  await page.goto(URL + '#/past/' + fid); await wait(300);
  check('지난 시즌 보기 (엑셀 버튼 없음)', await page.evaluate(() => document.querySelectorAll('table.ctbl tr.r1').length > 0 && !document.querySelector('[data-pu]') && !document.getElementById('pxBtn')));

  // 7. 5년 보관: 5년 넘은 기록·종료 시즌·최종본 정리
  const pr = await page.evaluate(() => {
    const it = db.items[0];
    db.usage.push({ id: 'U9990', date: addDays(todayStr(), -365 * 5 - 10), itemId: it.id, seasonId: 'OLD', planned: false, memo: '' });
    db.usage.push({ id: 'U9991', date: addDays(todayStr(), -365 * 4), itemId: it.id, seasonId: 'OLD2', planned: false, memo: '' });
    db.seasons.push({ id: 'OLD', type: 'FW', name: 'FW 2020-21', start: '2020-09-01', end: '2021-04-30', status: 'ended' });
    addSnap({ id: 'SOLD', type: 'FW', kind: 'final', seasonId: 'OLD', seasonName: 'FW 2020-21', seasonStart: '2020-09-01', created: '2021-05-01', data: { seasons: [], groups: [], items: [], usage: [], colors: [] } });
    pruneOld();
    return { oldGone: !db.usage.some((u) => u.id === 'U9990'), recentKept: db.usage.some((u) => u.id === 'U9991'), seasonGone: !seasonById('OLD'), finalGone: !loadSnaps().some((x) => x.id === 'SOLD') };
  });
  check('5년 지난 기록·시즌·최종본 정리, 4년 전 기록은 유지', Object.values(pr).every(Boolean), JSON.stringify(pr));
  await page.evaluate(() => { db.usage = db.usage.filter((u) => u.id !== 'U9991'); save(); });

  // 8. 이전본 되돌리기 (어제 고친 데이터 → 오늘 잘못 고침 → 되돌리기 → 오늘본으로 다시)
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('clothes-db-v1')); d.meta.editDay = '2000-01-01'; d.items[0].memo = 'yesterday'; localStorage.setItem('clothes-db-v1', JSON.stringify(d)); localStorage.removeItem('clothes-undo-v1'); });
  await page.reload(); await wait(300);
  await page.evaluate(() => { db.items[0].memo = 'wrong'; save(); });
  await page.goto(URL + '#/settings'); await wait(200);
  await click('#verPrev'); await wait(300);
  const back = await page.evaluate(() => db.items[0].memo);
  await page.goto(URL + '#/settings'); await wait(200);
  await click('#verUndo'); await wait(300);
  const again = await page.evaluate(() => db.items[0].memo);
  check('이전본 되돌리기 / 오늘본으로 다시', back === 'yesterday' && again === 'wrong', `${back} → ${again}`);

  // 9. 엑셀로 저장 → 불러오기 결과가 같은지
  const rt = await page.evaluate(() => {
    const wb = dbToWorkbook(XLSX, db, '최신본'); addFinalsToWorkbook(wb);
    const wb2 = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
    const nd = workbookToDb(XLSX, wb2);
    const key = (d) => JSON.stringify(d.items.map((i) => [i.id, i.brand, i.color, i.pad, i.tg, i.yr]).sort());
    const info = Object.fromEntries(XLSX.utils.sheet_to_json(wb2.Sheets['정보']).map((r) => [r['항목'], r['값']]));
    return { items: key(nd) === key(db), usage: nd.usage.length === db.usage.length, finals: readFinalsFromWorkbook(wb2).length === finalsOf('FW').length + finalsOf('SS').length, kind: info['파일종류'], noFinalSheets: !wb2.SheetNames.some((n) => n.endsWith(' 최종')) };
  });
  check('엑셀로 저장했다가 불러와도 같음 (+모든 최종본, 파일종류, 펼친 시트 없음)', rt.items && rt.usage && rt.finals && rt.kind === '최신본' && rt.noFinalSheets, JSON.stringify(rt));

  // 10. 모델명: Hood에 있던 값 옮김, 카드(Length 자리)·전체표·엑셀에 보임, 예전 엑셀(모델명 열 없음)도 불러옴
  const md = await page.evaluate(() => {
    const by = (b, m) => db.items.find((i) => i.brand.startsWith(b) && i.model === m);
    const moved = ['Viewforth', 'Powell', 'Pea Coat', 'Packable', 'Waist Tied'].every((m) => db.items.some((i) => i.model === m && !i.hood));
    const kept = db.items.some((i) => i.hood === 'High Neck') && db.items.some((i) => i.hood === 'Suit');
    const vf = by('Barbour', 'Viewforth');
    const wb = dbToWorkbook(XLSX, db, '최신본');
    const rt = workbookToDb(XLSX, XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    // 예전 엑셀 흉내: 모델명 열을 빼고 Hood에 다시 넣음
    const rows = XLSX.utils.sheet_to_json(wb.Sheets['의류목록']).map((r) => { const o = { ...r }; if (o['Model']) o['Hood'] = o['Model']; delete o['Model']; return o; });
    wb.Sheets['의류목록'] = XLSX.utils.json_to_sheet(rows);
    const old = workbookToDb(XLSX, XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))); moveModels(old);
    return { moved, kept, id: vf && vf.id, group: vf && vf.groupId, rt: rt.items.find((i) => i.id === vf.id).model, old: old.items.find((i) => i.id === vf.id).model };
  });
  await page.goto(URL + '#/group/' + md.group); await wait(200);
  const cardHasModel = await page.evaluate(() => document.querySelector('#app').innerText.includes('Viewforth') && ![...document.querySelectorAll('th')].some((t) => t.textContent.trim() === 'Length'));
  await page.goto(URL + '#/'); await page.evaluate(() => { db.homeMode = 'table'; save(); render(); }); await wait(200);
  const tableHasModel = await page.evaluate(() => [...document.querySelectorAll('table.sheet th')].map((t) => t.textContent).join(',').includes('Color,Dates,Model,Hood,Length'));
  check('모델명: Hood에서 옮김(5개), High Neck·Suit는 Hood에 남음', md.moved && md.kept, JSON.stringify(md));
  check('모델명: 카드 Length 자리에 보임, 전체표에 열 있음', cardHasModel && tableHasModel, `${cardHasModel} ${tableHasModel}`);
  const brandTitle = await page.evaluate(() => { const h = document.querySelector('header.top h1'); return h.classList.contains('brand') && h.textContent === 'Silk Wardrobe' && document.title === 'Silk Wardrobe'; });
  const oldColor = await page.evaluate(() => {
    const wb = dbToWorkbook(XLSX, db, '최신본');
    const rows = XLSX.utils.sheet_to_json(wb.Sheets['의류목록']).map((r) => { const o = { ...r, '색상': r['Color'] }; delete o['Color']; return o; });
    wb.Sheets['의류목록'] = XLSX.utils.json_to_sheet(rows);
    const nd = workbookToDb(XLSX, XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    return nd.items.every((i) => i.color === db.items.find((x) => x.id === i.id).color);
  });
  check('앱 이름 Silk Wardrobe(대문자 제목), 예전 엑셀의 색상 열도 읽음', brandTitle && oldColor, `${brandTitle} ${oldColor}`);
  check('모델명: 엑셀 왕복, 예전 엑셀도 옮겨짐', md.rt === 'Viewforth' && md.old === 'Viewforth', JSON.stringify([md.rt, md.old]));

  // 11. 기존 12종과 Vest 3종의 목 모양·선택·저장 확인
  const shp = await page.evaluate(() => {
    const t = (o) => shapeOf({ length: '', kind: '', hood: '', ...o });
    const cases = [t({ hood: 'Hood', length: 'Short-Ln' }) === 'short-hood', t({ hood: 'Fur Hood', length: 'Long-Ln' }) === 'long-hood', t({ hood: 'Hdn Hood' }) === 'medium-plain',
      t({ hood: 'China Cllr' }) === 'medium-plain', t({ hood: 'Shirt Cllr', length: 'Rbd Waist' }) === 'waist-collar', t({ kind: 'Coat' }) === 'long-collar', t({ kind: 'Jacket' }) === 'medium-plain', t({ hood: 'Hood', kind: 'Coat' }) === 'long-hood',
      t({ length: 'Vest', hood: 'Hood' }) === 'vest-hood', t({ length: 'Vest', hood: 'Shirt Cllr' }) === 'vest-collar', t({ length: 'Vest', kind: 'Jacket' }) === 'vest-plain'];
    const css = [...document.styleSheets].flatMap((s) => [...s.cssRules].map((r) => r.selectorText || ''));
    const all = db.items.every((i) => css.includes('.shp-' + shapeOf(i))) && ['hood', 'collar', 'plain'].every((neck) => css.includes('.shp-vest-' + neck));
    return { cases, all };
  });
  const db0id = await page.evaluate(() => db.items.find((i) => i.hood === 'Hood').id);
  const vestOriginal = await page.evaluate(id => JSON.stringify(itemById(id)), db0id);
  await page.evaluate(id => editItem(id), db0id);
  await page.select('#f select[name="length"]', 'Vest');
  await page.evaluate(() => document.querySelector('#f').requestSubmit());
  await page.goto(URL + '#/item/' + db0id); await wait(100);
  check('Length에서 Vest 선택 → 후드 조끼 아이콘', await page.evaluate(id => itemById(id).length === 'Vest' && !!document.querySelector('.shp-vest-hood'), db0id));
  await page.reload(); await wait(100);
  check('Vest 저장·새로고침·엑셀 왕복 유지·기존 목 설정 공유', await page.evaluate(id => {
    const it = itemById(id), copy = workbookToDb(XLSX, dbToWorkbook(XLSX, db)).items.find(it => it.id === id);
    const before = db.neck.hood;
    db.neck.hood = 'collar'; const collar = shapeOf(it) === 'vest-collar';
    db.neck.hood = 'plain'; const plain = shapeOf(it) === 'vest-plain';
    if (before == null) delete db.neck.hood; else db.neck.hood = before;
    return it.length === 'Vest' && copy.length === 'Vest' && collar && plain && shapeOf(it) === 'vest-hood';
  }, db0id));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/vest-item-384.png') });
  await page.evaluate(({ id, original }) => { Object.assign(itemById(id), JSON.parse(original)); save(); render(); }, { id: db0id, original: vestOriginal });
  // Hood 값의 목 모양은 설정에서 고름: China Cllr → 칼라로 바꾸면 그 옷 그림이 바뀌고, 엑셀 왕복해도 유지, 새 값은 일반
  const nk = await page.evaluate(() => {
    const it = db.items.find((i) => i.hood === 'China Cllr'), before = shapeOf(it);
    db.neck['china cllr'] = 'collar'; const after = shapeOf(it);
    const nd = workbookToDb(XLSX, XLSX.read(XLSX.write(dbToWorkbook(XLSX, db, '최신본'), { type: 'array', bookType: 'xlsx' })));
    const kept = nd.neck['china cllr'] === 'collar' && nd.neck['hood'] === 'hood';
    delete db.neck['china cllr'];
    return { before, after, kept, fresh: shapeOf({ hood: 'Stand Cllr', length: 'Med-Ln' }) };
  });
  await page.goto(URL + '#/settings'); await wait(200);
  const sel = await page.evaluate(() => { document.querySelector('details[data-tf="hood"]').open = true; return document.querySelectorAll('select[data-nk]').length; });
  // 의류 수정에서 Hood 새 값 입력 → 그림 모양도 고름
  await page.goto(URL + '#/item/' + db0id); await wait(200);
  await click('#editBtn'); await wait(150);
  const np = await page.evaluate(() => {
    const f = document.querySelector('form'), sel = f.elements['hood'];
    sel.value = '__new'; sel.dispatchEvent(new Event('change'));
    const shown = !f.querySelector('.neckpick').hidden;
    f.elements['hood__new'].value = 'Stand Cllr'; f.elements['hood__neck'].value = 'collar';
    f.requestSubmit();
    return shown;
  }); await wait(200);
  const np2 = await page.evaluate((id) => [db.items.find((i) => i.id === id).hood, db.neck['stand cllr'], shapeOf(db.items.find((i) => i.id === id)).endsWith('-collar')], db0id);
  check('의류 수정: Hood 새 값 입력 시 그림 모양 선택 → 저장', np && np2[0] === 'Stand Cllr' && np2[1] === 'collar' && np2[2], JSON.stringify([np, ...np2]));
  check('목 모양 설정: 바꾸면 그림 바뀜, 엑셀 왕복 유지, 새 값은 일반, 설정에 선택 칸', nk.before.endsWith('-plain') && nk.after.endsWith('-collar') && nk.kept && nk.fresh === 'medium-plain' && sel > 5, JSON.stringify({ ...nk, sel }));
  check('옷 그림: 길이 × 목(후드·칼라·일반) 규칙, 모든 옷의 그림 있음', shp.cases.every(Boolean) && shp.all, JSON.stringify(shp));

  // 속성 값 수정: 실제 수정 폼으로 모든 필드, FW·SS·비활성, 중복 검사와 복원 확인
  await page.goto(URL + '#/settings'); await wait(200);
  const termEdit = await page.evaluate(() => {
    const original = JSON.stringify(db), finals = localStorage.getItem(SNAP_KEY);
    const results = [];
    const submit = (value) => {
      const form = document.querySelector('#termEdit');
      form.elements.namedItem('value').value = value;
      form.elements.namedItem('value').dispatchEvent(new Event('input'));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    for (const field of TERM_FIELDS) {
      const before = 'Test Old', after = normalizeTerm(field, 'test new');
      db.terms[field].push(before, normalizeTerm(field, 'Test Existing'));
      const fixtures = ['FW', 'SS'].map((type, index) => ({ ...db.items[0], id: 'TEST' + index, type, active: !index, [field]: before }));
      db.items.push(...fixtures);
      if (field === 'hood') db.neck[neckKey(before)] = 'collar';
      render();
      document.querySelector(`details[data-tf="${field}"]`).open = true;
      document.querySelector(`[data-te="${field}"][data-v="${before}"]`).click();
      submit('   ');
      const blankBlocked = !!document.querySelector('#termEdit') && fixtures.every((it) => it[field] === before);
      submit('test existing');
      const duplicateBlocked = !!document.querySelector('#termEdit') && !!document.querySelector('#termError').textContent;
      submit('test new');
      const renamed = fixtures.every((it) => it[field] === after) && !db.terms[field].includes(before) && db.terms[field].includes(after);
      const opened = document.querySelector(`details[data-tf="${field}"]`).open;
      const hood = field !== 'hood' || (db.neck[neckKey(after)] === 'collar' && !db.neck[neckKey(before)]);
      const restored = workbookToDb(XLSX, XLSX.read(XLSX.write(dbToWorkbook(XLSX, db), { type: 'array', bookType: 'xlsx' })));
      const excel = restored.items.filter((it) => it.id.startsWith('TEST')).every((it) => it[field] === after) && restored.terms[field].includes(after) && (field !== 'hood' || restored.neck[neckKey(after)] === 'collar');
      results.push({ field, blankBlocked, duplicateBlocked, renamed, opened, hood, excel });
      db = JSON.parse(original);
    }
    const finalsUnchanged = localStorage.getItem(SNAP_KEY) === finals;
    // 미사용 값 수정과 취소도 확인
    db.terms.fit.push('Unused Test'); render();
    editTerm('fit', 'Unused Test'); submit('Unused New');
    const unused = db.terms.fit.includes('Unused New') && !db.terms.fit.includes('Unused Test');
    editTerm('fit', 'Unused New'); document.querySelector('.modal #cancel').click();
    const cancel = db.terms.fit.includes('Unused New') && !document.querySelector('#termEdit');
    db = JSON.parse(original); save(); render();
    return { results, finalsUnchanged, unused, cancel };
  });
  check('속성 이름 수정: 전체 필드·FW/SS·비활성·입력 검사·Hood·엑셀·최종본 유지', termEdit.results.every((r) => Object.entries(r).every(([k, v]) => k === 'field' || v)) && termEdit.finalsUnchanged && termEdit.unused && termEdit.cancel, JSON.stringify(termEdit));
  await page.evaluate(() => { document.querySelector('.toast')?.remove(); document.querySelector('details[data-tf="hood"]').open = true; });
  await page.screenshot({ path: path.resolve(__dirname, '../dist/term-edit-settings-384.png'), fullPage: true });
  await click('[data-te="hood"]');
  await page.screenshot({ path: path.resolve(__dirname, '../dist/term-edit-dialog-384.png') });
  await click('.modal #cancel');
  await page.evaluate(() => {
    db.terms.fit.push('Reload Old'); save(); render(); editTerm('fit', 'Reload Old');
    const form = document.querySelector('#termEdit');
    form.elements.namedItem('value').value = 'Reload New'; form.requestSubmit();
  });
  await page.reload(); await wait(200);
  check('속성 수정 후 새로고침에도 새 이름 유지', await page.evaluate(() => db.terms.fit.includes('Reload New') && !db.terms.fit.includes('Reload Old')));
  await page.evaluate(() => { db.terms.fit = db.terms.fit.filter((v) => v !== 'Reload New'); save(); });

  // 검색 버튼에서 실제 입력·범위 변경·상세 복귀·한글 조합을 확인한다.
  const searchDb = await page.evaluate(() => {
    const original = JSON.stringify(db);
    for (const [index, type] of ['FW', 'SS'].entries()) db.items.push({ ...db.items[0], id: 'SEARCH' + index, type,
      groupId: typeGroups(type)[0].id, brand: 'SearchBrand', color: 'Navy', model: 'Search Model', memo: '검색테스트 <img src=x>', active: !index });
    db.viewType = 'FW'; db.homeMode = 'group'; save(); return original;
  });
  await page.goto(URL + '#/'); await wait(100); await click('[data-mode="search"]');
  const searchInput = async (value) => page.evaluate((v) => {
    const input = document.querySelector('#clothesSearch'); input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return [...document.querySelectorAll('[data-search-item]')].map((r) => r.dataset.searchItem);
  }, value);
  const currentHits = await searchInput('sEaRcHbRaNd navy');
  check('검색: 대소문자·다중 단어·현재 구분', JSON.stringify(currentHits) === JSON.stringify(['SEARCH0']));
  await page.evaluate(() => { const select = document.querySelector('#searchScope'); select.value = 'all'; select.dispatchEvent(new Event('change')); });
  check('검색: 전체 구분·비활성 포함', await page.evaluate(() => document.querySelectorAll('[data-search-item]').length === 2 && document.querySelector('[data-search-item="SEARCH1"]').classList.contains('off')));
  check('검색: Model·메모·한글 및 HTML 안전 표시', (await searchInput('model 검색테스트')).length === 2 && await page.evaluate(() => !document.querySelector('#searchResults img')));
  check('검색: 결과 없음', (await searchInput('nothing-found-123')).length === 0 && await page.evaluate(() => document.querySelector('#searchResults').textContent.includes('검색 결과가 없습니다')));
  await searchInput('검색테스트');
  const composing = await page.evaluate(() => {
    const input = document.querySelector('#clothesSearch'); input.focus(); input.value = '조합중';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    const held = document.querySelectorAll('[data-search-item]').length === 2 && document.activeElement === input;
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    return held && !document.querySelector('[data-search-item]') && document.activeElement === input;
  });
  check('검색: 한글 조합 중 초점·결과 유지, 조합 후 갱신', composing);
  await searchInput('SearchBrand Navy');
  await page.evaluate(() => document.querySelector('#clothesSearch').scrollIntoView({ block: 'start' })); await wait(100);
  const searchY = await page.evaluate(() => scrollY);
  await page.screenshot({ path: path.resolve(__dirname, '../dist/clothes-search-384.png') });
  check('검색: 384px 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await click('[data-search-item="SEARCH1"]'); await wait(100);
  check('검색 결과 → 의류 상세', await page.evaluate(() => location.hash === '#/item/SEARCH1'));
  await page.goBack(); await wait(150);
  check('검색: 상세 복귀 시 검색어·범위·스크롤 유지', await page.evaluate((y) => document.querySelector('#clothesSearch').value === 'SearchBrand Navy' && document.querySelector('#searchScope').value === 'all' && Math.abs(scrollY - y) < 3, searchY));
  await click('#clearSearch');
  check('검색 초기화 → 이전 그룹별 보기', await page.evaluate(() => !document.querySelector('#clothesSearch') && document.querySelector('[data-mode="group"]').classList.contains('on')));
  await click('[data-mode="search"]'); await searchInput('SearchBrand');
  await page.reload(); await wait(150);
  check('검색: 새로고침 시 초기화', await page.evaluate(() => !document.querySelector('#clothesSearch')));
  await page.evaluate((original) => { db = JSON.parse(original); homeSearch.active = false; homeSearch.query = ''; save(); }, searchDb);

  // 날짜별 착용 확인: 오늘 포함, FW/SS 공통, 명시적 없음 확인과 저장/복원
  const wearOriginal = await page.evaluate(() => {
    const original = JSON.stringify(db), today = todayStr(), start = addDays(today, -10);
    db.usage = db.usage.filter((u) => u.date < start);
    const fw = db.items.find((it) => it.type === 'FW'), ss = db.items.find((it) => it.type === 'SS');
    db.usage.push({ id: 'CHECKFW', itemId: fw.id, date: addDays(today, -1), planned: false },
      { id: 'CHECKSS', itemId: ss.id, date: addDays(today, -2), planned: false },
      { id: 'CHECKPLAN', itemId: fw.id, date: addDays(today, -3), planned: true });
    db.dailyChecks = { start, none: [addDays(today, -4)] }; save(); render(); return original;
  });
  await page.goto(URL + '#/'); await wait(100);
  const wearState = await page.evaluate(() => {
    const today = todayStr(), missing = missingWearDays(db);
    return { today: missing.includes(today), count: missing.length, bothTypes: !missing.includes(addDays(today, -1)) && !missing.includes(addDays(today, -2)),
      planned: missing.includes(addDays(today, -3)), none: !missing.includes(addDays(today, -4)),
      oneLine: document.querySelector('#missingWearText').scrollWidth <= document.querySelector('#missingWearText').clientWidth,
      summary: document.querySelector('#missingWearText').textContent };
  });
  check('착용 확인: 오늘 포함·FW/SS 실제 기록·없음 확인·예정 구분', wearState.today && wearState.count === 8 && wearState.bothTypes && wearState.planned && wearState.none, JSON.stringify(wearState));
  check('착용 확인: 홈 안내 한 줄·총 일수 요약', wearState.oneLine && wearState.summary.includes('등 총 8일'));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/wear-check-home-384.png') });
  await page.setViewport({ width: 360, height: 740, deviceScaleFactor: 2, isMobile: true }); await wait(100);
  check('착용 확인: 360px에서도 한 줄·가로 넘침 없음', await page.evaluate(() => document.querySelector('#missingWearText').scrollWidth <= document.querySelector('#missingWearText').clientWidth && document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  const directMissingDate = await page.evaluate(() => missingWearDays(db).at(-1));
  await click('#missingWear'); await wait(100);
  check('홈 미입력 경고 영역 선택 → 최근 미입력 날짜 입력', await page.evaluate(date => location.hash === '#/day/' + date && document.querySelector('#dt').value === date && !!document.querySelector('#noWearConfirm'), directMissingDate));
  await page.goto(URL + '#/'); await wait(100);
  await click('#missingWear a[href="#/day/' + directMissingDate + '"]'); await wait(100);
  check('홈 미입력 날짜 한 번 선택 → 해당 날짜 입력 화면', await page.evaluate(date => location.hash === '#/day/' + date && document.querySelector('#dt').value === date && !!document.querySelector('#dayRecommendations'), directMissingDate));
  await page.goto(URL + '#/'); await wait(100);
  await click('#missingWear a[href="#/checks"]'); await wait(100);
  check('착용 확인: 전체 미확인 날짜 화면', await page.evaluate(() => location.hash === '#/checks' && document.querySelectorAll('a[href^="#/day/"]').length === 8));
  await click('#wearStartEdit');
  await page.evaluate(() => { document.querySelector('#wearStartDate').value = addDays(todayStr(), -7); document.querySelector('#wearStartForm').requestSubmit(); });
  check('착용 확인 시작일 변경', await page.evaluate(() => db.dailyChecks.start === addDays(todayStr(), -7)));
  const wearToday = await page.evaluate(() => todayStr());
  await click('a[href="#/day/' + wearToday + '"]'); await wait(100);
  check('미입력 날짜 선택 → 착용 의류 없음 입력 버튼', await page.evaluate(() => !!document.querySelector('#noWearConfirm')));
  check('없음 확인 버튼은 추천 카드 바로 아래·날짜 카드 밖', await page.evaluate(() =>
    document.querySelector('#dayRecommendations').nextElementSibling.id === 'noWearActions' &&
    document.querySelector('#noWearConfirm').textContent === '착용의류 없는 날로 확인' &&
    !document.querySelector('#dt').closest('.card').querySelector('#noWearConfirm')));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/wear-check-day-384.png') });
  await click('#noWearConfirm');
  check('착용 의류 없음 확인 → 오늘 경고 해제', await page.evaluate(() => db.dailyChecks.none.includes(todayStr()) && !missingWearDays(db).includes(todayStr())));
  await page.reload(); await wait(100);
  check('착용 의류 없음 확인 새로고침 유지', await page.evaluate(() => db.dailyChecks.none.includes(todayStr())));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/no-wear-confirmed-384.png') });
  await click('#noWearUndo');
  check('없음 확인 취소 → 다시 미확인', await page.evaluate(() => missingWearDays(db).includes(todayStr())));
  await page.evaluate(() => markNoWear(todayStr()));
  const wearData = await page.evaluate(() => {
    const today = todayStr(), before = JSON.stringify(db.dailyChecks);
    const wb = dbToWorkbook(XLSX, db);
    const restored = workbookToDb(XLSX, XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
    const excel = JSON.stringify(restored.dailyChecks) === before;
    delete wb.Sheets['착용확인']; wb.SheetNames = wb.SheetNames.filter((n) => n !== '착용확인');
    const old = workbookToDb(XLSX, wb), legacy = old.dailyChecks.start === today && old.dailyChecks.none.length === 0;
    const simple = { usage: [] }; normalizeDailyChecks(simple, today); normalizeDailyChecks(simple, addDays(today, 1));
    const migration = simple.dailyChecks.start === today;
    const type = windowYear('FW', today) != null ? 'FW' : 'SS';
    const item = db.items.find((it) => it.type === type);
    const added = addUsage(item.id, today, { silent: true });
    const replaced = !!added && !db.dailyChecks.none.includes(today) && !missingWearDays(db).includes(today);
    markNoWear(today); const blockedReal = !db.dailyChecks.none.includes(today);
    markNoWear(addDays(today, -3)); const blockedPlan = !db.dailyChecks.none.includes(addDays(today, -3));
    removeUsage(added.id); const deleted = missingWearDays(db).includes(today);
    markNoWear(addDays(today, 1)); const future = !db.dailyChecks.none.includes(addDays(today, 1));
    const version = JSON.parse(JSON.stringify(db)); version.dailyChecks.none.push(today); replaceDb(version);
    const restoredVersion = db.dailyChecks.none.includes(today);
    const normalized = { usage: [], dailyChecks: { start: today, none: ['invalid', '2026-02-30', addDays(today, 1), addDays(today, -365 * 5 - 1), today, today] } };
    normalizeDailyChecks(normalized, today);
    return { excel, legacy, migration, replaced, blockedReal, blockedPlan, deleted, future, restoredVersion, clean: JSON.stringify(normalized.dailyChecks.none) === JSON.stringify([today]) };
  });
  check('착용 확인: 엑셀·예전 엑셀·마이그레이션·실제 추가/삭제·충돌·미래 차단·버전 복원·5년 정리', Object.values(wearData).every(Boolean), JSON.stringify(wearData));
  await page.goto(URL + '#/day/' + await page.evaluate(() => addDays(todayStr(), 1))); await wait(100);
  check('미래 날짜에는 착용 의류 없음 확인 없음', await page.evaluate(() => !document.querySelector('#noWearConfirm')));
  await page.evaluate((original) => { db = JSON.parse(original); save(); }, wearOriginal);

  // 미입력 날짜 → 검색 → 해당 날짜로 실제 착용 기록
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  await page.evaluate(() => { homeSearch.active = false; daySearch.active = false; db.viewType = 'FW'; go('#/checks'); }); await wait(100);
  const searchDate = await page.evaluate(() => addDays(todayStr(), -2));
  await page.goto(URL + '#/day/' + searchDate); await wait(100);
  await click('#daySearchToggle');
  const searchItem = await page.evaluate(() => {
    const it = db.items.find((i) => i.active && i.type === 'FW');
    const input = document.querySelector('#dayClothesSearch'); input.value = it.brand;
    input.dispatchEvent(new Event('input', { bubbles: true })); return { id: it.id, brand: it.brand };
  });
  check('날짜기록 검색: 검색 입력 초점·결과', await page.evaluate((id) => document.activeElement.id === 'dayClothesSearch' && !!document.querySelector('#daySearchResults [data-add="' + id + '"]'), searchItem.id));
  await click('#daySearchResults [data-add="' + searchItem.id + '"]');
  check('날짜기록 검색 결과: 선택한 과거 날짜로 기록창 열림', await page.evaluate((d) => document.querySelector('#uf [name="date"]').value === d, searchDate));
  await page.evaluate(() => document.querySelector('#uf').requestSubmit()); await wait(100);
  check('날짜기록 검색: 저장 후 검색 유지·기록 표시', await page.evaluate(({ id, date }) =>
    db.usage.some((u) => u.itemId === id && u.date === date && !u.planned) &&
    document.querySelector('#dayClothesSearch').value.length > 0 &&
    document.querySelector('#daySearchResults [data-add="' + id + '"]').classList.contains('sel'), { id: searchItem.id, date: searchDate }));
  await page.evaluate(() => { document.querySelector('#daySearchScope').value = 'all'; document.querySelector('#daySearchScope').dispatchEvent(new Event('change')); });
  await page.screenshot({ path: path.resolve(__dirname, '../dist/day-search-384.png'), fullPage: true });
  check('날짜기록 검색: 384px 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check('날짜기록 검색: 전체 범위·초기화', await page.evaluate(() => {
    const expected = searchItems(daySearch.query, 'all').filter((it) => it.active).length;
    const matches = document.querySelectorAll('#daySearchResults [data-add]').length === expected;
    document.querySelector('#daySearchClear').click(); return matches && !document.querySelector('#dayClothesSearch') && !!document.querySelector('[data-pg]');
  }));
  await page.evaluate((original) => { db = JSON.parse(original); save(); }, wearOriginal);

  // 추천 규칙: 오늘 → 내일 → 어제 순 같은 그룹 다음·다다음(그룹당 최대 2벌), 부족하면 날짜 기준 인접 그룹(FW 1/10, SS 8/1)
  const recommendationOriginal = await page.evaluate(() => JSON.stringify(db));
  const recommendationResult = await page.evaluate(() => {
    const groups = typeGroups('FW'), template = db.items.find((it) => it.type === 'FW');
    db.viewType = 'FW'; daySearch.active = false;
    // 3개 그룹(G0: A,B,C / G1: D,E,F / G2: G,H,I)으로 위·아래 인접 그룹까지 검증
    db.items = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].map((id, i) => ({
      ...template, id, active: true, tg: 2,
      groupId: groups[Math.floor(i / 3)].id, order: i % 3, brand: '추천 ' + id,
    }));
    const rec = (itemId, day, planned = false) => ({
      id: 'R' + db.usage.length, itemId, date: day, planned,
      seasonId: seasonForDate(db, 'FW', day) || db.currentSeason.FW, memo: '',
    });
    const idsAt = (d) => dayRecommendations(d).map(({ it }) => it.id).join();

    // 현재 진행중 FW 시즌 연도 기준으로 12/20(1/10 이전), 1/9(이전 경계), 1/10(이후 경계) 검증
    const fwYear = seasonYear(seasonById(db.currentSeason.FW));
    const dec = `${fwYear}-12-20`, jan9 = `${fwYear + 1}-01-09`, jan10 = `${fwYear + 1}-01-10`;
    // 내일(G1: D) → 어제(G0: A): 내일 먼저(E,F) + 어제(B,C)
    db.usage = [rec('A', addDays(dec, -1)), rec('D', addDays(dec, 1), true)];
    const tomorrowBeforeYesterday = idsAt(dec) === 'E,F,B,C';

    // 오늘(G0: A) + 내일(G1: D) + 어제(G2: G): 오늘(B,C) + 내일(E,F)로 4벌 완료
    db.usage = [rec('A', dec), rec('D', addDays(dec, 1), true), rec('G', addDays(dec, -1))];
    const todayTomorrowFirst = idsAt(dec) === 'B,C,E,F';

    // 오늘(G1: D) + 내일(G1: E) + 어제(G2: G): G1이 2벌 차면 내일(G1)을 건너뛰고 어제(G2)로 이동
    db.items.push({ ...template, id: 'D2', active: true, tg: 2, groupId: groups[1].id, order: 3, brand: '추천 D2' });
    db.usage = [rec('D', dec), rec('E', addDays(dec, 1), true), rec('G', addDays(dec, -1))];
    const capTwoPerGroup = idsAt(dec) === 'F,D2,H,I';

    // 어제·오늘·내일 모두 같은 그룹(G1): 1/10 이전(12/20) → 위 그룹(G0: A, B)
    db.usage = [rec('D', dec), rec('E', addDays(dec, 1), true), rec('F', addDays(dec, -1))];
    const beforeJan10GoesUp = idsAt(dec) === 'F,D2,A,B';

    // 1/9 (1/10 이전 경계) → 위 그룹(G0)
    db.usage = [rec('D', jan9)];
    const jan9Up = idsAt(jan9) === 'E,F,A,B';

    // 1/10 이후(1/10) → 아래 그룹(G2: G, H)
    db.usage = [rec('D', jan10)];
    const jan10Down = idsAt(jan10) === 'E,F,G,H';

    // 끝 그룹(맨 위 G0)에서 1/10 이전 → 위 그룹 없으므로 아래 인접 그룹(G1: D, E)으로 이동(순환 X)
    db.usage = [rec('A', dec)];
    const topEdgeReverses = idsAt(dec) === 'B,C,D,E';

    // 제외 조건: 목표 달성(E), 미래 계획(F), 비활성(D2)
    db.usage = [rec('D', dec), rec('E', addDays(dec, -5)), rec('E', addDays(dec, -4)), rec('F', addDays(dec, 3), true)];
    const excludedAchievedAndFuture = idsAt(dec) === 'D2,A,B,G';
    setItemState(db, itemById('D2'), false, windowYear('FW', dec));
    const excludedInactive = idsAt(dec) === 'A,B,G,H';
    setItemState(db, itemById('D2'), true, windowYear('FW', dec));

    // SS 8/1 이전 위(-1) · 이후 아래(+1) 방향 확인
    const ssDirCheck = adjacentGroupDirection('SS', '2026-07-31') === -1 && adjacentGroupDirection('SS', '2026-08-01') === 1;

    // 3일 모두 비면 가장 가까운 날 1개 기준
    db.usage = [rec('D', addDays(dec, -3)), rec('G', addDays(dec, -5))];
    const fallbackNearest = idsAt(dec) === 'E,F,A,B';

    // 다른 시즌 기록은 제외, 기록 없으면 빈 배열
    db.usage = [rec('A', addDays(dec, -365))];
    const sameSeasonOnly = idsAt(dec) === '';
    db.usage = [];
    const empty = idsAt(dec) === '';

    // 화면 검증용 데이터 세팅 (어제 G0:A, 내일 G1:D → E,F,B,C)
    const date = addDays(todayStr(), -2);
    const type = windowYear('FW', date) != null ? 'FW' : 'SS';
    db.viewType = type;
    db.items = db.items.filter((it) => it.id !== 'D2');
    db.items.forEach((it) => { it.type = type; it.groupId = typeGroups(type)[Math.floor(['A','B','C','D','E','F','G','H','I'].indexOf(it.id) / 3)].id; it.tg = 10; });
    db.usage = [
      { id: 'R1', itemId: 'A', date: addDays(date, -1), planned: false, seasonId: db.currentSeason[type], memo: '' },
      { id: 'R2', itemId: 'D', date: addDays(date, 1), planned: true, seasonId: db.currentSeason[type], memo: '' },
    ];
    go('#/day/' + date); render(); document.querySelector('.toast')?.remove();
    return { date, tomorrowBeforeYesterday, todayTomorrowFirst, capTwoPerGroup, beforeJan10GoesUp, jan9Up, jan10Down, topEdgeReverses, excludedAchievedAndFuture, excludedInactive, ssDirCheck, fallbackNearest, sameSeasonOnly, empty };
  });
  await wait(100);
  check('추천: 오늘→내일→어제, 그룹당 2벌 상한, 1/10 기준 위/아래 인접 그룹, 제외 조건',
    Object.entries(recommendationResult).filter(([key]) => key !== 'date').every(([, value]) => value), JSON.stringify(recommendationResult));
  check('추천 4벌 및 방향 버튼 제거·검색 버튼 유지', await page.evaluate(() =>
    document.querySelectorAll('#dayRecommendations tr.r1[data-add]').length === 4 &&
    [...document.querySelectorAll('#dayRecommendations tr.r1[data-add]')].map((r) => r.dataset.add).join() === 'E,F,B,C' &&
    [...document.querySelectorAll('.recommend-header button')].map(b => b.id).join() === 'daySearchToggle' &&
    !document.querySelector('#recommendDirection') && !document.querySelector('#recommendAchieved')));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/day-recommendations-384.png'), fullPage: true });
  for (const width of [384, 360]) {
    await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
    check(width + 'px 추천 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  await click('#daySearchToggle');
  check('검색 중 추천 유지', await page.evaluate(() => !!document.querySelector('#dayClothesSearch') && document.querySelectorAll('#dayRecommendations tr.r1[data-add]').length === 4));
  check('검색 중에도 추천 아래 그룹 목록 유지', await page.evaluate(() => !!document.querySelector('#dayGroupItems [data-pg]') &&
    !!(document.querySelector('#daySearchResults').compareDocumentPosition(document.querySelector('#dayGroupItems')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await click('#dayRecommendations [data-add="B"]');
  check('추천 클릭 → 선택 날짜 입력창', await page.evaluate((date) => document.querySelector('#uf [name="date"]').value === date, recommendationResult.date));
  await page.evaluate(() => document.querySelector('#uf').requestSubmit()); await wait(100);
  check('과거 착용 저장 후 상단에 등록 옷 표시·추천 숨김', await page.evaluate((date) => db.usage.some((u) => u.itemId === 'B' && u.date === date && !u.planned) &&
    !document.querySelector('#dayRecommendations') && document.querySelector('#dayWear [data-wear]')?.textContent.includes('실제착용'), recommendationResult.date));
  check('과거 착용 저장 후 그룹 의류 체크 유지', await page.evaluate(() =>
    document.querySelector('#dayGroupItems [data-add="B"]').classList.contains('sel')));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/day-past-wear-384.png'), fullPage: true });
  for (const offset of [0, 1]) {
    await page.evaluate((offset) => {
      const date = addDays(todayStr(), offset);
      db.usage.push({ id: 'DAY-VIS-' + offset, itemId: 'A', date, planned: offset > 0 });
      go('#/day/' + date);
    }, offset); await wait(100);
    check((offset ? '미래' : '오늘') + ' 기록이 있어도 착용 목록 아래 추천 유지', await page.evaluate(() =>
      !!document.querySelector('#dayWear [data-wear]') && !!document.querySelector('#dayRecommendations') &&
      !!(document.querySelector('#dayWear').compareDocumentPosition(document.querySelector('#dayRecommendations')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  }
  await page.evaluate(() => { db.usage = db.usage.filter((u) => !u.id.startsWith('DAY-VIS-')); });
  await page.evaluate(() => {
    daySearch.active = false; db.homeMode = 'table'; homeRecommendationsOpen = false;
    db.usage = []; db.items.forEach(it => { it.tg = 10; });
    db.dailyChecks = { start: todayStr(), none: [] };
    db.usage.push({ id: 'HOME-A', itemId: 'A', date: addDays(todayStr(), -1), planned: false, seasonId: db.currentSeason[db.viewType] },
      { id: 'HOME-D', itemId: 'D', date: addDays(todayStr(), 1), planned: true, seasonId: db.currentSeason[db.viewType] });
    go('#/');
  }); await wait(100);
  check('홈 추천 버튼: 경고 바로 아래·기본 접힘', await page.evaluate(() =>
    document.querySelector('#missingWear').nextElementSibling.id === 'homeRecommendationsToggle' && !document.querySelector('#homeRecommendations') &&
    document.querySelector('#homeRecommendationsToggle').getAttribute('aria-expanded') === 'false'));
  await click('#homeRecommendationsToggle');
  check('홈 추천 펼치기: 오늘 기준 4벌(내일→어제 순)·방향 버튼 없음', await page.evaluate(() =>
    [...document.querySelectorAll('#homeRecommendations tr.r1[data-add]')].map((row) => row.dataset.add).join() === 'E,F,B,C' &&
    !document.querySelector('#homeRecommendDirection') &&
    document.querySelector('#homeRecommendationsToggle').getAttribute('aria-expanded') === 'true'));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/home-recommendations-384.png'), fullPage: true });
  await click('#homeRecommendations [data-add="B"]');
  check('홈 추천 클릭: 오늘 날짜로 착용 입력', await page.evaluate(() => document.querySelector('#uf [name="date"]').value === todayStr()));
  await page.evaluate(() => document.querySelector('.modal-bg').remove());
  await click('#homeRecommendationsToggle');
  check('홈 추천 다시 누르면 접힘', await page.evaluate(() => !document.querySelector('#homeRecommendations')));
  await page.evaluate(() => { db.dailyChecks.none.push(todayStr()); render(); });
  check('미입력 경고가 없어도 추천 버튼 사용 가능', await page.evaluate(() => !document.querySelector('#missingWear') && !!document.querySelector('#homeRecommendationsToggle')));
  await click('#homeRecommendationsToggle');
  check('홈 추천 384px 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('#homeRecommendationsToggle');
  check('전체표 Color → Dates → Model 및 날짜 관리', await page.evaluate(() => {
    const headers = [...document.querySelectorAll('.sheet thead th')].map((th) => th.textContent);
    const color = headers.indexOf('Color'), row = document.querySelector('.sheet [data-i="A"]');
    const correct = headers[color + 1] === 'Dates' && headers[color + 2] === 'Model' && !!row.children[color + 1].dataset.dm;
    row.children[color + 1].click();
    return correct && !!document.querySelector('#dmAdd');
  }));
  await page.evaluate(() => document.querySelector('.modal-bg')?.remove());
  await page.screenshot({ path: path.resolve(__dirname, '../dist/home-table-dates-384.png'), fullPage: true });
  await page.evaluate(() => {
    db.usage.push({ id: 'HOME-TODAY-REAL', itemId: 'A', date: todayStr(), planned: false },
      { id: 'HOME-TODAY-PLAN', itemId: 'D', date: todayStr(), planned: true });
    render();
  });
  check('홈 착용 계획(오늘·미래)만 메시지 위 한 카드에 표시하고 오늘 확정은 숨김', await page.evaluate(() => {
    const section = document.querySelector('#homeWear');
    const rows = [...section.querySelectorAll('[data-wear]')];
    return document.querySelector('#app').firstElementChild === section && section.querySelectorAll('.card').length === 1 &&
      !rows.some((row) => row.dataset.wear === 'HOME-TODAY-REAL') &&
      rows[0].dataset.wear === 'HOME-TODAY-PLAN' && rows[0].textContent.includes('계획') &&
      rows.some((row) => row.dataset.wear === 'HOME-D') && !rows.some((row) => row.dataset.wear === 'HOME-A');
  }));
  check('홈 착용 목록 384px 가로 넘침 없음', await page.evaluate(() => document.querySelector('#homeWear').scrollWidth <= innerWidth));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/home-wear-384.png'), fullPage: true });
  await page.evaluate(() => {
    db.dailyChecks = { start: todayStr(), none: [] };
    db.usage = db.usage.filter((u) => u.date !== todayStr() && !(u.planned && u.date < todayStr()));
    db.usage.push({ id: 'HOME-CONFIRM', itemId: 'D', date: todayStr(), planned: true });
    render();
  });
  check('오늘 계획은 미입력 경고 대신 목록 위 확정 안내 하나만 표시', await page.evaluate(() =>
    !missingWearDays(db).includes(todayStr()) && !document.querySelector('#missingWear') &&
    document.querySelectorAll('#todayPlanNotice').length === 1 &&
    !document.querySelector('#homeWear .section-t .b-plan') &&
    document.querySelectorAll('#homeWear [data-wear="HOME-CONFIRM"]').length === 1));
  for (const width of [384, 360]) {
    await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
    check(width + 'px 오늘 계획 안내가 제목과 같은 한 줄에 표시', await page.evaluate(() => {
      const title = document.querySelector('#homeWear .section-t');
      const notice = document.querySelector('#todayPlanNotice');
      return notice.parentElement === title && title.getBoundingClientRect().height < 24 && title.scrollWidth <= title.clientWidth;
    }));
  }
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  await page.screenshot({ path: path.resolve(__dirname, '../dist/home-today-plan-384.png'), fullPage: true });
  await click('#homeWear [data-wear="HOME-CONFIRM"]');
  check('홈 오늘 계획 클릭 시 오늘 날짜 확정창 직접 열림', await page.evaluate(() =>
    location.hash === '#/' && document.querySelector('#paReal')?.value === todayStr()));
  await click('#paOk');
  check('오늘 계획 확정 후 안내·확정 항목 숨김(미래 계획은 유지)', await page.evaluate(() =>
    !db.usage.find((u) => u.id === 'HOME-CONFIRM').planned && !document.querySelector('#todayPlanNotice') &&
    !document.querySelector('#missingWear') && !document.querySelector('#homeWear [data-wear="HOME-CONFIRM"]') &&
    !!document.querySelector('#homeWear [data-wear="HOME-D"]')));
  check('착용 계획이 0건이면 홈 계획 카드 자체 숨김', await page.evaluate(() => {
    const saved = db.usage;
    db.usage = db.usage.filter((u) => !u.planned);
    render();
    const hidden = !document.querySelector('#homeWear');
    db.usage = saved;
    render();
    return hidden;
  }));
  await page.evaluate(() => {
    db.usage.find((u) => u.id === 'HOME-CONFIRM').planned = true;
    db.dailyChecks.start = addDays(todayStr(), -1);
    db.usage = db.usage.filter((u) => u.date !== db.dailyChecks.start);
    render();
  });
  check('오늘 계획이 있어도 지난 미입력 날짜 경고 유지', await page.evaluate(() =>
    missingWearDays(db).join() === addDays(todayStr(), -1) && !!document.querySelector('#missingWear') &&
    !!document.querySelector('#todayPlanNotice') && !document.querySelector('#missingWearText').textContent.includes(md(todayStr()))));
  await page.evaluate((original) => { db = JSON.parse(original); save(); }, recommendationOriginal);

  // 달력: 사용자가 없음 확인한 날만 X, 빈 날짜·실제·예정은 기존 표시 유지.
  const calendarOriginal = await page.evaluate(() => JSON.stringify(db));
  const calendarDates = await page.evaluate(() => {
    const month = addDays(todayStr().slice(0, 7) + '-01', -1).slice(0, 7);
    const dates = ['05', '06', '07', '08'].map((day) => month + '-' + day);
    const type = windowYear('FW', dates[0]) != null ? 'FW' : 'SS', it = db.items.find((item) => item.type === type);
    db.usage = db.usage.filter((u) => !dates.includes(u.date));
    db.dailyChecks = { start: month + '-01', none: [dates[0]] };
    db.usage.push({ id: 'CAL-PLAN', itemId: it.id, date: dates[2], planned: true, seasonId: seasonForDate(db, type, dates[2]) },
      { id: 'CAL-REAL', itemId: it.id, date: dates[3], planned: false, seasonId: seasonForDate(db, type, dates[3]) });
    db.viewType = type; save(); go('#/cal/' + month);
    return { month, none: dates[0], blank: dates[1], planned: dates[2], actual: dates[3], itemId: it.id };
  }); await wait(100);
  check('달력: 없음 확인만 X·미입력은 빈칸·예정/실제 색상 유지', await page.evaluate((dates) => {
    const cell = (date) => document.querySelector('.cal [data-d="' + date + '"]');
    return cell(dates.none).querySelector('.no-wear')?.textContent === 'X' && !cell(dates.blank).querySelector('.no-wear') &&
      !cell(dates.blank).querySelector('.dots i') && !!cell(dates.planned).querySelector('.dots i.p') &&
      !cell(dates.planned).querySelector('.no-wear') && !!cell(dates.actual).querySelector('.dots i:not(.p)') && !cell(dates.actual).querySelector('.no-wear');
  }, calendarDates));
  for (const type of ['FW', 'SS']) {
    await page.evaluate((value) => { db.viewType = value; render(); }, type);
    check('달력: ' + type + '에서 없음 확인 X 공통 표시', await page.evaluate((date) => !!document.querySelector('.cal [data-d="' + date + '"] .no-wear'), calendarDates.none));
  }
  await page.screenshot({ path: path.resolve(__dirname, '../dist/calendar-no-wear-384.png'), fullPage: true });
  check('달력 X 표시 384px 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.reload(); await wait(100);
  check('달력 X 새로고침 유지', await page.evaluate((date) => !!document.querySelector('.cal [data-d="' + date + '"] .no-wear'), calendarDates.none));
  await click('.cal [data-d="' + calendarDates.blank + '"]'); await wait(100);
  check('달력 빈 날짜 선택 → 없음 입력 버튼', await page.evaluate(date => location.hash === '#/day/' + date && !!document.querySelector('#noWearConfirm'), calendarDates.blank));
  await click('#noWearConfirm');
  await page.goto(URL + '#/cal/' + calendarDates.month); await wait(100);
  check('달력에서 선택한 날짜 없음 입력 → X 표시', await page.evaluate(date => !!document.querySelector('.cal [data-d="' + date + '"] .no-wear'), calendarDates.blank));
  await click('.cal [data-d="' + calendarDates.blank + '"]'); await wait(100);
  await click('#noWearUndo');
  await page.goto(URL + '#/cal/' + calendarDates.month); await wait(100);
  check('없음 확인 취소 → 달력 X 제거', await page.evaluate(date => !document.querySelector('.cal [data-d="' + date + '"] .no-wear'), calendarDates.blank));
  await page.evaluate(({ date, itemId }) => { addUsage(itemId, date, { silent: true }); render(); }, { date: calendarDates.none, itemId: calendarDates.itemId });
  check('달력: 실제 착용 추가 시 없음 확인 해제·X 제거', await page.evaluate((date) => !db.dailyChecks.none.includes(date) && !document.querySelector('.cal [data-d="' + date + '"] .no-wear'), calendarDates.none));
  check('달력 화면은 달력만 표시·의류와 추천 영역 없음', await page.evaluate(() =>
    !!document.querySelector('.cal') && !document.querySelector('#calendarWear') && !document.querySelector('#calendarRecommendations') &&
    !document.querySelector('#dayWear') && !document.querySelector('#dayRecommendations')));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/preview-calendar-384.png') });
  await click('.cal [data-d="' + calendarDates.actual + '"]'); await wait(100);
  check('달력 과거 날짜 클릭: 조회 화면에서 실제 옷만 표시', await page.evaluate(({ actual }) =>
    location.hash === '#/wear/' + actual && document.querySelector('#dt').value === actual &&
    document.querySelector('#wearRecords [data-wear]')?.textContent.includes('실제착용') && !document.querySelector('#dayRecommendations') && !document.querySelector('#dayGroupItems') && !document.querySelector('[data-add]'), calendarDates));
  await page.evaluate(() => { daySearch.active = false; document.querySelector('.toast')?.remove(); render(); });
  await page.screenshot({ path: path.resolve(__dirname, '../dist/preview-calendar-past-384.png') });
  check('기록 조회 화면 아래 검색·착용옷 입력 버튼만 제공', await page.evaluate(() =>
    !!document.querySelector('#wearSearch') && !!document.querySelector('#wearAdd') &&
    !document.querySelector('#dayClothesSearch') && !document.querySelector('#dayGroupItems')));
  await click('#wearSearch'); await wait(100);
  check('조회 검색 버튼: 같은 날짜기록의 검색 입력 열림', await page.evaluate(({ actual }) =>
    location.hash === '#/day/' + actual + '/input' && document.querySelector('#dt').value === actual && !!document.querySelector('#dayClothesSearch') &&
    !!document.querySelector('#dayRecommendations') && !document.querySelector('#dayWear'), calendarDates));
  await page.goBack(); await wait(100);
  await click('#wearAdd'); await wait(100);
  check('조회 착용옷 입력 버튼: 같은 날짜의 추가 옷 목록 표시', await page.evaluate(({ actual }) =>
    location.hash === '#/day/' + actual + '/input' && document.querySelector('#dt').value === actual &&
    !!document.querySelector('#dayRecommendations') && !document.querySelector('#dayWear') &&
    !!document.querySelector('#dayGroupItems [data-add]') && !document.querySelector('#dayClothesSearch'), calendarDates));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/preview-wear-add-384.png') });
  await page.reload(); await wait(100);
  check('입력 화면 새로고침 후에도 추천·그룹 목록 유지', await page.evaluate(() =>
    !!document.querySelector('#dayRecommendations') && !!document.querySelector('#dayGroupItems') && !document.querySelector('#dayWear')));
  await page.goto(URL + '#/cal/' + calendarDates.month); await wait(100);
  await click('.cal [data-d="' + calendarDates.planned + '"]'); await wait(100);
  check('달력 계획 날짜 클릭: 상단 계획 옷 표시·의류 상세 연결', await page.evaluate(({ planned, itemId }) =>
    location.hash === '#/wear/' + planned && document.querySelector('#wearRecords [data-wear]')?.textContent.includes('계획') &&
    document.querySelector('#wearRecords [data-wear]').getAttribute('href') === '#/item/' + itemId && !document.querySelector('#dayRecommendations') && !document.querySelector('#dayGroupItems'), calendarDates));
  await page.goto(URL + '#/cal/' + calendarDates.month); await wait(100);
  await click('.cal [data-d="' + calendarDates.blank + '"]'); await wait(100);
  check('달력 미입력 과거 날짜 클릭: 추천·그룹별 입력 연결', await page.evaluate(({ blank }) =>
    location.hash === '#/day/' + blank && !document.querySelector('#dayWear') &&
    !!document.querySelector('#dayRecommendations') && !!document.querySelector('#dayGroupItems [data-add]'), calendarDates));
  const futureCalendar = await page.evaluate(() => {
    const date = addDays(todayStr(), 1);
    const type = windowYear('FW', date) != null ? 'FW' : 'SS';
    const it = db.items.find((it) => it.type === type && it.active);
    db.viewType = type; db.usage = [{ id: 'CAL-FUTURE-ANCHOR', itemId: it.id, date: todayStr(), planned: false }];
    go('#/cal/' + date.slice(0, 7));
    return { date, itemId: it.id };
  }); await wait(100);
  check('미래 날짜가 있는 달력에도 의류·추천 표시 없음', await page.evaluate(() =>
    !!document.querySelector('.cal') && !document.querySelector('#calendarWear') && !document.querySelector('#calendarRecommendations')));
  await click('.cal [data-d="' + futureCalendar.date + '"]'); await wait(100);
  check('달력 미래 미입력 날짜 클릭: 해당일 추천과 계획 입력 연결', await page.evaluate(({ date }) =>
    location.hash === '#/day/' + date && !document.querySelector('#dayWear') &&
    !!document.querySelector('#dayRecommendations [data-add]') &&
    document.querySelector('#dayGroupItems .section-t').textContent.includes('계획 입력'), futureCalendar));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/preview-calendar-future-empty-384.png') });
  const futureRecId = await page.evaluate(() => document.querySelector('#dayRecommendations tr.r1[data-add]').dataset.add);
  await click('#dayRecommendations tr.r1[data-add="' + futureRecId + '"]');
  check('미래일 추천 클릭: 선택한 날짜의 계획 입력창', await page.evaluate(({ date }) =>
    document.querySelector('#uf [name="date"]').value === date && document.querySelector('#uf [data-k="plan"]').classList.contains('on'), futureCalendar));
  await page.evaluate(() => document.querySelector('#uf').requestSubmit()); await wait(100);
  check('미래 계획 저장: 날짜기록 상단에 계획 옷 표시', await page.evaluate(({ date, itemId }) =>
    db.usage.some((u) => u.date === date && u.itemId === itemId && u.planned) &&
    document.querySelector('#dayWear [data-wear]')?.textContent.includes('계획'), { date: futureCalendar.date, itemId: futureRecId }));
  await page.evaluate(() => { document.querySelector('.toast')?.remove(); });
  await page.screenshot({ path: path.resolve(__dirname, '../dist/preview-calendar-future-plan-384.png') });
  await page.goto(URL + '#/cal/' + futureCalendar.date.slice(0, 7)); await wait(100);
  check('계획 저장 후 달력: 점선 표시·달력만 유지', await page.evaluate(({ date }) =>
    !!document.querySelector('.cal [data-d="' + date + '"] .dots .p') && !document.querySelector('#dayWear') &&
    !document.querySelector('#calendarWear') && !document.querySelector('#calendarRecommendations'), futureCalendar));
  await click('.cal [data-d="' + futureCalendar.date + '"]'); await wait(100);
  check('계획 있는 미래 날짜 재선택: 등록 계획을 상단에 표시', await page.evaluate(({ date }) =>
    location.hash === '#/wear/' + date && document.querySelector('#wearRecords [data-wear]')?.textContent.includes('계획') && !document.querySelector('#dayGroupItems'), futureCalendar));
  await click('#wearAdd'); await wait(100);
  await page.evaluate(() => { db.usage = []; render(); });
  check('추천 근거 없어도 직접 계획 입력 가능', await page.evaluate(() =>
    document.querySelector('#dayRecommendations').textContent.includes('추천할 의류가 없습니다.') &&
    !!document.querySelector('#dayGroupItems [data-add]')));
  await page.evaluate((original) => { db = JSON.parse(original); save(); }, calendarOriginal);

  // 홈과 그룹 상세 상단: 실제·계획·지난 시즌·목표 0회 및 7개 배열 확인
  const stripFixture = await page.evaluate(() => {
    const original = JSON.stringify(db), group = typeGroups('FW')[1];
    db.items = db.items.filter(it => it.type === 'FW').slice(0, 8).map((it, n) => ({
      ...it, id: 'DISPLAY' + n, groupId: group.id, order: n, stateHistory: [], tg: n === 4 || n === 5 ? 0 : 3
    }));
    db.viewType = 'FW'; db.homeMode = 'group'; homeSearch.active = false; groupFilter.showOff = false;
    db.usage = [];
    [0, 1, 3, 0, 1, 0, 4, 1].forEach((count, n) => {
      for (let i = 0; i < count; i++) db.usage.push({ id: 'DISPLAY-USE-' + n + '-' + i, itemId: 'DISPLAY' + n,
        date: addDays(todayStr(), -i - 1), seasonId: db.currentSeason.FW, planned: false });
    });
    db.usage.push({ id: 'DISPLAY-PLAN', itemId: 'DISPLAY0', date: addDays(todayStr(), 1), planned: true, seasonId: db.currentSeason.FW },
      { id: 'DISPLAY-PAST', itemId: 'DISPLAY3', date: addDays(todayStr(), -365), planned: false, seasonId: 'PAST-DISPLAY' });
    return { original, group: group.id };
  });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.goto(URL + '#/'); await wait(100);
  check('홈 브랜드: 0회/미달/달성/초과, 계획·과거 제외, 목표 0회는 미달', await page.evaluate(gid => {
    const brands = [...document.querySelector('[data-g="' + gid + '"] .home-garments').querySelectorAll('.home-garment-brand')];
    const expected = ['unworn', 'partial', 'achieved', 'unworn', 'partial', 'unworn', 'exceeded', 'partial'];
    return brands.length === 8 && brands.every((el, n) => el.classList.contains('is-' + expected[n])) &&
      getComputedStyle(brands[0]).fontWeight === '700' && getComputedStyle(brands[1]).fontWeight === '700' &&
      getComputedStyle(brands[1]).color === 'rgb(0, 0, 0)' && getComputedStyle(brands[1]).backgroundColor === 'rgb(199, 211, 245)' &&
      getComputedStyle(brands[2]).backgroundColor === 'rgb(29, 78, 216)' && getComputedStyle(brands[2]).color === 'rgb(255, 255, 255)' &&
      getComputedStyle(brands[6]).backgroundColor === 'rgb(11, 18, 40)' && getComputedStyle(brands[6]).color === 'rgb(255, 255, 255)' &&
      brands[6].parentElement.title.includes('4/3회 · 목표 초과');
  }, stripFixture.group));
  await (await page.$('[data-g="' + stripFixture.group + '"]')).screenshot({ path: path.resolve(__dirname, '../dist/home-brand-status-384.png') });
  const homeStrip = await page.$eval('[data-g="' + stripFixture.group + '"] .home-garments', el => el.innerHTML);
  await page.goto(URL + '#/group/' + stripFixture.group); await wait(100);
  check('그룹 상세 상단도 홈과 같은 아이콘+브랜드·상태 표시', await page.$eval('#groupSummary .home-garments', (el, html) => el.innerHTML === html, homeStrip));
  check('그룹 달성 횟수와 브랜드 배경은 같은 파랑·분모도 흰색', await page.evaluate(() => {
    const count = document.querySelector('.ctbl .cnt.ach'), brand = document.querySelector('#groupSummary .is-achieved');
    return getComputedStyle(count).backgroundColor === getComputedStyle(brand).backgroundColor &&
      getComputedStyle(count.querySelector('.muted')).color === 'rgb(255, 255, 255)';
  }));
  check('그룹 상세 횟수: 0회/미달/달성/초과 모두 상단 브랜드와 색상 일치', await page.evaluate(() =>
    ['DISPLAY0', 'DISPLAY1', 'DISPLAY2', 'DISPLAY3', 'DISPLAY4', 'DISPLAY5', 'DISPLAY6', 'DISPLAY7'].every(id => {
      const brand = document.querySelector('#groupSummary [data-garment="' + id + '"] .home-garment-brand');
      const count = document.querySelector('tr[data-i="' + id + '"] .cnt');
      return getComputedStyle(brand).backgroundColor === getComputedStyle(count).backgroundColor &&
        getComputedStyle(brand).color === getComputedStyle(count).color &&
        getComputedStyle(count).color === getComputedStyle(count.querySelector('.muted')).color;
    })));
  check('그룹 목표 초과 횟수: 4/3회·목표 초과 안내', await page.evaluate(() => {
    const count = document.querySelector('tr[data-i="DISPLAY6"] .cnt');
    return count.classList.contains('is-exceeded') && count.textContent === '4/3' && count.title === '목표 초과';
  }));
  for (const width of [384, 360]) {
    await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
    check(width + 'px 그룹 상단 한 줄 7개·브랜드 5자·가로 넘침 없음', await page.evaluate(() => {
      const strip = document.querySelector('#groupSummary .home-garments'), rows = [...strip.children];
      return rows.slice(0, 7).every(el => el.offsetTop === rows[0].offsetTop) && rows[7].offsetTop > rows[0].offsetTop &&
        rows.every(el => Array.from(el.querySelector('.home-garment-brand').textContent).length <= 5) &&
        strip.scrollWidth <= strip.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }));
    await page.screenshot({ path: path.resolve(__dirname, '../dist/group-brand-status-' + width + '.png') });
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  check('어두운 테마도 미달 연한 파랑·검정 글자와 달성 진한 파랑 유지', await page.evaluate(() =>
    getComputedStyle(document.querySelector('#groupSummary .is-partial')).color === 'rgb(0, 0, 0)' &&
    getComputedStyle(document.querySelector('#groupSummary .is-partial')).backgroundColor === 'rgb(199, 211, 245)' &&
    getComputedStyle(document.querySelector('#groupSummary .is-achieved')).backgroundColor === 'rgb(29, 78, 216)'));
  check('어두운 테마의 0회 횟수도 상단과 같은 색', await page.evaluate(() =>
    getComputedStyle(document.querySelector('.ctbl .cnt.is-unworn')).color ===
    getComputedStyle(document.querySelector('#groupSummary .is-unworn')).color));
  check('어두운 테마도 초과 브랜드·횟수·분모의 진한 남색과 흰 글자 유지', await page.evaluate(() =>
    ['#groupSummary .is-exceeded', '.ctbl .cnt.is-exceeded'].every(selector => {
      const el = document.querySelector(selector), style = getComputedStyle(el);
      return style.backgroundColor === 'rgb(11, 18, 40)' && style.color === 'rgb(255, 255, 255)' &&
        (!el.querySelector('.muted') || getComputedStyle(el.querySelector('.muted')).color === 'rgb(255, 255, 255)');
    })));
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
  // 1~4번 신규 UI 확인: 예정일 빨간 밑줄, 3줄 표(Yr + 우측 작은 날짜), 순서편집(착용일 + 그룹명 숨김), 기존 착용 알림
  check('홈·그룹 상단 착용예정 브랜드 빨간 밑줄(--plan 동일)', await page.evaluate(() => {
    const planBrand = document.querySelector('#groupSummary [data-garment="DISPLAY0"] .home-garment-brand');
    const noPlanBrand = document.querySelector('#groupSummary [data-garment="DISPLAY1"] .home-garment-brand');
    const planDate = document.querySelector('.ctbl .pl');
    return planBrand.classList.contains('has-plan') && !noPlanBrand.classList.contains('has-plan') &&
      getComputedStyle(planBrand).textDecorationLine.includes('underline') &&
      getComputedStyle(planBrand).textDecorationColor === getComputedStyle(planDate).color;
  }));
  check('의류 목록 44px 압축 표: 좌측 4열 2줄 정렬·우측 Pkt/Yr/Dates 3줄·예정일 밑줄 제거·겹침 없음', await page.evaluate(() => {
    const headers = [...document.querySelectorAll('.ctbl thead th')].map((th) => th.textContent);
    const r1 = document.querySelector('tr.r1[data-i="DISPLAY1"]');
    const dates = r1?.querySelector('.r2-dates');
    const planEl = document.querySelector('.ctbl .r2-dates .pu');
    const rowH = r1.getBoundingClientRect().height;
    const allCompact = [...document.querySelectorAll('table.ctbl tr.r1')].every((row) =>
      !row.nextElementSibling?.classList.contains('r3') && row.getBoundingClientRect().height <= 46);
    const hoodIdx = headers.findIndex((h) => h.includes('Hood'));
    const padIdx = headers.findIndex((h) => h.includes('Pad'));
    return hoodIdx > 0 && padIdx === hoodIdx + 1 &&
      headers.some((h) => h.includes('Pkt') && h.includes('Yr') && h.includes('Dates')) &&
      !!r1 && !!dates && rowH <= 46 && allCompact &&
      getComputedStyle(dates).textAlign === 'right' && dates.textContent.trim().length > 0 &&
      !!planEl && !getComputedStyle(planEl).textDecorationLine.includes('underline') &&
      document.documentElement.scrollWidth <= innerWidth;
  }));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/confirm-group-3line-384.png'), fullPage: true });
  await page.goto(URL + '#/'); await wait(100);
  await page.screenshot({ path: path.resolve(__dirname, '../dist/confirm-home-plan-384.png') });
  await page.goto(URL + '#/group/' + stripFixture.group); await wait(100);
  await click('[data-edit]'); await wait(100);
  check('순서편집: 압축 카드·20×34 아이콘·첫째 줄 종류/소재/연도·둘째 줄 끝 착용일·그룹명 숨김', await page.evaluate(() => {
    const card = document.querySelector('[data-order-item="DISPLAY1"]');
    const sel = card.querySelector('[data-mg]');
    const headSub = card.querySelector('.order-head-sub');
    const title = card.querySelector('.order-head .title');
    const dates = card.querySelector('.order-dates');
    const spec = card.querySelector('.order-spec');
    const icon = card.querySelector('.chip.sm').getBoundingClientRect();
    return card.classList.contains('order-card') && sel.options[sel.selectedIndex].textContent === '그룹 이동' && sel.options.length > 1 &&
      !!headSub && Math.abs(headSub.getBoundingClientRect().top - title.getBoundingClientRect().top) < 6 &&
      !!dates && !!spec && Math.abs(dates.getBoundingClientRect().top - spec.getBoundingClientRect().top) < 6 &&
      Math.round(icon.width) === 20 && Math.round(icon.height) === 34 && card.getBoundingClientRect().height < 90;
  }));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/confirm-order-edit-384.png') });
  await click('[data-edit]'); await wait(100);
  await page.goto(URL + '#/settings'); await wait(150);
  check('설정 속성값: Yr(구입연도) 연도별 의류 건수 표시', await page.evaluate(() => {
    const det = document.querySelector('details[data-tf="yr"]');
    if (!det) return false;
    det.open = true;
    const rows = [...det.querySelectorAll('.list-date')];
    return det.querySelector('summary').textContent.includes('Yr (구입연도)') && rows.length > 0 &&
      rows.every((r) => r.textContent.includes('벌'));
  }));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/confirm-settings-yr-384.png'), fullPage: true });
  await page.goto(URL + '#/group/' + stripFixture.group); await wait(100);
  await page.evaluate(() => {
    db.usage.push({ id: 'DISPLAY-TODAY', itemId: 'DISPLAY1', date: todayStr(), planned: false, seasonId: db.currentSeason.FW });
    render();
  }); await wait(60);
  await click('tr.r1[data-i="DISPLAY0"] [data-wear]'); await wait(100);
  check('착용입력 창: 해당일 기존 착용 의류 알림 표시', await page.evaluate(() => {
    const notice = document.querySelector('#uDayNotice');
    return notice && !notice.hidden && notice.textContent.includes('이미 착용 의류가 있습니다');
  }));
  await page.screenshot({ path: path.resolve(__dirname, '../dist/confirm-usage-notice-384.png') });
  await click('#ucancel'); await wait(60);
  await page.evaluate(original => { db = JSON.parse(original); save(); render(); }, stripFixture.original);

  check('전체 과정 오류 없음', errors.length === 0, errors.join(' | '));
  await browser.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  console.log(fails.length ? `FAILED: ${fails.join(', ')}` : 'OK');
  process.exit(fails.length ? 1 : 0);
})();

// 목표 전체 설정: 실제 UI 저장·복원, 시즌 시작, 마이그레이션 및 엑셀 왕복 확인
// node build.js 후 node tools/target-test.js (smoke-test와 같은 Chrome/puppeteer-core 사용)
const path = require('path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer-core');
const URL = 'file:///' + path.resolve(__dirname, '../dist/clothes.html').replace(/\\/g, '/');
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    const click = selector => page.$eval(selector, el => el.click());
    const open = async () => { await page.goto(URL + '#/targets/TEST-CURRENT'); await page.waitForSelector('#targetForm'); };
    await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
    await page.goto(URL);
    const ids = await page.evaluate(() => {
      const fw = db.items.filter(it => it.type === 'FW').slice(0, 5), ss = db.items.find(it => it.type === 'SS');
      fw.forEach((it, n) => { it.tg = 5 - n; it.active = n < 4; }); fw[3].nx = 'Ex';
      db.items = [...fw, ss]; db.viewType = 'FW';
      db.seasons = [
        { id: 'TEST-PREV', name: 'FW 2025-26', type: 'FW', start: '2025-09-01', end: '2026-04-30', status: 'ended' },
        { id: 'TEST-CURRENT', name: 'FW 2026-27', type: 'FW', start: '2026-09-01', end: '2027-04-30', status: 'active' },
        { id: 'TEST-SS', name: 'SS 2027', type: 'SS', start: '2027-05-01', end: '2027-09-30', status: 'active' }
      ];
      db.currentSeason = { FW: 'TEST-CURRENT', SS: 'TEST-SS' };
      db.usage = [0, 0, 0, 3, 4, 4].map((n, i) => ({ id: 'REAL-' + i, itemId: fw[n].id, date: '2025-11-01', seasonId: 'TEST-PREV', planned: false }));
      db.usage.push({ id: 'PLAN', itemId: fw[0].id, date: '2025-11-02', seasonId: 'TEST-PREV', planned: true });
      const prev = makeSnap('FW', 'final', { seasonId: 'TEST-PREV' });
      prev.data.items = prev.data.items.filter(it => it.id !== fw[2].id);
      prev.data.items.forEach(it => { it.tg = 9; });
      saveSnaps([prev, { ...prev, id: 'FUTURE', seasonId: 'FUTURE', seasonStart: '2028-09-01' }]);
      save();
      return fw.map(it => it.id);
    });
    await open();
    const values = () => page.evaluate(ids => ids.map(id => Number(document.getElementById('targetForm').elements['tg_' + id].value)), ids);
    assert.match(await page.$eval('#targetForm', el => el.textContent), /참조: FW 2025-26/);
    assert.match(await page.$eval('#targetForm', el => el.textContent), /지난 목표 9회/);
    assert.equal(await page.$eval('.target-inactive', el => el.open), false);
    await click('#targetFill');
    assert.deepEqual(await values(), [3, 0, 3, 1, 1]);
    assert.deepEqual(await page.$$eval('.target-count-edit', controls => controls.map(el => el.classList.contains('is-changed'))), [true, true, false, true, false]);
    assert.deepEqual(await page.evaluate(ids => ids.map(id => itemById(id).tg), ids), [5, 4, 3, 2, 1]);
    const cardHeights = await page.$$eval('.target-item', rows => rows.map(row => row.getBoundingClientRect().height));
    assert.ok(cardHeights.every(height => height <= 64), JSON.stringify(cardHeights));
    await click(`[data-target-item="${ids[1]}"] [data-target-edit]`);
    assert.equal(await page.$$eval('.target-item.is-editing', rows => rows.length), 1);
    await click(`[data-target-item="${ids[1]}"] [data-target-step="-1"]`);
    assert.equal((await values())[1], 0);
    await click(`[data-target-item="${ids[1]}"] [data-target-step="1"]`);
    assert.equal((await values())[1], 1);
    assert.deepEqual(await page.$$eval('.target-item', rows => rows.map(row => row.getBoundingClientRect().height)), cardHeights);
    await click(`[data-target-item="${ids[0]}"] [data-target-edit]`);
    assert.equal(await page.$$eval('.target-item.is-editing', rows => rows.length), 1);
    await page.keyboard.press('Escape');
    assert.equal(await page.$$eval('.target-item.is-editing', rows => rows.length), 0);
    await click('#targetFill');
    await click('#targetReset'); assert.deepEqual(await values(), [5, 4, 3, 2, 1]);
    assert.equal(await page.$$eval('.target-count-edit.is-changed', controls => controls.length), 0);
    await click('#targetFill'); await click('#targetCancel');
    await page.waitForSelector('[data-targets]');
    assert.deepEqual(await page.evaluate(ids => ids.map(id => itemById(id).tg), ids), [5, 4, 3, 2, 1]);
    console.log('PASS  직전 동종 시즌·지난 목표·실제만 집계·0회/새 옷·비활성·Ex·미저장 취소');

    await click('[data-targets="TEST-CURRENT"]'); await page.waitForSelector('#targetForm');
    await click('#targetFill');
    await page.$eval('#targetForm', (form, id) => { form.elements['tg_' + id].value = 6; form.dispatchEvent(new Event('input')); }, ids[2]);
    assert.match(await page.$eval('#targetTotal', el => el.textContent), /14회 → 10회/);
    await page.$eval('#targetForm', form => form.requestSubmit()); await page.waitForSelector('[data-targets]');
    assert.deepEqual(await page.evaluate(ids => ids.map(id => itemById(id).tg), ids), [3, 0, 6, 1, 1]);
    await page.reload(); await click('[data-targets="TEST-CURRENT"]'); await page.waitForSelector('#targetForm');
    await click('#targetReset'); assert.deepEqual(await values(), [5, 4, 3, 2, 1]);
    assert.deepEqual(await page.$$eval('.target-count-edit', controls => controls.map(el => el.classList.contains('is-changed'))), [true, true, true, true, false]);
    const colors = await page.$eval('.target-count-edit.is-changed', el => ({
      label: getComputedStyle(el.querySelector('.target-edit')).color,
      input: getComputedStyle(el.querySelector('input')).color,
      normal: getComputedStyle(document.querySelector('.target-count-edit:not(.is-changed) .target-edit')).color
    }));
    assert.equal(colors.label, colors.input); assert.notEqual(colors.label, colors.normal);
    for (const invalid of ['', '-1', '1.5']) {
      assert.equal(await page.$eval('#targetForm', (form, { id, invalid }) => {
        form.elements['tg_' + id].value = invalid;
        return form.checkValidity();
      }, { id: ids[0], invalid }), false);
    }
    await click('#targetReset');
    console.log('PASS  전체 적용 저장·새로고침 후 원래 목표 복원·빈 값/음수/소수 차단');

    const dataChecks = await page.evaluate(ids => {
      const s = seasonById('TEST-CURRENT'), original = JSON.stringify(s.originalTargets);
      normalizeSeasons(db); normalizeSeasons(db);
      const migrated = JSON.stringify(s.originalTargets) === original;
      const wb = dbToWorkbook(XLSX, db), restored = workbookToDb(XLSX, wb);
      const roundtrip = JSON.stringify(restored.seasons.find(s => s.id === 'TEST-CURRENT').originalTargets) === original;
      delete wb.Sheets['시즌목표']; wb.SheetNames = wb.SheetNames.filter(n => n !== '시즌목표');
      const legacy = workbookToDb(XLSX, wb).seasons.find(s => s.id === 'TEST-CURRENT');
      const fallback = legacy.originalTargets[ids[0]] === 3 && legacy.targetOrigin === '기능 도입';
      const it = { ...itemById(ids[0]), id: 'NEW-TARGET', tg: 8 }; db.items.push(it); save(); it.tg = 2; save();
      const added = s.originalTargets[it.id] === 8; db.items = db.items.filter(it => it.id !== 'NEW-TARGET');
      return { migrated, roundtrip, fallback, added, ss: seasonById('TEST-SS').originalTargets[db.items.find(it => it.type === 'SS').id] === db.items.find(it => it.type === 'SS').tg };
    }, ids);
    assert.ok(Object.values(dataChecks).every(Boolean), JSON.stringify(dataChecks));
    console.log('PASS  마이그레이션 반복·엑셀 왕복·구형 엑셀·새 의류 기준·FW/SS 분리');

    for (const width of [384, 360]) {
      await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: path.resolve(__dirname, '../dist/targets-' + width + '.png') });
      await click(`[data-target-item="${ids[1]}"] [data-target-edit]`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const clip = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.target-item')].slice(0, 3);
        const first = rows[0].getBoundingClientRect(), last = rows.at(-1).getBoundingClientRect();
        return { x: first.left, y: first.top + scrollY, width: first.width, height: last.bottom - first.top };
      });
      await page.screenshot({ path: path.resolve(__dirname, '../dist/target-cards-' + width + '.png'), clip });
      await click('#targetTotal');
    }
    await page.evaluate(() => {
      const s = seasonById('TEST-CURRENT'); s.status = 'ready'; db.currentSeason.FW = null;
      delete s.originalTargets; delete s.targetOrigin;
      startSeason(s.id);
    });
    await page.waitForSelector('.modal #targetFill');
    await click('.modal #targetFill');
    await page.$eval('.modal #f', (form, id) => { form.elements['tg_' + id].value = 7; }, ids[0]);
    await page.screenshot({ path: path.resolve(__dirname, '../dist/targets-start-360.png') });
    assert.equal(await page.evaluate(() => {
      const m = document.querySelector('.modal'); return m.scrollWidth <= m.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }), true);
    await page.$eval('.modal #f', form => form.requestSubmit());
    await page.waitForFunction(() => seasonById('TEST-CURRENT').status === 'active' && !document.querySelector('.modal'));
    await open(); await click('#targetFill'); await click('#targetReset');
    assert.equal((await values())[0], 7);
    assert.equal(await page.evaluate(() => seasonById('TEST-CURRENT').targetOrigin), '시즌 시작');
    console.log('PASS  384/360px 화면 폭·시즌 시작 시 확정 목표 보관·다시 열어 복원');

    await page.evaluate(() => { saveSnaps([]); render(); });
    assert.equal(await page.$eval('#targetFill', el => el.disabled), true);
    await page.goto(URL + '#/targets/TEST-PREV');
    await page.waitForFunction(() => !document.querySelector('#targetForm'));
    assert.deepEqual(errors, []);
    console.log('PASS  참조 없음·종료 시즌 수정 차단·전체 과정 오류 없음\nOK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

// 적용 시즌 + 상태: 데이터 변환, 시즌별 표시, 소급 수정과 엑셀 복원
const assert = require('node:assert/strict');
const path = require('path');
const puppeteer = require('puppeteer-core');
const core = require('../src/core');
const { buildSeedDB } = require('../src/seed');
const XLSX = require('../vendor/xlsx.full.min');
const fixture = buildSeedDB();
core.normalizeSeasons(fixture);
const item = fixture.items[0];
core.setItemState(fixture, item, false, 2025);
core.setItemState(fixture, item, true, 2027);
core.setItemState(fixture, item, false, 2028);
assert.deepEqual([2024, 2025, 2026, 2027, 2028, 2029].map(year => {
  const state = core.itemStateInfo(fixture, item, year); return [state.active, state.visible];
}), [[true, true], [false, true], [false, false], [true, true], [false, true], [false, false]]);
const original = JSON.stringify(fixture);
core.normalizeItemStates(fixture); core.normalizeItemStates(fixture);
assert.equal(JSON.stringify(fixture), original);
assert.equal(Object.hasOwn(JSON.parse(original).items[0], 'active'), false);
assert.ok(item.stateHistory.every(e => Object.keys(e).sort().join() === 'season,status'));
const unknown = { ...item, id: 'UNKNOWN', active: false }; delete unknown.stateHistory;
fixture.items.push(unknown); core.normalizeItemStates(fixture);
assert.deepEqual(unknown.stateHistory, [{ season: null, status: 'inactive' }]);
assert.equal(core.itemStateInfo(fixture, unknown, 2026).visible, false);
const wb = core.dbToWorkbook(XLSX, fixture);
const restored = core.workbookToDb(XLSX, wb);
assert.deepEqual(restored.items[0].stateHistory, item.stateHistory);
assert.deepEqual(restored.items.find(it => it.id === 'UNKNOWN').stateHistory, unknown.stateHistory);
delete wb.Sheets['의류상태']; wb.SheetNames = wb.SheetNames.filter(name => name !== '의류상태');
assert.deepEqual(core.workbookToDb(XLSX, wb).items.find(it => it.id === 'UNKNOWN').stateHistory, [{ season: null, status: 'inactive' }]);
console.log('PASS  적용 시즌/상태만 저장·미지정 변환·반복 변환·표시/숨김/재활성·엑셀/구형 엑셀');

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.setViewport({ width: 384, height: 740, deviceScaleFactor: 2, isMobile: true });
    const url = 'file:///' + path.resolve(__dirname, '../dist/clothes.html').replace(/\\/g, '/');
    const click = selector => page.$eval(selector, el => el.click());
    await page.goto(url);
    const setup = await page.evaluate(() => {
      const items = db.items.filter(it => it.type === 'FW').slice(0, 3);
      db.items = items; db.viewType = 'FW';
      items.forEach(it => { it.stateHistory = []; it.tg = 5; });
      db.seasons = [2024, 2025, 2026, 2027].map(year => ({
        id: 'FW' + year, type: 'FW', name: `FW ${year}-${String(year + 1).slice(-2)}`,
        start: year + '-09-01', end: (year + 1) + '-04-30', status: year === 2027 ? 'active' : 'ended'
      }));
      db.currentSeason = { FW: 'FW2027', SS: null };
      db.usage = [2025, 2026, 2027].map(year => ({ id: 'USE' + year, itemId: items[0].id,
        date: year + '-10-01', planned: false, seasonId: 'FW' + year, memo: '' }));
      save();
      saveSnaps([2024, 2025, 2026].map(year => makeSnap('FW', 'final', { seasonId: 'FW' + year })));
      return { id: items[0].id, group: items[0].groupId, history: JSON.stringify(db.usage), targets: items.map(it => it.tg) };
    });
    await page.evaluate(() => {
      const list = loadSnaps(), legacy = JSON.parse(JSON.stringify(list[0]));
      legacy.id = 'LEGACY-STATE'; legacy.kind = 'save';
      legacy.data.items[0].active = false; delete legacy.data.items[0].stateHistory;
      localStorage.setItem(SNAP_KEY, JSON.stringify([...list, legacy]));
    });
    await page.reload();
    const migrated = await page.evaluate(() => JSON.parse(localStorage.getItem(SNAP_KEY)).find(f => f.id === 'LEGACY-STATE').data.items[0]);
    assert.equal(Object.hasOwn(migrated, 'active'), false);
    assert.deepEqual(migrated.stateHistory, [{ season: null, status: 'inactive' }]);
    await page.goto(url + '#/item/' + setup.id); await page.waitForSelector('#stateAdd');
    await click('#stateAdd');
    await page.select('#stateSeason', '2025'); await page.select('#stateStatus', 'inactive');
    assert.match(await page.$eval('#stateEffect', el => el.textContent), /FW 2025-26에는 회색/);
    await page.$eval('#stateForm', form => form.requestSubmit());
    await page.waitForFunction(() => !document.querySelector('#stateForm'));
    assert.equal(await page.evaluate(id => itemById(id).active, setup.id), false);
    const historical = await page.evaluate(id => finalsOf('FW').map(f => {
      const context = snapDb(f), it = context.items.find(it => it.id === id), state = itemStateInfo(context, it);
      return [f.seasonId, state.active, state.visible, it.tg];
    }), setup.id);
    assert.deepEqual(historical, [['FW2026', false, false, 5], ['FW2025', false, true, 5], ['FW2024', true, true, 5]]);
    assert.equal(await page.evaluate(() => JSON.stringify(db.usage)), setup.history);
    assert.deepEqual(await page.evaluate(() => db.items.map(it => it.tg)), setup.targets);
    console.log('PASS  지난 시즌 비활성 소급 저장·그 이전 상태 유지·해당 시즌 표시·다음 시즌 숨김·목표/착용 기록 보존');

    await page.goto(url + '#/group/' + setup.group); await page.waitForSelector('[data-off]');
    assert.equal(await page.$(`tr[data-i="${setup.id}"]`), null);
    await click('[data-off]');
    assert.ok(await page.$(`tr[data-i="${setup.id}"]`));
    for (const [sid, count] of [['FW2025', 3], ['FW2026', 2]]) {
      const hash = await page.evaluate(sid => '#/past/' + finalsOf('FW').find(f => f.seasonId === sid).id, sid);
      await page.goto(url + hash); await page.waitForSelector('#pastInactive');
      assert.equal(await page.$$eval('tr.r1', rows => rows.length), count);
    }
    await click('#pastInactive'); assert.equal(await page.$$eval('tr.r1', rows => rows.length), 3);
    console.log('PASS  현재/지난 시즌 실제 목록의 표시 차이·비활성 표시로 재조회');

    await page.goto(url + '#/item/' + setup.id); await page.waitForSelector('#stateAdd');
    await click('#stateAdd'); await page.select('#stateSeason', '2027'); await page.select('#stateStatus', 'active');
    await page.$eval('#stateForm', form => form.requestSubmit());
    await page.waitForFunction(() => !document.querySelector('#stateForm'));
    assert.equal(await page.evaluate(id => itemById(id).active, setup.id), true);
    await page.reload(); await page.waitForSelector('#stateAdd');
    assert.equal(await page.evaluate(id => itemById(id).active, setup.id), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)).items.some(it => Object.hasOwn(it, 'active'))), false);
    for (const width of [384, 360]) {
      await page.setViewport({ width, height: 740, deviceScaleFactor: 2, isMobile: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await (await page.$('#itemStates')).screenshot({ path: path.resolve(__dirname, '../dist/state-history-' + width + '.png') });
    }
    await click('[data-state-edit="0"]');
    await page.select('#stateSeason', '2026');
    await page.screenshot({ path: path.resolve(__dirname, '../dist/state-change-360.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.$eval('#stateForm', form => form.requestSubmit());
    await page.waitForFunction(() => !document.querySelector('#stateForm'));
    assert.equal(await page.evaluate(id => {
      const f = finalsOf('FW').find(f => f.seasonId === 'FW2025');
      return itemStateInfo(snapDb(f), f.data.items.find(it => it.id === id)).active;
    }, setup.id), true);
    await click('[data-state-edit="1"]'); await click('#stateRemove');
    await page.waitForFunction(() => !document.querySelector('#stateForm'));
    assert.equal(await page.evaluate(id => itemById(id).active, setup.id), false);
    const stateBeforeStart = await page.evaluate(id => {
      const history = JSON.stringify(itemById(id).stateHistory);
      seasonById('FW2027').status = 'ended'; db.currentSeason.FW = null;
      db.seasons.push({ id: 'FW2028', type: 'FW', name: 'FW 2028-29', start: '2028-09-01', end: '2029-04-30', status: 'ready' });
      startSeason('FW2028'); return history;
    }, setup.id);
    await page.waitForSelector('.modal #f');
    assert.equal(await page.$eval(`select[name="act_${setup.id}"]`, el => el.value), 'off');
    await page.$eval('.modal #f', form => form.requestSubmit());
    await page.waitForFunction(() => !document.querySelector('.modal'));
    assert.equal(await page.evaluate(id => JSON.stringify(itemById(id).stateHistory), setup.id), stateBeforeStart);
    assert.equal(await page.evaluate(id => itemStateInfo(db, itemById(id)).visible, setup.id), false);
    assert.deepEqual(errors, []);
    console.log('PASS  재활성·새로고침·이력 수정/삭제·다음 시즌 기본 비활성 유지·384/360px·오류 없음\nOK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

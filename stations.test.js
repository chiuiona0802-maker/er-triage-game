import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCprAedSession, handleSensorEvent, updateSession, sessionView, startAnalyze, shock, cprRate,
} from '../js/core/cprAed.js';
import { parseSerialLine } from '../js/sensors/webSerialSource.js';
import { createInitialState } from '../js/core/game.js';
import { tick, submitTriage, runAction } from '../js/core/engine.js';
import {
  stationAvailability, scanUltrasound, submitUltrasound, submitCprAedResult,
} from '../js/core/treatment.js';
import { makeConfig, patient } from './helpers/fixtures.js';

// ---------------------------------------------------------------------------
// CPR
// ---------------------------------------------------------------------------

const press = (s, t) => handleSensorEvent(s, { station: 'cpr', type: 'compression', timestamp: t });

/** 從 start 開始，以 interval 毫秒的節奏按到 end（含），每次按壓也推進時間 */
function pressSteady(s, start, end, interval) {
  let t = start;
  for (; t <= end; t += interval) press(s, t);
  return t - interval;
}

test('CPR 速率：用最近 5 次間隔換算；超過 1.5 秒沒按視為 0', () => {
  const s = createCprAedSession();
  assert.equal(cprRate(s, 0), 0);
  pressSteady(s, 0, 5000, 500); // 每 0.5 秒 → 120 下／分
  assert.equal(Math.round(cprRate(s, 5000)), 120);
  assert.equal(cprRate(s, 6600), 0);
});

test('CPR：維持綠色區 90 秒就完成', () => {
  const s = createCprAedSession();
  const last = pressSteady(s, 0, 95000, 545); // 約 110 下／分
  updateSession(s, last);
  const v = sessionView(s, last);
  assert.equal(v.cprDone, true);
  assert.equal(v.progressMs, 90000);
});

test('CPR：太慢或太快都不累計', () => {
  const slow = createCprAedSession();
  pressSteady(slow, 0, 30000, 800); // 75 下／分
  assert.equal(sessionView(slow, 30000).progressMs, 0);
  const fast = createCprAedSession();
  pressSteady(fast, 0, 30000, 400); // 150 下／分
  assert.equal(sessionView(fast, 30000).progressMs, 0);
});

test('CPR：偏離 5 秒內計時暫停，回到綠色區接著算', () => {
  const s = createCprAedSession();
  let t = pressSteady(s, 0, 30000, 545);
  const before = sessionView(s, t).progressMs;
  // 停 3 秒（速率掉到 0，但不到 5 秒）
  t += 3000;
  updateSession(s, t);
  const paused = sessionView(s, t).progressMs;
  assert.ok(paused >= before && paused < before + 1600, '偏離時不應累計太多');
  t = pressSteady(s, t, t + 10000, 545);
  assert.ok(sessionView(s, t).progressMs > paused);
  assert.equal(s.cpr.resets, 0);
});

test('CPR：連續偏離超過 5 秒，計時歸零', () => {
  const s = createCprAedSession();
  let t = pressSteady(s, 0, 30000, 545);
  assert.ok(sessionView(s, t).progressMs > 20000);
  t += 7000; // 停 7 秒
  updateSession(s, t);
  assert.equal(sessionView(s, t).progressMs, 0);
  assert.equal(s.cpr.resets, 1);
});

// ---------------------------------------------------------------------------
// AED
// ---------------------------------------------------------------------------

const pad = (s, position, t = 0) => handleSensorEvent(s, { station: 'aed', type: 'pad_placed', position, timestamp: t });
const touch = (s, t) => handleSensorEvent(s, { station: 'aed', type: 'touch', timestamp: t });

/** 完成 CPR 的 session，回傳時間 */
function cprDone() {
  const s = createCprAedSession();
  const t = pressSteady(s, 0, 95000, 545);
  updateSession(s, t);
  return { s, t };
}

test('AED：CPR 沒完成不能分析；貼片位置不對不能分析', () => {
  const s = createCprAedSession();
  pad(s, 'right_upper_chest');
  pad(s, 'left_lateral_chest');
  assert.match(startAnalyze(s, 0).error, /CPR/);

  const done = cprDone();
  pad(done.s, 'left_upper_chest');
  pad(done.s, 'left_lateral_chest');
  assert.match(startAnalyze(done.s, done.t).error, /位置/);
});

test('AED：最多貼兩片，再點一次可以撕掉', () => {
  const s = createCprAedSession();
  pad(s, 'center_chest');
  pad(s, 'right_upper_chest');
  pad(s, 'left_lateral_chest'); // 第三片貼不上
  assert.deepEqual(s.aed.pads, ['center_chest', 'right_upper_chest']);
  pad(s, 'center_chest'); // 撕掉
  pad(s, 'left_lateral_chest');
  assert.deepEqual(s.aed.pads, ['right_upper_chest', 'left_lateral_chest']);
});

test('AED：分析 5 秒 → 建議電擊 → 電擊 2 秒 → 成功', () => {
  const { s, t } = cprDone();
  pad(s, 'right_upper_chest');
  pad(s, 'left_lateral_chest');
  assert.ok(startAnalyze(s, t).ok);
  assert.equal(updateSession(s, t + 4900), null);
  assert.equal(s.aed.phase, 'analyzing');
  updateSession(s, t + 5000);
  assert.equal(s.aed.phase, 'ready');
  assert.ok(shock(s, t + 6000).ok);
  assert.equal(updateSession(s, t + 7900), null);
  assert.equal(updateSession(s, t + 8000), 'success');
  assert.equal(sessionView(s, t + 8000).completed, true);
});

test('AED：分析、等待電擊、電擊期間碰到病人（任何鍵或按壓）就失敗，要從貼片重來', () => {
  for (const when of ['analyzing', 'ready', 'shocking']) {
    const { s, t } = cprDone();
    pad(s, 'right_upper_chest');
    pad(s, 'left_lateral_chest');
    startAnalyze(s, t);
    if (when !== 'analyzing') updateSession(s, t + 5000);
    if (when === 'shocking') shock(s, t + 5500);
    const result = when === 'ready' ? press(s, t + 5600) : touch(s, t + 5600);
    assert.equal(result, 'fail', when);
    assert.equal(s.aed.phase, 'idle');
    assert.deepEqual(s.aed.pads, []);
    assert.equal(s.cpr.done, true, 'CPR 不用重做');
  }
});

test('AED：貼片階段按鍵不算碰觸', () => {
  const { s, t } = cprDone();
  assert.equal(touch(s, t), null);
});

// ---------------------------------------------------------------------------
// Web Serial 文字格式
// ---------------------------------------------------------------------------

test('Arduino 序列文字轉成感測器事件', () => {
  assert.deepEqual(parseSerialLine('C\r'), { station: 'cpr', type: 'compression' });
  assert.deepEqual(parseSerialLine('T'), { station: 'aed', type: 'touch' });
  assert.deepEqual(parseSerialLine('P:right_upper_chest'), { station: 'aed', type: 'pad_placed', position: 'right_upper_chest' });
  assert.deepEqual(parseSerialLine('N:pelvis'), { station: 'ultrasound', type: 'scan', position: 'pelvis' });
  assert.equal(parseSerialLine('hello'), null);
});

// ---------------------------------------------------------------------------
// 實作站與遊戲邏輯的連接
// ---------------------------------------------------------------------------

function gameConfig() {
  return makeConfig([
    patient('A', 1, [{ id: 'A12', minute: 12, type: 'critical', description: '心跳停止', trueLevel: 1,
      treatment: { stations: ['cpr_aed'] } }]),
    patient('Z', 2, [{ id: 'Z14', minute: 14, type: 'warning', description: '腹痛加劇', trueLevel: 2,
      treatment: { stations: ['ultrasound'], ultrasoundSite: 'left_upper' } }]),
    patient('B', 2),
    patient('C', 2),
  ], { stationsRequireBed: true });
}

function setup(levels) {
  const c = gameConfig();
  const s = createInitialState(c);
  tick(c, s, 0);
  for (const [id, level] of Object.entries(levels)) submitTriage(c, s, id, level, 1);
  return { c, s };
}

test('實作站只對需要的病人開放', () => {
  const { c, s } = setup({ A: 1, Z: 2, B: 3, C: 3 });
  tick(c, s, 12);
  submitTriage(c, s, 'A', 1, 12.1);
  assert.ok(stationAvailability(c, s, 'A', 'cpr_aed', 12.2).ok);
  assert.match(stationAvailability(c, s, 'A', 'ultrasound', 12.2).reason, /不需要/);
  assert.match(stationAvailability(c, s, 'B', 'cpr_aed', 12.2).reason, /沒有需要處理/);
});

test('急救區實作站只能用在有急救床的病人', () => {
  const { c, s } = setup({ B: 1, C: 2, A: 1, Z: 2 }); // B、C 先拿走兩張床
  tick(c, s, 12);
  submitTriage(c, s, 'A', 1, 12.1);
  assert.match(stationAvailability(c, s, 'A', 'cpr_aed', 12.2).reason, /急救床/);
});

test('超音波：掃描不限次數不算錯；送出對的位置完成，錯的位置算做錯', () => {
  const { c, s } = setup({ A: 3, Z: 2, B: 3, C: 3 });
  tick(c, s, 14);
  submitTriage(c, s, 'Z', 2, 14.1);
  assert.equal(scanUltrasound(c, s, 'Z', 'right_upper', 14.2).fluid, false);
  assert.equal(scanUltrasound(c, s, 'Z', 'left_upper', 14.3).fluid, true);
  let r = runAction(c, s, 14.4, (now, notes) => submitUltrasound(c, s, 'Z', 'pelvis', now, notes));
  assert.equal(r.wrong, true);
  r = runAction(c, s, 14.5, (now, notes) => submitUltrasound(c, s, 'Z', 'left_upper', now, notes));
  assert.equal(r.completed, true);
  assert.equal(s.patients.Z.events[0].status, 'handled');
});

test('CPR＋AED：失敗算做錯一次，成功完成事件', () => {
  const { c, s } = setup({ A: 1, Z: 2, B: 3, C: 3 });
  tick(c, s, 12);
  submitTriage(c, s, 'A', 1, 12.1);
  let r = runAction(c, s, 13, (now, notes) => submitCprAedResult(c, s, 'A', false, now, notes));
  assert.equal(r.wrong, true);
  assert.equal(s.patients.A.events[0].deadlineMin, 13 + (17 - 13) / 2);
  r = runAction(c, s, 14, (now, notes) => submitCprAedResult(c, s, 'A', true, now, notes));
  assert.equal(r.ok, false, '14 分刷新了，要先確認級數');
  submitTriage(c, s, 'A', 1, 14.1);
  r = runAction(c, s, 14.2, (now, notes) => submitCprAedResult(c, s, 'A', true, now, notes));
  assert.equal(r.completed, true);
});

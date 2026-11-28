import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameClock } from '../js/core/clock.js';
import { createInitialState } from '../js/core/game.js';
import { tick, submitTriage, runAction } from '../js/core/engine.js';
import { submitDrug } from '../js/core/treatment.js';
import { configHash, createSave, parseSave } from '../js/core/save.js';
import { buildLogRows, toCsv, buildExportJson } from '../js/core/exportLog.js';
import { checkStoryline } from '../js/core/storylineCheck.js';
import { computeScore } from '../js/core/scoring.js';
import { makeConfig, patient } from './helpers/fixtures.js';

function config() {
  const c = makeConfig([
    patient('A', 1, [
      { id: 'A12', minute: 12, type: 'critical', description: '心跳變慢, "急"', trueLevel: 1, treatment: { drugs: ['Epinephrine-1'] } },
    ], { displayName: '甘迺迪' }),
    patient('B', 2),
  ]);
  c.rules.scoring = {
    triageCorrect: 3, triageWrong: 0, registration: 2, treatmentEnabled: false, treatment: 1, discharge: 4,
    disposition: 2, escalation: -2, earlyDischarge: -3, ignore: -2, death: -8,
  };
  return c;
}

// ---------------------------------------------------------------------------
// 時鐘快轉
// ---------------------------------------------------------------------------

test('時鐘快轉：只能往前，還沒開始不能快轉', () => {
  let t = 0;
  const clock = new GameClock({ now: () => t });
  assert.throws(() => clock.advance(1000));
  clock.start();
  t = 1000;
  clock.advance(60000);
  assert.equal(clock.elapsedMs(), 61000);
  clock.advance(-5000);
  assert.equal(clock.elapsedMs(), 61000);
});

// ---------------------------------------------------------------------------
// 存檔
// ---------------------------------------------------------------------------

test('存檔：存進去再讀出來，時鐘以真實時間接續', () => {
  const c = config();
  let t = 1_000_000;
  const clock = new GameClock({ now: () => t });
  clock.start();
  const s = createInitialState(c);
  t += 5 * 60000;
  tick(c, s, clock.elapsedMinutes());
  submitTriage(c, s, 'A', 1, clock.elapsedMinutes());

  const text = JSON.stringify(createSave(c, clock.toJSON(), s, t));
  t += 2 * 60000; // 當機 2 分鐘
  const parsed = parseSave(c, text);
  assert.ok(parsed.ok);
  const restored = GameClock.fromJSON(parsed.save.clock, { now: () => t });
  assert.equal(restored.elapsedMinutes(), 7);
  assert.deepEqual(parsed.save.state, s);
});

test('存檔：設定檔改過就不自動恢復', () => {
  const c = config();
  const clock = new GameClock();
  clock.start();
  const text = JSON.stringify(createSave(c, clock.toJSON(), createInitialState(c), Date.now()));
  const changed = config();
  changed.patients[0].initialAnswer = 2;
  assert.notEqual(configHash(c), configHash(changed));
  const r = parseSave(changed, text);
  assert.equal(r.ok, false);
  assert.match(r.reason, /設定檔/);
  assert.ok(r.save, '仍然把舊存檔交給管理員決定');
});

test('存檔：沒有存檔、壞掉的存檔、還沒開始的遊戲都不恢復', () => {
  const c = config();
  assert.equal(parseSave(c, null).ok, false);
  assert.equal(parseSave(c, '{壞掉').ok, false);
  const idle = JSON.stringify(createSave(c, new GameClock().toJSON(), createInitialState(c), 0));
  assert.equal(parseSave(c, idle).ok, false);
});

// ---------------------------------------------------------------------------
// 紀錄匯出
// ---------------------------------------------------------------------------

function playedGame() {
  const c = config();
  const s = createInitialState(c);
  tick(c, s, 0);
  submitTriage(c, s, 'A', 1, 1);
  submitTriage(c, s, 'B', 3, 2); // 判錯
  tick(c, s, 12);
  submitTriage(c, s, 'A', 1, 12.5);
  runAction(c, s, 13, (now, notes) => submitDrug(c, s, 'A', 'Aspirin-1', now, notes)); // 錯
  runAction(c, s, 13.5, (now, notes) => submitDrug(c, s, 'A', 'Epinephrine-1', now, notes));
  tick(c, s, 45);
  return { c, s };
}

test('紀錄：每一筆都有時間、病人、動作、輸入、判定、分數變化，累計等於總分', () => {
  const { c, s } = playedGame();
  const rows = buildLogRows(c, s);
  assert.equal(rows.length, s.log.length);
  const triage = rows.find((r) => r.action === '檢傷判級' && r.patient === '病患 B');
  assert.equal(triage.input, '3 級 緊急');
  assert.match(triage.result, /判錯（正確 2 級 危急）/);
  assert.equal(triage.delta, 0);
  const wrongDrug = rows.find((r) => r.action === '給藥' && r.result.endsWith('錯誤'));
  assert.equal(wrongDrug.result, 'aspirin 1：錯誤');
  assert.equal(wrongDrug.input, 'aspirin-1');
  assert.equal(wrongDrug.time, '13:00');
  assert.equal(rows[rows.length - 1].total, computeScore(c, s).total);
});

test('CSV：有 BOM、標題列，含逗號或引號的內容會正確跳脫', () => {
  const { c, s } = playedGame();
  const csv = toCsv(buildLogRows(c, s));
  assert.ok(csv.startsWith('﻿時間,病人,動作,輸入內容,系統判定,分數變化,累計分數\r\n'));
  // 事件名稱「心跳變慢, "急"」只會出現在管理員紀錄裡（eventHandled 的輸入是事件 id）
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, s.log.length + 1);
  assert.ok(toCsv([{ time: '00:01', patient: 'A', action: 'x', input: 'a,"b"', result: '', delta: 0, total: 0 }])
    .includes('"a,""b"""'));
});

test('JSON 匯出包含成績與紀錄', () => {
  const { c, s } = playedGame();
  const json = buildExportJson(c, s, '2026-11-27T10:00:00Z');
  assert.equal(json.ended, true);
  assert.equal(json.score.total, computeScore(c, s).total);
  assert.equal(json.log.length, s.log.length);
});

// ---------------------------------------------------------------------------
// 故事線檢查
// ---------------------------------------------------------------------------

test('故事線檢查：事件間隔太近、超過關卡時間、不在刷新時刻、去向時間太早', () => {
  const c = makeConfig([
    patient('A', 1, [
      { minute: 12, type: 'critical', description: '甲', trueLevel: 1, treatment: { drugs: ['X-1'] } },
      { minute: 16, type: 'stable', description: '乙', trueLevel: 2 }, // 只隔 4 分
      { minute: 41, type: 'critical', description: '丙', trueLevel: 2, treatment: { drugs: ['X-1'] } }, // 41+6 > 45；二級時刻是 14、18…42，41 不在上面
    ], { disposition: { answer: 'ward', earliestMinute: 30 } }),
  ]);
  const results = checkStoryline(c);
  const text = results.map((r) => `${r.level}:${r.message}`).join('\n');
  assert.match(text, /warning:.*只隔 4 分鐘/);
  assert.match(text, /warning:.*「丙」的死亡時限（第 47 分）超過關卡結束/);
  assert.match(text, /info:.*「丙」不在 2 級的刷新時刻上/);
  assert.match(text, /warning:.*去向最早時間（第 30 分）早於最後一個事件（第 41 分）/);
  assert.ok(!/「甲」不在/.test(text), '12 分在一級時刻表上');
  assert.equal(results[0].level, 'warning', '警告排在前面');
});

test('故事線檢查：分支事件兩支都檢查', () => {
  const c = makeConfig([
    patient('K', 4, [
      { id: 'K18', minute: 18, type: 'critical', description: '發作', trueLevel: 3, treatment: { drugs: ['Q-1'] } },
      { id: 'K34', minute: 34, branch: {
        if: { event: 'K18', drugGiven: 'Q' },
        then: { type: 'stable', description: '輕微', trueLevel: 4 },
        else: { type: 'critical', description: '重症', trueLevel: 2, deadlineMinutes: 12, treatment: { drugs: ['A-1'] } },
      } },
    ]),
  ]);
  const text = checkStoryline(c).map((r) => r.message).join('\n');
  assert.match(text, /「重症」（else 分支）的死亡時限/);
  assert.ok(!/「輕微」.*死亡時限/.test(text));
});

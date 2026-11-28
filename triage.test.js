import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { canTriage, nextScheduledRefresh } from '../js/core/triage.js';
import { trueLevelAt } from '../js/core/storyline.js';
import { tick, submitTriage } from '../js/core/engine.js';
import { buildPatientView, visibleVitals } from '../js/core/patientView.js';
import { makeConfig, patient, baseRules } from './helpers/fixtures.js';

/** 3 位病人；A 在第 12 分血壓下降（真實級數變一級），第 30 分有一個秘密事件 */
function config() {
  return makeConfig([
    patient('A', 2, [
      { minute: 12, type: 'stable', description: '血壓下降', vitals: { BP: '80/50' }, trueLevel: 1 },
      { minute: 30, type: 'stable', description: '未來的秘密事件', vitals: { HR: 0 }, trueLevel: 1 },
    ], { initialVisible: ['HR'], initialVitals: { HR: 100, BP: '120/80', SpO2: 98 } }),
    patient('B', 1, [], { initialVisible: ['BP'], initialVitals: { HR: 90, BP: '110/70' } }),
    patient('C', 4),
  ]);
}

function setup() {
  const c = config();
  const s = createInitialState(c);
  tick(c, s, 0);
  return { c, s };
}

// ---------- 刷新時刻表 ----------

test('刷新時刻表：從第 10 分起算，依級數間隔', () => {
  const r = baseRules();
  const cases = [
    [1, 0, 12], [1, 12, 14], [1, 12.5, 14], [1, 13.99, 14],
    [2, 0, 14], [2, 14, 18], [2, 20, 22],
    [3, 0, 16], [3, 16, 22], [3, 23, 28],
    [4, 0, 18], [4, 18, 26], [5, 27, 34],
  ];
  for (const [level, after, expected] of cases) {
    assert.equal(nextScheduledRefresh(r, level, after), expected, `${level} 級、第 ${after} 分之後`);
  }
});

// ---------- 初次檢傷 ----------

test('初次檢傷：前 10 分鐘內每位都可以判，第 10 分前不會刷新', () => {
  const { c, s } = setup();
  assert.ok(submitTriage(c, s, 'B', 1, 0.5).ok);
  assert.ok(submitTriage(c, s, 'A', 2, 9.9).ok);
  assert.equal(s.patients.B.nextRefreshAtMin, 12);
  assert.equal(s.patients.A.nextRefreshAtMin, 14);
  tick(c, s, 11.9);
  assert.equal(s.patients.B.refreshes.length, 0);
});

test('初次檢傷：第 10 分還沒判 → 暫定三級、該次判錯，第 16 分刷新', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  const notes = tick(c, s, 10);
  for (const id of ['A', 'C']) {
    const p = s.patients[id];
    assert.equal(p.judgedLevel, 3);
    assert.equal(p.triageLog[0].kind, 'timeout');
    assert.equal(p.triageLog[0].atMin, 10);
    assert.equal(p.triageLog[0].correct, false);
    assert.equal(p.nextRefreshAtMin, 16);
  }
  assert.equal(notes.filter((n) => n.type === 'initialTimeout').length, 2);
  assert.equal(s.patients.B.triageLog.length, 1);
});

test('初次檢傷：正確答案是 initialAnswer', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  submitTriage(c, s, 'A', 3, 2);
  assert.equal(s.patients.B.triageLog[0].correct, true);
  assert.equal(s.patients.A.triageLog[0].correct, false);
  assert.equal(s.patients.A.triageLog[0].correctLevel, 2);
});

// ---------- 判級鎖定 ----------

test('判級鎖定：初次檢傷不能送兩次', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  const r = submitTriage(c, s, 'B', 2, 2);
  assert.equal(r.ok, false);
  assert.equal(s.patients.B.triageLog.length, 1);
  assert.equal(s.patients.B.judgedLevel, 1);
});

test('判級鎖定：還沒刷新不能改判', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'A', 2, 1);
  const r = submitTriage(c, s, 'A', 1, 13);
  assert.equal(r.ok, false);
  assert.match(r.error, /刷新/);
});

test('級數必須是 1～5', () => {
  const { c, s } = setup();
  assert.equal(submitTriage(c, s, 'B', 0, 1).ok, false);
  assert.equal(submitTriage(c, s, 'B', 6, 1).ok, false);
});

test('死亡、時間到、尚未到院都不能判級', () => {
  const c = config();
  c.patients[2].arrivalMinute = 5;
  const s = createInitialState(c);
  tick(c, s, 0);
  assert.equal(canTriage(c, s, 'C', 3).reason, '病人尚未到院');
  s.patients.A.alive = false;
  assert.equal(submitTriage(c, s, 'A', 1, 1).ok, false);
  assert.equal(canTriage(c, s, 'B', 45).ok, false);
});

// ---------- 刷新 ----------

test('刷新：時間到才刷新，刷新後等待確認、不再排下一次', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  tick(c, s, 11.99);
  assert.equal(s.patients.B.refreshes.length, 0);
  const notes = tick(c, s, 12);
  assert.ok(notes.some((n) => n.type === 'refresh' && n.patientId === 'B'));
  assert.equal(s.patients.B.awaitingConfirm, true);
  assert.equal(s.patients.B.nextRefreshAtMin, null);
  tick(c, s, 30);
  assert.equal(s.patients.B.refreshes.length, 1);
});

test('刷新：確認或改判後，下一次是新級數時刻表上的下一個時刻', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  tick(c, s, 12);
  const r = submitTriage(c, s, 'B', 1, 12.7); // 維持一級
  assert.ok(r.ok);
  assert.equal(r.record.kind, 'refresh');
  assert.equal(s.patients.B.nextRefreshAtMin, 14);
  tick(c, s, 14);
  submitTriage(c, s, 'B', 2, 14.5); // 改判二級 → 18
  assert.equal(s.patients.B.nextRefreshAtMin, 18);
  tick(c, s, 18);
  submitTriage(c, s, 'B', 3, 21); // 改判三級 → 22
  assert.equal(s.patients.B.nextRefreshAtMin, 22);
});

test('刷新：事件排在刷新時刻上時，判對的隊伍當下就看得到', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'A', 1, 1); // 判一級 → 12 刷新，事件也在 12
  tick(c, s, 12);
  assert.deepEqual(s.patients.A.refreshes[0].newEventIndices, [0]);
});

test('刷新：判太輕要等自己級數的時刻才看到', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'A', 4, 1); // 四級：18 才刷新
  tick(c, s, 17.9);
  assert.equal(s.patients.A.revealedCount, 0);
  tick(c, s, 18);
  assert.equal(s.patients.A.revealedCount, 1);
});

test('正確答案：以刷新那一刻的真實級數為準（之後才發生的事件不算）', () => {
  const c = config();
  c.patients[0].storyline[1].minute = 12.5;
  c.patients[0].storyline[1].trueLevel = 5;
  const s = createInitialState(c);
  tick(c, s, 0);
  submitTriage(c, s, 'A', 1, 1);
  tick(c, s, 12); // 那時真實級數 = 1
  const r = submitTriage(c, s, 'A', 1, 13); // 12.5 又變成 5，但參賽者看不到
  assert.equal(r.record.correctLevel, 1);
  assert.equal(r.record.correct, true);
});

test('trueLevelAt', () => {
  const { c, s } = setup();
  tick(c, s, 44);
  assert.equal(trueLevelAt(c, s, 'A', 0), 2);
  assert.equal(trueLevelAt(c, s, 'A', 12), 1);
  assert.equal(trueLevelAt(c, s, 'A', 44), 1);
});

test('時間到之後不再刷新', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'C', 4, 1); // 18、26、34、42
  for (const t of [18, 26, 34, 42]) {
    tick(c, s, t);
    submitTriage(c, s, 'C', 4, t + 0.5);
  }
  tick(c, s, 50); // 下一次是 50，已經結束
  assert.equal(s.patients.C.refreshes.length, 4);
});

// ---------- 病人頁顯示（防洩漏） ----------

test('生命徵象：初次只顯示 initialVisible，刷新後全部顯示並套上事件變化', () => {
  const { c, s } = setup();
  const p = c.patients[0];
  assert.deepEqual(visibleVitals(p, s.patients.A), { HR: 100 });
  submitTriage(c, s, 'A', 3, 1);
  tick(c, s, 16);
  assert.equal(visibleVitals(p, s.patients.A).BP, '80/50');
  assert.equal(visibleVitals(p, s.patients.A).SpO2, 98);
});

test('⚠️ 病人頁資料不能洩漏未刷新事件、真實級數、正確答案', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'A', 2, 1);
  tick(c, s, 14); // 看到 12 分的事件
  submitTriage(c, s, 'A', 4, 14.5); // 判太輕：下次 18、26…
  tick(c, s, 31); // 30 分的事件已發生，但 18 分刷新後一直沒確認，看不到
  const json = JSON.stringify(buildPatientView(c, s, 'A', 31));
  assert.ok(json.includes('血壓下降'));
  for (const secret of ['未來的秘密事件', 'trueLevel', 'correct', 'storyline', 'PWA', '12345']) {
    assert.ok(!json.includes(secret), `病人頁洩漏了「${secret}」`);
  }
  assert.ok(!json.includes('"HR":0'), '病人頁洩漏了未刷新事件的生命徵象');
});

test('病人頁：事件只標示刷新時間，不標示故事線真正發生的時間', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'A', 4, 1);
  tick(c, s, 18);
  assert.deepEqual(buildPatientView(c, s, 'A', 18).events, [{ seenAtMin: 18, description: '血壓下降' }]);
});

test('操作紀錄：每次判級與刷新都有記錄', () => {
  const { c, s } = setup();
  submitTriage(c, s, 'B', 1, 1);
  tick(c, s, 12);
  const actions = s.log.map((l) => `${l.patientId}:${l.action}`);
  assert.ok(actions.includes('B:triage'));
  assert.ok(actions.includes('B:refresh'));
});

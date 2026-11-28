import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { tick, submitTriage, runAction } from '../js/core/engine.js';
import { chooseDisposition, isReadyForDisposition } from '../js/core/disposition.js';
import { submitDrug } from '../js/core/treatment.js';
import { submitAPassword, submitIdLast5 } from '../js/core/registration.js';
import { trueLevelAt } from '../js/core/storyline.js';
import { computeScore, triagePoints, logScoreDelta, isSuccessfulDischarge } from '../js/core/scoring.js';
import { hasBed } from '../js/core/beds.js';
import { buildPatientView } from '../js/core/patientView.js';
import { makeConfig, patient } from './helpers/fixtures.js';

const DISPOSITIONS = [
  { id: 'discharge', name: '出院' }, { id: 'referral', name: '轉診' }, { id: 'ward', name: '轉一般病房' },
  { id: 'icu', name: '轉加護病房' }, { id: 'or', name: '送開刀房' },
];

/**
 * A：一級，12 分危急（Epinephrine），20 分穩定 → 20 分後可送開刀房
 * B：二級，沒有事件 → 30 分後可轉一般病房
 * C：三級，16 分警訊（要給藥，沒有時限）→ 20 分後可出院
 */
function config(scoring = {}) {
  const c = makeConfig([
    patient('A', 1, [
      { id: 'A12', minute: 12, type: 'critical', description: '心跳變慢', trueLevel: 1, treatment: { drugs: ['Epinephrine-1'] } },
      { id: 'A20', minute: 20, type: 'stable', description: '穩定', trueLevel: 2 },
    ], { disposition: { answer: 'or', earliestMinute: 20 } }),
    patient('B', 2, [], { disposition: { answer: 'ward', earliestMinute: 30 }, registration: { aPassword: 'PWB', idLast5: '11111' } }),
    patient('C', 3, [
      { id: 'C16', minute: 16, type: 'warning', description: '腹痛', trueLevel: 2, treatment: { drugs: ['Buscopan-10'] } },
    ], { disposition: { answer: 'discharge', earliestMinute: 20 } }),
  ], { dispositions: DISPOSITIONS });
  c.rules.scoring = {
    triageCorrect: 3, triageWrong: 0, underTriageExtra: 0, overTriageExtra: 0, registration: 2,
    treatmentEnabled: false, treatment: 1, discharge: 4, disposition: 2, escalation: -2,
    earlyDischarge: -3, ignore: -2, death: -8, ...scoring,
  };
  return c;
}

function setup(levels = { A: 1, B: 2, C: 3 }, scoring) {
  const c = config(scoring);
  const s = createInitialState(c);
  tick(c, s, 0);
  for (const [id, level] of Object.entries(levels)) submitTriage(c, s, id, level, 1);
  return { c, s };
}

/** 推進到 at 分，每個刷新時刻都維持原級數確認 */
function confirmAll(c, s, at) {
  for (let t = 10; t <= at; t += 2) {
    tick(c, s, t);
    for (const [id, p] of Object.entries(s.patients)) {
      if (p.awaitingConfirm && p.alive && !p.left) submitTriage(c, s, id, p.judgedLevel, t);
    }
  }
}

const dispo = (c, s, id, choice, at) => runAction(c, s, at, (now, notes) => chooseDisposition(c, s, id, choice, now, notes));
const drug = (c, s, id, input, at) => runAction(c, s, at, (now, notes) => submitDrug(c, s, id, input, now, notes));

// ---------------------------------------------------------------------------
// 去向
// ---------------------------------------------------------------------------

test('去向：還沒到最早時間就轉出 → 回診、扣分、真實級數升一級、要重新檢傷', () => {
  const { c, s } = setup();
  confirmAll(c, s, 6);
  const r = dispo(c, s, 'B', 'ward', 6);
  assert.equal(r.outcome, 'returned');
  assert.equal(s.patients.B.left, null);
  assert.deepEqual(s.patients.B.returns, [6]);
  assert.equal(trueLevelAt(c, s, 'B', 6), 1);
  assert.equal(s.patients.B.awaitingConfirm, true);
  assert.ok(r.notes.some((n) => n.type === 'patientReturned'));
  assert.equal(s.log.filter((l) => l.action === 'earlyDischarge').length, 1);
});

test('去向：太早轉出任何去向都算回診（避免提早送走病人來躲死亡）', () => {
  const { c, s } = setup();
  const r = dispo(c, s, 'A', 'or', 2);
  assert.equal(r.outcome, 'returned');
  assert.equal(s.patients.A.left, null);
});

test('去向：有未處理的狀況（包含警訊）時不算穩定', () => {
  const { c, s } = setup();
  confirmAll(c, s, 22);
  assert.equal(isReadyForDisposition(c, s, 'C', 22), false); // 16 分的警訊還沒處理
  drug(c, s, 'C', 'Buscopan-10', 22.5);
  assert.equal(isReadyForDisposition(c, s, 'C', 22.5), true);
});

test('去向：穩定後選對 → 離開急診、釋放急救床、之後不再刷新也不能作答', () => {
  const { c, s } = setup();
  confirmAll(c, s, 12);
  drug(c, s, 'A', 'Epinephrine-1', 12.5);
  confirmAll(c, s, 20);
  assert.ok(hasBed(s, 'A'));
  const r = dispo(c, s, 'A', 'or', 20.5);
  assert.equal(r.outcome, 'left');
  assert.deepEqual(s.patients.A.left, { atMin: 20.5, choice: 'or', correct: true });
  assert.equal(hasBed(s, 'A'), false);
  const refreshes = s.patients.A.refreshes.length;
  tick(c, s, 30);
  assert.equal(s.patients.A.refreshes.length, refreshes);
  assert.equal(submitTriage(c, s, 'A', 1, 30).ok, false);
  assert.match(dispo(c, s, 'A', 'or', 30).error, /離開/);
  assert.equal(buildPatientView(c, s, 'A', 30).left.choiceName, '送開刀房');
});

test('去向：穩定後選錯 → 一樣離開急診，但不給分', () => {
  const { c, s } = setup();
  confirmAll(c, s, 30);
  const r = dispo(c, s, 'B', 'discharge', 30.5);
  assert.equal(r.outcome, 'left');
  assert.equal(s.patients.B.left.correct, false);
});

test('去向：刷新後要先確認級數才能選', () => {
  const { c, s } = setup();
  tick(c, s, 14); // B：二級 14 分刷新，還沒確認
  assert.match(dispo(c, s, 'B', 'ward', 14).error, /檢傷/);
});

test('⚠️ 病人頁不透露正確去向或病人是否已穩定', () => {
  const { c, s } = setup();
  confirmAll(c, s, 30);
  const json = JSON.stringify(buildPatientView(c, s, 'B', 30).disposition);
  assert.ok(!json.includes('earliest'));
  assert.ok(!json.includes('answer'));
  assert.ok(!json.includes('ready'));
});

// ---------------------------------------------------------------------------
// 計分
// ---------------------------------------------------------------------------

test('判級分數：判對給分；判太輕／太重可另外加減', () => {
  const sc = { triageCorrect: 3, triageWrong: 0, underTriageExtra: -1, overTriageExtra: 0 };
  assert.equal(triagePoints(sc, { kind: 'initial', correct: true, level: 2, correctLevel: 2 }), 3);
  assert.equal(triagePoints(sc, { kind: 'initial', correct: false, level: 4, correctLevel: 2 }), -1);
  assert.equal(triagePoints(sc, { kind: 'initial', correct: false, level: 1, correctLevel: 2 }), 0);
  assert.equal(triagePoints(sc, { kind: 'timeout', correct: false, level: 3, correctLevel: 3 }), 0);
});

test('完整一場：各項分數與總分', () => {
  const { c, s } = setup();
  // 掛號 B（得分）；其他人第 28 分強制掛號（不給分）
  submitAPassword(c, s, 'B', 'PWB', 2);
  submitIdLast5(c, s, 'B', '11111', 3);
  confirmAll(c, s, 12);
  // A：12 分危急，15 分才給藥（14.9 前沒給 → 15 升級扣分）
  confirmAll(c, s, 16);
  drug(c, s, 'A', 'Epinephrine-1', 16.5);
  // C：16 分警訊，給藥
  drug(c, s, 'C', 'Buscopan-10', 16.6);
  confirmAll(c, s, 30);
  dispo(c, s, 'A', 'or', 30.1); // 對
  dispo(c, s, 'B', 'discharge', 30.2); // 錯
  tick(c, s, 45);

  const score = computeScore(c, s);
  const triageCorrect = Object.values(s.patients).flatMap((p) => p.triageLog).filter((r) => r.correct).length;
  assert.equal(score.items.triage.points, triageCorrect * 3);
  assert.equal(score.items.registration.points, 2);
  assert.equal(score.items.escalation.count, 1);
  assert.equal(score.items.escalation.points, -2);
  assert.equal(score.items.disposition.points, 2);
  assert.equal(score.items.discharge.count, 3); // 三位都存活、事件都處理了
  assert.equal(score.items.death.count, 0);
  assert.equal(score.items.treatment.points, 0, '治療分數預設關閉');
  const sum = Object.values(score.items).reduce((a, i) => a + i.points, 0);
  assert.equal(score.total, sum);
  assert.equal(score.patients.find((p) => p.id === 'A').disposition.correct, true);
  assert.equal(score.patients.find((p) => p.id === 'B').disposition.chosen, '出院');
});

test('死亡、未理會、回診都會扣分；死亡的病人不算成功出院', () => {
  const { c, s } = setup();
  dispo(c, s, 'C', 'discharge', 2); // 回診 −3
  tick(c, s, 45); // A：12 分事件沒人處理 → 死亡；12 分刷新沒確認 → 15 分未理會
  const score = computeScore(c, s);
  assert.equal(score.items.death.points, -8);
  assert.equal(score.items.ignore.points, -2);
  assert.equal(score.items.earlyDischarge.points, -3);
  const a = score.patients.find((p) => p.id === 'A');
  assert.equal(a.discharged, false);
  assert.match(a.deathReason, /心跳變慢/);
});

test('治療分數開關打開時，每個處理完成的事件加分', () => {
  const { c, s } = setup(undefined, { treatmentEnabled: true, treatment: 1 });
  confirmAll(c, s, 12);
  drug(c, s, 'A', 'Epinephrine-1', 12.5);
  tick(c, s, 45);
  assert.equal(computeScore(c, s).items.treatment.points, 1);
});

test('成功出院：有未處理的警訊就不算', () => {
  const { c, s } = setup();
  confirmAll(c, s, 44);
  tick(c, s, 45);
  assert.equal(isSuccessfulDischarge(s.patients.C), false);
});

test('遊戲還沒結束時不計成功出院分數', () => {
  const { c, s } = setup();
  assert.equal(computeScore(c, s).items.discharge.count, 0);
});

test('操作紀錄的分數變化：加總後等於總分', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'B', 'PWB', 2);
  submitIdLast5(c, s, 'B', '11111', 3);
  confirmAll(c, s, 30);
  dispo(c, s, 'B', 'ward', 30.5);
  tick(c, s, 45);
  const sum = s.log.reduce((a, entry) => a + logScoreDelta(c, s, entry), 0);
  assert.equal(sum, computeScore(c, s).total);
});

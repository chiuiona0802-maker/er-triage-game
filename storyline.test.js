import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { tick, submitTriage } from '../js/core/engine.js';
import { markEventHandled, openEventIndices, trueLevelAt } from '../js/core/storyline.js';
import { hasBed } from '../js/core/beds.js';
import { buildPatientView } from '../js/core/patientView.js';
import { buildDashboardView } from '../js/core/dashboardView.js';
import { makeConfig, patient } from './helpers/fixtures.js';

/**
 * A：第 12 分心跳停止（CPR＋AED＋藥）→ 15 升級、17 死亡
 * B：第 14 分感染（給藥）→ 17 升級、20 死亡；第 22 分退燒（穩定，三級）
 * C：第 22 分腹痛（警訊，超音波）→ 沒有時限
 * D：第 18 分瘧疾（給藥）；第 34 分分支：有給 Quinine → 輕微四級，沒給 → 重症二級
 */
function config() {
  return makeConfig([
    patient('A', 1, [
      { id: 'A12', minute: 12, type: 'critical', description: '心跳停止', trueLevel: 1,
        treatment: { stations: ['cpr_aed'], drugs: ['Epinephrine-1'] } },
    ]),
    patient('B', 2, [
      { id: 'B14', minute: 14, type: 'critical', description: '感染', trueLevel: 2, treatment: { drugs: ['Penicillin-2'] } },
      { id: 'B22', minute: 22, type: 'stable', description: '退燒', trueLevel: 3 },
    ]),
    patient('C', 3, [
      { id: 'C22', minute: 22, type: 'warning', description: '腹痛加劇', trueLevel: 2,
        treatment: { stations: ['ultrasound'], ultrasoundSite: 'left_upper' } },
    ]),
    patient('D', 4, [
      { id: 'D18', minute: 18, type: 'critical', description: '瘧疾發作', trueLevel: 3, treatment: { drugs: ['Quinine-600'] } },
      { id: 'D34', minute: 34, branch: {
        if: { event: 'D18', drugGiven: 'Quinine' },
        then: { type: 'critical', description: '第二次發作（輕微）', trueLevel: 4, treatment: { drugs: ['Quinine-600'] } },
        else: { type: 'critical', description: '第二次發作（重症）', trueLevel: 2, treatment: { drugs: ['Artesunate-120'] } },
      } },
    ]),
  ]);
}

/** 開局：四位都在第 1 分完成初次檢傷（預設都判對） */
function setup(levels = { A: 1, B: 2, C: 3, D: 4 }, mutate = () => {}) {
  const c = config();
  mutate(c);
  const s = createInitialState(c);
  tick(c, s, 0);
  for (const [id, level] of Object.entries(levels)) submitTriage(c, s, id, level, 1);
  return { c, s };
}

/** 模擬第 5 階段：對事件給了某藥 */
function giveDrug(s, id, index, input, atMin) {
  s.patients[id].events[index].given.drugs.push({ input, atMin });
}

// ---------- 事件發生 ----------

test('事件發生：危急有時限、警訊沒有時限、穩定不用處理', () => {
  const { c, s } = setup();
  assert.equal(s.patients.A.events[0].status, 'future');
  tick(c, s, 12.5);
  const a = s.patients.A.events[0];
  assert.equal(a.status, 'open');
  assert.equal(a.deadlineMin, 17); // CPR 事件 5 分鐘
  assert.equal(a.escalateAtMin, 15);
  tick(c, s, 22);
  const b = s.patients.B.events[0];
  assert.equal(b.deadlineMin, 20); // 預設 6 分鐘
  assert.equal(s.patients.B.events[1].status, 'none');
  const cEv = s.patients.C.events[0];
  assert.equal(cEv.status, 'open');
  assert.equal(cEv.deadlineMin, null);
  assert.equal(cEv.escalateAtMin, null);
});

test('事件發生不會產生給畫面的通知（避免洩漏）', () => {
  const { c, s } = setup({ A: 5, B: 5, C: 5, D: 5 });
  const notes = tick(c, s, 13);
  assert.equal(notes.length, 0);
});

test('每個事件可以個別覆寫時限', () => {
  const { c, s } = setup(undefined, (cfg) => {
    cfg.patients[1].storyline[0].deadlineMinutes = 4;
    cfg.patients[1].storyline[0].escalateMinutes = 1;
  });
  tick(c, s, 14);
  assert.equal(s.patients.B.events[0].deadlineMin, 18);
  assert.equal(s.patients.B.events[0].escalateAtMin, 15);
});

// ---------- 死亡 ----------

test('死亡：CPR 事件 5 分鐘、一般危急事件 6 分鐘，在確切時間死亡', () => {
  const { c, s } = setup();
  tick(c, s, 16.9);
  assert.equal(s.patients.A.alive, true);
  const notes = tick(c, s, 25);
  assert.equal(s.patients.A.diedAtMin, 17);
  assert.equal(s.patients.B.diedAtMin, 20);
  assert.deepEqual(s.patients.A.deathCause, { type: 'missed', eventIndex: 0 });
  assert.ok(notes.some((n) => n.type === 'death' && n.patientId === 'A'));
});

test('死亡：時限從事件真正發生算起，就算參賽者還沒看到（判太輕）', () => {
  const { c, s } = setup({ A: 5, B: 2, C: 3, D: 4 }); // A 判五級，18 才刷新
  tick(c, s, 17.5);
  assert.equal(s.patients.A.alive, false);
  assert.equal(s.patients.A.revealedCount, 0);
});

test('死亡：事件處理完成就不會死', () => {
  const { c, s } = setup();
  tick(c, s, 13);
  assert.deepEqual(openEventIndices(s, 'A'), [0]);
  assert.ok(markEventHandled(s, 'A', 0, 13));
  tick(c, s, 44);
  assert.equal(s.patients.A.alive, true);
});

test('死亡後：不再刷新、不能判級、釋放病床', () => {
  const { c, s } = setup();
  assert.ok(hasBed(s, 'A'));
  tick(c, s, 17);
  assert.equal(hasBed(s, 'A'), false);
  const n = s.patients.A.refreshes.length;
  tick(c, s, 30);
  assert.equal(s.patients.A.refreshes.length, n);
  assert.equal(submitTriage(c, s, 'A', 1, 30).ok, false);
});

test('死亡優先：同一刻要死亡又要刷新，先死亡、不刷新', () => {
  const { c, s } = setup({ A: 1, B: 1, C: 3, D: 4 });
  // B：一級 12、14 刷新；14 分事件 → 20 死亡；20 也是一級的刷新時刻
  tick(c, s, 14);
  submitTriage(c, s, 'B', 4, 14.5); // 改判四級 → 18 刷新
  tick(c, s, 18);
  submitTriage(c, s, 'B', 1, 19); // 改判一級 → 20 刷新
  tick(c, s, 21);
  assert.equal(s.patients.B.diedAtMin, 20);
  assert.ok(s.patients.B.refreshes.every((r) => r.atMin < 20));
});

test('45 分鐘到：還沒處理完的危急事件 → 死亡；警訊事件不會死', () => {
  const { c, s } = setup(undefined, (cfg) => {
    cfg.patients[1].storyline[0].minute = 42; // B 的危急事件延到 42 分
    cfg.patients[1].storyline[1].minute = 43;
  });
  for (const id of ['A', 'D']) {
    tick(c, s, 13);
    markEventHandled(s, id, 0, 13);
  }
  tick(c, s, 19);
  markEventHandled(s, 'D', 0, 19);
  giveDrug(s, 'D', 0, 'Quinine-600', 19);
  tick(c, s, 34);
  markEventHandled(s, 'D', 1, 35);
  const notes = tick(c, s, 46);
  assert.equal(s.ended, true);
  assert.equal(s.patients.B.alive, false);
  assert.equal(s.patients.B.diedAtMin, 45);
  assert.equal(s.patients.B.deathCause.type, 'timeUp');
  assert.equal(s.patients.C.alive, true); // 警訊事件沒做，但不會死
  assert.equal(s.patients.C.events[0].status, 'open');
  assert.ok(notes.some((n) => n.type === 'gameEnd'));
});

// ---------- 升一級 ----------

test('升一級：給藥／器材 3 分鐘沒完成，真實級數升一級並記錄扣分', () => {
  const { c, s } = setup();
  tick(c, s, 16.9);
  assert.equal(trueLevelAt(c, s, 'B', 16.9), 2);
  tick(c, s, 17);
  assert.equal(s.patients.B.events[0].escalatedAtMin, 17);
  assert.equal(trueLevelAt(c, s, 'B', 17), 1);
  assert.equal(s.log.filter((l) => l.action === 'escalation' && l.patientId === 'B').length, 1);
});

test('升一級：3 分鐘內完成就不會升級；之後的事件照樣設定級數', () => {
  const { c, s } = setup();
  tick(c, s, 16);
  markEventHandled(s, 'B', 0, 16);
  tick(c, s, 23);
  assert.equal(s.patients.B.events[0].escalatedAtMin, null);
  assert.equal(trueLevelAt(c, s, 'B', 23), 3);
});

test('升一級後被後面的事件覆蓋', () => {
  const { c, s } = setup();
  tick(c, s, 18);
  markEventHandled(s, 'B', 0, 18); // 17 已升級，18 才完成
  tick(c, s, 23);
  assert.equal(trueLevelAt(c, s, 'B', 18), 1);
  assert.equal(trueLevelAt(c, s, 'B', 23), 3); // 22 分退燒設定為三級
});

test('升一級：只有 CPR 的事件不會升級', () => {
  const { c, s } = setup(undefined, (cfg) => {
    cfg.patients[0].storyline[0].treatment = { stations: ['cpr_aed'] };
  });
  tick(c, s, 16);
  assert.equal(s.patients.A.events[0].escalateAtMin, null);
});

test('升一級：一級病人升級後還是一級', () => {
  const { c, s } = setup();
  tick(c, s, 15);
  assert.equal(s.patients.A.events[0].escalatedAtMin, 15);
  assert.equal(trueLevelAt(c, s, 'A', 15), 1);
});

test('⚠️ 升一級不會通知畫面', () => {
  const { c, s } = setup();
  const notes = tick(c, s, 17);
  assert.ok(!notes.some((n) => n.type === 'escalation'));
  const json = JSON.stringify(buildPatientView(c, s, 'B', 17));
  assert.ok(!json.includes('escalat'));
});

// ---------- 分支事件 ----------

test('分支：前面有給 Quinine → 走輕微分支，畫面顯示輕微分支的內容', () => {
  const { c, s } = setup(); // D 判四級：18 刷新
  tick(c, s, 18);
  giveDrug(s, 'D', 0, 'quinine-600', 19);
  markEventHandled(s, 'D', 0, 19);
  submitTriage(c, s, 'D', 3, 19); // 三級 → 22
  tick(c, s, 22);
  submitTriage(c, s, 'D', 4, 22.5); // 四級 → 26
  tick(c, s, 26);
  submitTriage(c, s, 'D', 4, 26.5); // → 34
  tick(c, s, 34);
  assert.equal(s.patients.D.events[1].variant, 'then');
  assert.equal(trueLevelAt(c, s, 'D', 34), 4);
  const v = buildPatientView(c, s, 'D', 34);
  assert.ok(v.events.some((e) => e.description === '第二次發作（輕微）'));
  assert.ok(!JSON.stringify(v).includes('重症'));
});

test('分支：沒給 Quinine → 走重症分支', () => {
  const { c, s } = setup();
  tick(c, s, 19);
  markEventHandled(s, 'D', 0, 19); // 處理了，但沒有給 Quinine
  tick(c, s, 34);
  assert.equal(s.patients.D.events[1].variant, 'else');
  assert.equal(trueLevelAt(c, s, 'D', 34), 2);
  assert.equal(s.patients.D.events[1].deadlineMin, 40);
});

// ---------- 未理會扣分 ----------

const penalties = (s, id) => s.log.filter((l) => l.action === 'ignorePenalty' && l.patientId === id);

test('未理會：刷新顯示新狀況後 3 分鐘沒回應，扣一次分', () => {
  const { c, s } = setup();
  tick(c, s, 14.9); // A 一級：12 刷新看到心跳停止
  assert.equal(penalties(s, 'A').length, 0);
  tick(c, s, 15);
  assert.equal(penalties(s, 'A').length, 1);
  assert.equal(penalties(s, 'A')[0].atMin, 15);
  tick(c, s, 16.5);
  assert.equal(penalties(s, 'A').length, 1);
});

test('未理會：3 分鐘內有回應就不扣', () => {
  const { c, s } = setup();
  tick(c, s, 12);
  submitTriage(c, s, 'A', 1, 13);
  markEventHandled(s, 'A', 0, 13);
  tick(c, s, 30);
  assert.equal(penalties(s, 'A').length, 0);
});

test('未理會：沒有新狀況的刷新不扣分', () => {
  const { c, s } = setup({ A: 1, B: 2, C: 1, D: 4 });
  tick(c, s, 20); // C 判一級：12 刷新，沒有事件，一直沒確認
  assert.equal(s.patients.C.awaitingConfirm, true);
  assert.equal(penalties(s, 'C').length, 0);
});

// ---------- 急救床 ----------

test('急救床：前兩位判一、二級拿到床，第三位顯示急救床已滿', () => {
  const c = config();
  const s = createInitialState(c);
  tick(c, s, 0);
  let r = submitTriage(c, s, 'A', 2, 1);
  assert.ok(r.notes.some((n) => n.type === 'bedAssigned'));
  submitTriage(c, s, 'B', 2, 1);
  r = submitTriage(c, s, 'C', 1, 1);
  assert.ok(r.ok, '床滿時判級照樣接受');
  assert.ok(r.notes.some((n) => n.type === 'bedFull' && n.patientId === 'C'));
  assert.deepEqual(s.beds, ['A', 'B']);
  assert.equal(buildDashboardView(c, s, 1, 'running').beds.overflow, true);
  assert.equal(buildPatientView(c, s, 'C', 1).noBed, true);
});

test('急救床：改判三級以下釋放，空床不會自動補位，要再判一次才拿到', () => {
  const c = config();
  const s = createInitialState(c);
  tick(c, s, 0);
  for (const id of ['A', 'B', 'C']) submitTriage(c, s, id, 1, 1);
  tick(c, s, 12);
  submitTriage(c, s, 'A', 3, 12.2);
  assert.deepEqual(s.beds, [null, 'B']);
  assert.equal(hasBed(s, 'C'), false);
  submitTriage(c, s, 'C', 1, 12.3);
  assert.deepEqual(s.beds, ['C', 'B']);
});

test('急救床：初次檢傷超時暫定三級不佔床', () => {
  const c = config();
  const s = createInitialState(c);
  tick(c, s, 10);
  assert.deepEqual(s.beds, [null, null]);
});

// ---------- 防洩漏、一致性 ----------

test('⚠️ 死亡顯示在畫面上，但不顯示死因與事件時限', () => {
  const { c, s } = setup({ A: 5, B: 2, C: 3, D: 4 });
  tick(c, s, 17.5);
  const pv = JSON.stringify(buildPatientView(c, s, 'A', 17.5));
  const dv = JSON.stringify(buildDashboardView(c, s, 17.5, 'running'));
  for (const json of [pv, dv]) {
    for (const secret of ['心跳停止', 'deadline', 'deathCause', 'missed', 'Epinephrine']) {
      assert.ok(!json.includes(secret), `洩漏了「${secret}」`);
    }
  }
  assert.equal(buildPatientView(c, s, 'A', 17.5).diedAtMin, 17);
});

test('時間一次跳到結束，結果和一步一步跑一樣', () => {
  const a = setup();
  const b = setup();
  tick(a.c, a.s, 50);
  for (let t = 1; t <= 50; t += 0.37) tick(b.c, b.s, t);
  tick(b.c, b.s, 50);
  assert.deepEqual(a.s, b.s);
});

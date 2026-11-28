import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardView, formatMs } from '../js/core/dashboardView.js';
import { createInitialState, countEquipment } from '../js/core/game.js';
import { baseRules } from './helpers/fixtures.js';

function config() {
  return {
    rules: baseRules(),
    equipment: { 'IV-1': '點滴', 'IV-2': '點滴', 'OX-1': '氧氣面罩' },
    patients: [
      {
        id: 'P01', displayName: '病患 A', arrivalMinute: 0, chiefComplaint: '胸痛',
        initialAnswer: 1, registration: { aPassword: 'SECRET-A', idLast5: '11111' },
        storyline: [{ minute: 10, description: '秘密事件', trueLevel: 1 }],
      },
      {
        id: 'P02', displayName: '病患 B', arrivalMinute: 5, chiefComplaint: '腹痛',
        initialAnswer: 3, registration: { aPassword: 'SECRET-B', idLast5: '22222' }, storyline: [],
      },
      {
        id: 'P03', displayName: '病患 C', arrivalMinute: 0, chiefComplaint: '頭痛',
        initialAnswer: 2, registration: { aPassword: 'SECRET-C', idLast5: '33333' }, storyline: [],
      },
    ],
  };
}

test('剩餘時間依遊戲時鐘計算，最低是 0', () => {
  const c = config();
  const s = createInitialState(c);
  assert.equal(buildDashboardView(c, s, 0, 'running').remainingMs, 45 * 60000);
  assert.equal(buildDashboardView(c, s, 44.5, 'running').remainingMs, 30000);
  const end = buildDashboardView(c, s, 50, 'running');
  assert.equal(end.remainingMs, 0);
  assert.equal(end.timeUp, true);
});

test('還沒到院的病人不顯示主訴', () => {
  const c = config();
  const s = createInitialState(c);
  s.started = true;
  const v = buildDashboardView(c, s, 1, 'running');
  assert.equal(v.cards[1].arrived, false);
  assert.equal(v.cards[1].chiefComplaint, null);
  assert.equal(v.cards[0].chiefComplaint, '胸痛');
});

test('急救床：顯示床上的病人；判一、二級沒床的標示已滿', () => {
  const c = config();
  const s = createInitialState(c);
  s.patients.P01.judgedLevel = 1;
  s.patients.P02.judgedLevel = 2;
  s.beds = ['P01', 'P02'];
  let v = buildDashboardView(c, s, 10, 'running');
  assert.deepEqual(v.beds, { total: 2, used: 2, overflow: false, occupants: ['病患 A', '病患 B'] });

  s.patients.P03.judgedLevel = 2; // 第三位判二級，沒有床
  v = buildDashboardView(c, s, 10, 'running');
  assert.equal(v.beds.overflow, true);
  assert.equal(v.cards[2].noBed, true);
  assert.equal(v.cards[0].hasBed, true);
});

test('器材剩餘數量扣掉已使用的序號', () => {
  const c = config();
  assert.deepEqual(countEquipment(c.equipment, ['IV-1']), {
    點滴: { total: 2, remaining: 1 },
    氧氣面罩: { total: 1, remaining: 1 },
  });
});

test('⚠️ 顯示資料不能包含密碼、答案、故事線', () => {
  const c = config();
  const v = buildDashboardView(c, createInitialState(c), 20, 'running');
  const json = JSON.stringify(v);
  for (const secret of ['SECRET', '11111', '秘密事件', 'trueLevel', 'initialAnswer', 'storyline']) {
    assert.ok(!json.includes(secret), `顯示資料洩漏了「${secret}」`);
  }
});

test('formatMs', () => {
  assert.equal(formatMs(0), '00:00');
  assert.equal(formatMs(61_000), '01:01');
  assert.equal(formatMs(45 * 60000), '45:00');
  assert.equal(formatMs(500), '00:01'); // 不足 1 秒進位，避免還沒到就顯示 00:00
});

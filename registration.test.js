import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { tick } from '../js/core/engine.js';
import {
  normalizeCode, abScore, submitAPassword, submitIdLast5, useAbHint, isRecordUnlocked,
} from '../js/core/registration.js';
import { buildPatientView, buildRegistrationView } from '../js/core/patientView.js';
import { makeConfig, patient } from './helpers/fixtures.js';

const COOLDOWN = 10 / 60; // 10 秒（遊戲分鐘）

function setup() {
  const c = makeConfig([
    patient('A', 1, [], { registration: { aPassword: '1963', idLast5: '52917' }, medicalRecord: { 過敏史: '盤尼西林過敏' } }),
    patient('B', 2, [], { registration: { aPassword: 'ab12', idLast5: '30486' }, medicalRecord: '蠶豆症' }),
    patient('C', 3, [], { registration: { aPassword: '1928', idLast5: '74105' } }),
  ]);
  const s = createInitialState(c);
  tick(c, s, 0);
  return { c, s };
}

// ---------- 工具函式 ----------

test('normalizeCode：去空白、全形轉半形、英文轉大寫', () => {
  assert.equal(normalizeCode(' １９６３ '), '1963');
  assert.equal(normalizeCode('a b１２'), 'AB12');
});

test('abScore：A＝數字位置都對，B＝數字對位置錯', () => {
  assert.deepEqual(abScore('12345', '12345'), { a: 5, b: 0 });
  assert.deepEqual(abScore('12345', '54321'), { a: 1, b: 4 });
  assert.deepEqual(abScore('12345', '67890'), { a: 0, b: 0 });
  assert.deepEqual(abScore('11223', '12312'), { a: 1, b: 4 });
  assert.deepEqual(abScore('00000', '01234'), { a: 1, b: 0 }); // 重複數字只算一次
});

// ---------- A 線 ----------

test('解鎖視窗：先選病人，密碼正確就打開他的掛號視窗（不分大小寫、全形）', () => {
  const { c, s } = setup();
  const r = submitAPassword(c, s, 'B', 'ＡＢ12', 1);
  assert.ok(r.ok);
  assert.equal(s.patients.B.registration, 'windowOpen');
  assert.equal(isRecordUnlocked(s.patients.B), false);
});

test('解鎖視窗：別的病人的密碼也算錯', () => {
  const { c, s } = setup();
  const r = submitAPassword(c, s, 'A', '1928', 1);
  assert.equal(r.ok, false);
  assert.equal(r.cooldown, true);
  assert.equal(s.patients.A.registration, 'none');
  assert.equal(s.patients.C.registration, 'none');
});

test('解鎖視窗：沒選病人不能輸入', () => {
  const { c, s } = setup();
  assert.match(submitAPassword(c, s, null, '1963', 1).error, /選擇/);
});

test('A 線：密碼錯誤 → 不扣分、冷卻 10 秒，冷卻中連正確密碼也不能輸入', () => {
  const { c, s } = setup();
  const r = submitAPassword(c, s, 'A', '0000', 1);
  assert.equal(r.ok, false);
  assert.equal(r.cooldown, true);
  assert.equal(submitAPassword(c, s, 'A', '1963', 1 + COOLDOWN / 2).ok, false);
  assert.ok(submitAPassword(c, s, 'A', '1963', 1 + COOLDOWN).ok);
});

test('A 線：已掛號或已死亡的病人不能再開視窗', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  submitIdLast5(c, s, 'A', '52917', 2);
  assert.match(submitAPassword(c, s, 'A', '1963', 3).error, /已經掛號/);
  s.patients.C.alive = false;
  assert.match(submitAPassword(c, s, 'C', '1928', 3).error, /死亡/);
});

// ---------- B 線 ----------

test('B 線：沒開掛號視窗不能輸入', () => {
  const { c, s } = setup();
  const r = submitIdLast5(c, s, 'A', '52917', 1);
  assert.equal(r.ok, false);
  assert.match(r.error, /解鎖視窗/);
});

test('B 線：正確 → 掛號成功、解鎖病歷、記錄得分', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  assert.equal(buildPatientView(c, s, 'A', 1).medicalRecord, null);
  assert.ok(submitIdLast5(c, s, 'A', ' 52917', 2).ok);
  assert.equal(s.patients.A.registration, 'registered');
  assert.deepEqual(buildPatientView(c, s, 'A', 2).medicalRecord, [{ title: '過敏史', text: '盤尼西林過敏' }]);
  const log = s.log.find((l) => l.action === 'regB' && l.result.ok);
  assert.equal(log.result.scored, true);
});

test('B 線：錯誤 → 冷卻 10 秒（和 A 線分開計算）', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  const r = submitIdLast5(c, s, 'A', '11111', 1);
  assert.equal(r.cooldown, true);
  assert.equal(submitIdLast5(c, s, 'A', '52917', 1.05).ok, false);
  assert.ok(submitAPassword(c, s, 'C', '1928', 1.05).ok, '解鎖視窗不受歷史病例冷卻影響');
  assert.ok(submitIdLast5(c, s, 'A', '52917', 1 + COOLDOWN).ok);
});

test('B 線：格式不對不算錯、不冷卻', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  const r = submitIdLast5(c, s, 'A', '123', 1);
  assert.equal(r.ok, false);
  assert.ok(!r.cooldown);
  assert.ok(submitIdLast5(c, s, 'A', '52917', 1).ok);
});

// ---------- 幾 A 幾 B ----------

test('幾 A 幾 B：全隊共用 2 次，用完就停用', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  submitAPassword(c, s, 'B', 'AB12', 1);
  let r = useAbHint(c, s, 'A', '52971', 2);
  assert.deepEqual([r.a, r.b, r.hintsLeft], [3, 2, 1]);
  r = useAbHint(c, s, 'B', '30486', 2);
  assert.deepEqual([r.a, r.b, r.hintsLeft], [5, 0, 0]);
  assert.equal(s.patients.B.registration, 'windowOpen', '提示猜中也不會自動掛號');
  r = useAbHint(c, s, 'A', '12345', 3);
  assert.equal(r.ok, false);
  assert.match(r.error, /用完/);
});

test('幾 A 幾 B：沒開視窗或格式不對都不會用掉次數', () => {
  const { c, s } = setup();
  assert.equal(useAbHint(c, s, 'A', '12345', 1).ok, false);
  submitAPassword(c, s, 'A', '1963', 1);
  assert.equal(useAbHint(c, s, 'A', '12', 1).ok, false);
  assert.equal(s.reg.abHintsLeft, 2);
});

// ---------- 強制掛號 ----------

test('強制掛號：第 28 分所有未掛號的病人解鎖病歷，但不給分', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  submitIdLast5(c, s, 'A', '52917', 2);
  submitAPassword(c, s, 'B', 'AB12', 3); // B 開了視窗但沒輸入末 5 碼
  tick(c, s, 27.9);
  assert.equal(s.patients.B.registration, 'windowOpen');
  const notes = tick(c, s, 28);
  assert.ok(notes.some((n) => n.type === 'forceRegistration'));
  assert.equal(s.patients.A.registration, 'registered');
  assert.equal(s.patients.B.registration, 'forced');
  assert.equal(s.patients.C.registration, 'forced');
  assert.ok(isRecordUnlocked(s.patients.C));
  assert.equal(s.log.filter((l) => l.action === 'regB' && l.result.scored).length, 1);
  assert.equal(submitIdLast5(c, s, 'B', '30486', 29).ok, false);
});

test('時間到之後不能掛號', () => {
  const { c, s } = setup();
  tick(c, s, 45);
  assert.equal(submitAPassword(c, s, 'A', '1963', 45).ok, false);
});

// ---------- 防洩漏 ----------

test('⚠️ 掛號櫃台與病人頁不能洩漏密碼、身分證末 5 碼、未解鎖的病歷', () => {
  const { c, s } = setup();
  submitAPassword(c, s, 'A', '1963', 1);
  useAbHint(c, s, 'A', '11111', 1);
  const json = JSON.stringify([
    buildRegistrationView(c, s, 1),
    buildPatientView(c, s, 'A', 1),
    buildPatientView(c, s, 'B', 1),
  ]);
  for (const secret of ['1963', '52917', '30486', 'AB12', '盤尼西林', '蠶豆症']) {
    assert.ok(!json.includes(secret), `洩漏了「${secret}」`);
  }
});

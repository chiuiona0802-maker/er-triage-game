import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { tick } from '../js/core/engine.js';
import { normalizeName, submitIdentity, canGuessIdentity } from '../js/core/identity.js';
import { submitAPassword, submitIdLast5 } from '../js/core/registration.js';
import { computeScore, logScoreDelta } from '../js/core/scoring.js';
import { buildPatientView, buildRegistrationView } from '../js/core/patientView.js';
import { makeConfig, patient } from './helpers/fixtures.js';

function setup() {
  const c = makeConfig([
    patient('A', 1, [], { realName: '甘迺迪', identity: { answers: ['John F. Kennedy', 'JFK'] }, registration: { aPassword: 'PA', idLast5: '11111' } }),
    patient('B', 2, [], { realName: '李鴻章', registration: { aPassword: 'PB', idLast5: '22222' } }),
  ]);
  c.rules.scoring = { triageCorrect: 3, registration: 2, identity: 2, discharge: 4, death: -8 };
  const s = createInitialState(c);
  tick(c, s, 0);
  return { c, s };
}

function unlock(c, s, id, pw, code, at = 1) {
  submitAPassword(c, s, id, pw, at);
  submitIdLast5(c, s, id, code, at);
}

test('名字比對：忽略大小寫、空格、全形與標點', () => {
  assert.equal(normalizeName(' John F. Kennedy '), normalizeName('johnfkennedy'));
  assert.equal(normalizeName('ＪＦＫ'), 'jfk');
  assert.equal(normalizeName('約翰·甘迺迪'), '約翰甘迺迪');
});

test('解鎖歷史病例之前不能作答', () => {
  const { c, s } = setup();
  assert.match(canGuessIdentity(c, s, 'A', 1).reason, /解鎖歷史病例/);
  assert.equal(submitIdentity(c, s, 'A', '甘迺迪', 1).ok, false);
});

test('答對加分：真實姓名和設定的別名都算對', () => {
  const { c, s } = setup();
  unlock(c, s, 'A', 'PA', '11111');
  assert.ok(submitIdentity(c, s, 'A', 'jfk', 2).ok);
  assert.equal(s.patients.A.identityGuess.correct, true);
  assert.equal(computeScore(c, s).items.identity.points, 2);
});

test('沒寫別名時用 realName 判定；答錯不扣分', () => {
  const { c, s } = setup();
  unlock(c, s, 'B', 'PB', '22222');
  submitIdentity(c, s, 'B', '康熙', 2);
  assert.equal(s.patients.B.identityGuess.correct, false);
  assert.equal(computeScore(c, s).items.identity.points, 0);
});

test('只能作答一次，送出後鎖定', () => {
  const { c, s } = setup();
  unlock(c, s, 'A', 'PA', '11111');
  submitIdentity(c, s, 'A', '康熙', 2);
  const r = submitIdentity(c, s, 'A', '甘迺迪', 3);
  assert.equal(r.ok, false);
  assert.equal(s.patients.A.identityGuess.input, '康熙');
});

test('強制掛號解鎖病歷後也能作答；時間到就不能', () => {
  const { c, s } = setup();
  tick(c, s, 28);
  assert.ok(canGuessIdentity(c, s, 'B', 28).ok);
  tick(c, s, 45);
  assert.equal(canGuessIdentity(c, s, 'B', 45).ok, false);
});

test('空白不算作答', () => {
  const { c, s } = setup();
  unlock(c, s, 'A', 'PA', '11111');
  assert.equal(submitIdentity(c, s, 'A', '   ', 2).ok, false);
  assert.equal(s.patients.A.identityGuess, null);
});

test('紀錄的分數變化：答對 +2', () => {
  const { c, s } = setup();
  unlock(c, s, 'A', 'PA', '11111');
  submitIdentity(c, s, 'A', '甘迺迪', 2);
  const entry = s.log.find((l) => l.action === 'identity');
  assert.equal(logScoreDelta(c, s, entry), 2);
});

test('⚠️ 畫面資料不洩漏真實身分或對錯', () => {
  const { c, s } = setup();
  unlock(c, s, 'A', 'PA', '11111');
  submitIdentity(c, s, 'A', '康熙', 2);
  const json = JSON.stringify([buildPatientView(c, s, 'A', 2), buildRegistrationView(c, s, 2)]);
  for (const secret of ['甘迺迪', 'Kennedy', 'JFK', 'correct', '李鴻章']) {
    assert.ok(!json.includes(secret), `洩漏了「${secret}」`);
  }
  assert.equal(buildPatientView(c, s, 'A', 2).identity.submitted, '康熙');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState } from '../js/core/game.js';
import { tick, submitTriage, runAction } from '../js/core/engine.js';
import { parseDrug, submitDrug, submitEquipment, recordStationResult, lookupDrugCode } from '../js/core/treatment.js';
import { buildPatientView } from '../js/core/patientView.js';
import { makeConfig, patient } from './helpers/fixtures.js';

const EQUIPMENT = {
  'IV-1': '點滴', 'IV-2': '點滴', 'IV-3': '點滴',
  'OX-1': '氧氣面罩', 'OX-2': '氧氣面罩',
  'BL-1': '血品',
};

/**
 * A：12 分心跳變慢（Epinephrine＋點滴）→ 15 升級、18 死亡
 * B：14 分感染（兩種藥）
 * C：16 分血氧下降（氧氣面罩，低流量）
 * D：12 分顱內壓（Mannitol），判一級時額外要點滴（levelEquipment）
 * E：18 分瘧疾（Quinine），34 分分支
 */
function config(ruleOverrides = {}) {
  return makeConfig([
    patient('A', 1, [{ id: 'A12', minute: 12, type: 'critical', description: '心跳變慢', trueLevel: 1,
      treatment: { drugs: ['Epinephrine-1'], equipment: ['點滴'] } }]),
    patient('B', 2, [{ id: 'B14', minute: 14, type: 'critical', description: '感染', trueLevel: 2,
      treatment: { drugs: ['Penicillin-2', 'Acetaminophen-500'] } }]),
    patient('C', 3, [{ id: 'C16', minute: 16, type: 'critical', description: '血氧下降', trueLevel: 2,
      treatment: { equipment: [{ type: '氧氣面罩', option: '低流量' }] } }]),
    patient('D', 1, [{ id: 'D12', minute: 12, type: 'critical', description: '顱內壓升高', trueLevel: 1,
      treatment: { drugs: ['Mannitol-100'] } }], { levelEquipment: { 1: ['點滴'] } }),
    patient('E', 4, [
      { id: 'E18', minute: 18, type: 'critical', description: '瘧疾', trueLevel: 3, treatment: { drugs: ['Quinine-600'] } },
      { id: 'E34', minute: 34, branch: {
        if: { event: 'E18', drugGiven: 'Quinine' },
        then: { type: 'stable', description: '輕微', trueLevel: 4 },
        else: { type: 'stable', description: '重症', trueLevel: 2 },
      } },
    ]),
  ], ruleOverrides, EQUIPMENT);
}

/** 開局：全部判對，並推進到 at 分、確認所有刷新 */
function setup({ levels = { A: 1, B: 2, C: 3, D: 1, E: 4 }, at = 0, rules } = {}) {
  const c = config(rules);
  const s = createInitialState(c);
  tick(c, s, 0);
  for (const [id, level] of Object.entries(levels)) submitTriage(c, s, id, level, 1);
  if (at) confirmAll(c, s, at);
  return { c, s };
}

/** 推進到 at 分；每個刷新時刻（都在偶數分）都立刻維持原級數確認，讓參賽者看得到所有事件 */
function confirmAll(c, s, at) {
  for (let t = 10; t <= at; t += 2) {
    tick(c, s, t);
    for (const [id, p] of Object.entries(s.patients)) {
      if (p.awaitingConfirm && p.alive) submitTriage(c, s, id, p.judgedLevel, t);
    }
  }
}

const drug = (c, s, id, input, at) => runAction(c, s, at, (now, notes) => submitDrug(c, s, id, input, now, notes));
const equip = (c, s, id, serial, option, at) =>
  runAction(c, s, at, (now, notes) => submitEquipment(c, s, id, serial, option, now, notes));

// ---------- 輸入格式 ----------

test('parseDrug：不分大小寫、全形、各種破折號；1.0 和 1 相同', () => {
  assert.equal(parseDrug(' epinephrine － 1.0 ').key, 'epinephrine-1');
  assert.equal(parseDrug('ＥＰＩＮＥＰＨＲＩＮＥ-１').key, 'epinephrine-1');
  assert.equal(parseDrug('Quinine—600').key, 'quinine-600');
  assert.equal(parseDrug('Epinephrine'), null);
  assert.equal(parseDrug('-5'), null);
});

// ---------- 什麼時候可以治療 ----------

test('沒有刷新顯示的狀況就不能治療（不算錯、不扣器材）', () => {
  const { c, s } = setup();
  let r = drug(c, s, 'A', 'Epinephrine-1', 11);
  assert.equal(r.ok, false);
  assert.match(r.error, /沒有需要處理/);
  r = equip(c, s, 'A', 'IV-1', null, 11);
  assert.equal(r.ok, false);
  assert.deepEqual(s.usedSerials, []);
});

test('刷新後要先完成檢傷才能治療', () => {
  const { c, s } = setup();
  tick(c, s, 12);
  const r = drug(c, s, 'A', 'Epinephrine-1', 12.2);
  assert.match(r.error, /檢傷/);
  submitTriage(c, s, 'A', 1, 12.3);
  assert.ok(drug(c, s, 'A', 'Epinephrine-1', 12.4).ok);
});

test('⚠️ 判太輕還沒看到的事件不能治療，訊息和「沒有狀況」一樣（不洩漏）', () => {
  const { c, s } = setup({ levels: { A: 5, B: 2, C: 3, D: 1, E: 4 } });
  tick(c, s, 13); // 事件已發生，但 A 要 18 才刷新
  const r = drug(c, s, 'A', 'Epinephrine-1', 13);
  assert.equal(r.error, '目前沒有需要處理的狀況');
  assert.equal(s.patients.A.events[0].errors, 0);
});

// ---------- 正確處理 ----------

test('全部給對才算完成，順序不限，完成後不會死', () => {
  const { c, s } = setup({ at: 12 });
  let r = equip(c, s, 'A', 'iv-1', null, 12.5);
  assert.ok(r.ok);
  assert.equal(r.completed, false);
  r = drug(c, s, 'A', 'epinephrine-1', 13);
  assert.ok(r.completed);
  assert.ok(r.notes.some((n) => n.type === 'eventHandled' && n.patientId === 'A'));
  assert.equal(s.patients.A.events[0].status, 'handled');
  assert.deepEqual(s.usedSerials, ['IV-1']);
  tick(c, s, 44);
  assert.equal(s.patients.A.alive, true);
});

test('兩種藥都要給才完成', () => {
  const { c, s } = setup({ at: 14 });
  assert.equal(drug(c, s, 'B', 'Acetaminophen-500', 14.5).completed, false);
  assert.equal(drug(c, s, 'B', 'Penicillin-2', 15).completed, true);
});

test('重複給同一個正確的藥：拒絕但不算錯', () => {
  const { c, s } = setup({ at: 12 });
  drug(c, s, 'A', 'Epinephrine-1', 12.5);
  const r = drug(c, s, 'A', 'Epinephrine-1', 12.6);
  assert.equal(r.ok, false);
  assert.ok(!r.wrong);
  assert.equal(s.patients.A.events[0].errors, 0);
});

test('格式錯誤：拒絕但不算錯', () => {
  const { c, s } = setup({ at: 12 });
  const r = drug(c, s, 'A', 'Epinephrine', 12.5);
  assert.match(r.error, /格式/);
  assert.equal(s.patients.A.events[0].errors, 0);
});

// ---------- 治療做錯 ----------

test('第 1 次做錯：剩餘處理時間減半（死亡與升級時限都減半）', () => {
  const { c, s } = setup({ at: 12 });
  const r = drug(c, s, 'A', 'Atropine-1', 13);
  assert.equal(r.wrong, true);
  assert.equal(r.outcome, 'halved');
  const e = s.patients.A.events[0];
  assert.equal(e.deadlineMin, 15.5); // 13 + (18 − 13) ÷ 2
  assert.equal(e.escalateAtMin, 14); // 13 + (15 − 13) ÷ 2
  tick(c, s, 15.5);
  assert.equal(s.patients.A.alive, false);
  assert.equal(s.patients.A.diedAtMin, 15.5);
});

test('第 2 次做錯：病人死亡', () => {
  const { c, s } = setup({ at: 12 });
  drug(c, s, 'A', 'Atropine-1', 12.5);
  const r = drug(c, s, 'A', 'Epinephrine-5', 12.6); // 劑量錯也算錯
  assert.equal(r.outcome, 'death');
  assert.equal(s.patients.A.alive, false);
  assert.deepEqual(s.patients.A.deathCause, { type: 'treatmentError', eventIndex: 0 });
  assert.ok(r.notes.some((n) => n.type === 'death'));
});

test('多輸入一項錯的藥也算做錯', () => {
  const { c, s } = setup({ at: 12 });
  drug(c, s, 'A', 'Epinephrine-1', 12.5);
  const r = drug(c, s, 'A', 'Aspirin-100', 12.6);
  assert.equal(r.wrong, true);
  assert.equal(s.patients.A.events[0].errors, 1);
});

// ---------- 器材 ----------

test('不存在的序號：拒絕並冷卻 10 秒，不算錯', () => {
  const { c, s } = setup({ at: 12 });
  let r = equip(c, s, 'A', 'XX-999', null, 12.5);
  assert.equal(r.cooldown, true);
  r = equip(c, s, 'A', 'IV-1', null, 12.55);
  assert.match(r.error, /冷卻/);
  r = equip(c, s, 'A', 'IV-1', null, 12.5 + 10 / 60);
  assert.ok(r.ok);
  assert.equal(s.patients.A.events[0].errors, 0);
});

test('用過的序號會被拒絕（不算錯）', () => {
  const { c, s } = setup({ at: 12 });
  equip(c, s, 'A', 'IV-1', null, 12.5);
  const r = equip(c, s, 'D', 'IV-1', null, 12.6);
  assert.match(r.error, /用過/);
  assert.equal(s.patients.D.events[0].errors, 0);
});

test('種類不對的器材：算做錯，器材照樣用掉', () => {
  const { c, s } = setup({ at: 12 });
  const r = equip(c, s, 'A', 'OX-1', '低流量', 12.5);
  assert.equal(r.wrong, true);
  assert.ok(s.usedSerials.includes('OX-1'));
});

test('需要選項的器材：先問選項（不扣庫存），選錯算做錯，選對才完成', () => {
  const { c, s } = setup({ levels: { A: 1, B: 2, C: 1, D: 1, E: 4 }, at: 16 });
  let r = equip(c, s, 'C', 'OX-1', null, 16.2);
  assert.equal(r.needOption, true);
  assert.deepEqual(r.options, ['低流量', '高流量']);
  assert.deepEqual(s.usedSerials.filter((x) => x.startsWith('OX')), []);
  r = equip(c, s, 'C', 'OX-1', '高流量', 16.3);
  assert.equal(r.wrong, true);
  assert.ok(s.usedSerials.includes('OX-1'));
  r = equip(c, s, 'C', 'OX-2', '低流量', 16.4);
  assert.equal(r.completed, true);
});

test('限定器材：判三級以下不能用（拒絕、不扣庫存、不算錯）', () => {
  const { c, s } = setup({
    levels: { A: 1, B: 2, C: 3, D: 1, E: 4 }, at: 16,
    rules: { restrictedEquipment: { 氧氣面罩: { allowedLevels: [1, 2] } } },
  });
  const r = equip(c, s, 'C', 'OX-1', '低流量', 16.2);
  assert.match(r.error, /只限/);
  assert.deepEqual(s.usedSerials, []);
  assert.equal(s.patients.C.events[0].errors, 0);
});

test('levelEquipment：判到指定級數時，治療要多用一個器材', () => {
  const { c, s } = setup({ at: 12 });
  assert.equal(drug(c, s, 'D', 'Mannitol-100', 12.5).completed, false);
  assert.equal(equip(c, s, 'D', 'IV-2', null, 12.6).completed, true);
});

// ---------- 實作站介面 ----------

test('實作站結果：成功算一項，失敗算做錯', () => {
  const c = config();
  c.patients[0].storyline[0].treatment = { stations: ['cpr_aed'] };
  const s = createInitialState(c);
  tick(c, s, 0);
  submitTriage(c, s, 'A', 1, 1);
  confirmAll(c, s, 12);
  let r = runAction(c, s, 12.5, (now, notes) => recordStationResult(c, s, 'A', 'cpr_aed', false, now, notes));
  assert.equal(r.wrong, true);
  r = runAction(c, s, 13, (now, notes) => recordStationResult(c, s, 'A', 'cpr_aed', true, now, notes));
  assert.equal(r.completed, true);
});

// ---------- 分支 ----------

test('分支：給對 Quinine → 走 then；只給錯劑量 → 不算有給', () => {
  let { c, s } = setup({ at: 18 });
  drug(c, s, 'E', 'Quinine-600', 18.5);
  tick(c, s, 34);
  assert.equal(s.patients.E.events[1].variant, 'then');

  ({ c, s } = setup({ at: 18 }));
  drug(c, s, 'E', 'Quinine-999', 18.5);
  tick(c, s, 34);
  assert.equal(s.patients.E.events[1].variant, 'else');
});

// ---------- 其他 ----------

test('死亡或時間到之後不能治療', () => {
  const { c, s } = setup({ at: 12 });
  tick(c, s, 45);
  assert.match(drug(c, s, 'B', 'Penicillin-2', 45).error, /時間/);
});

test('⚠️ 病人頁不能透露還需要什麼藥或器材', () => {
  const { c, s } = setup({ at: 12 });
  const json = JSON.stringify(buildPatientView(c, s, 'A', 12.5));
  for (const secret of ['Epinephrine', 'epinephrine', '點滴']) {
    assert.ok(!json.includes(secret), `洩漏了「${secret}」`);
  }
  drug(c, s, 'A', 'Epinephrine-1', 12.6);
  const v = buildPatientView(c, s, 'A', 12.6);
  assert.deepEqual(v.treatment.accepted, ['給藥 epinephrine 1']);
});

// ---------- 藥品代號（醫療秘笈） ----------

function withCatalog() {
  const r = setup({ at: 12 });
  r.c.drugs = {
    C6M4: { name: 'Epinephrine', zh: '腎上腺素' },
    V2W2: { name: 'Aspirin', zh: '阿斯匹靈' },
  };
  return r;
}

test('藥品代號：查代號不分大小寫、全形', () => {
  const { c } = withCatalog();
  assert.deepEqual(lookupDrugCode(c, 'c6m4'), { code: 'C6M4', name: 'Epinephrine', zh: '腎上腺素' });
  assert.deepEqual(lookupDrugCode(c, 'Ｃ６Ｍ４')?.name, 'Epinephrine');
  assert.equal(lookupDrugCode(c, 'ZZZZ'), null);
});

test('藥品代號：輸入「代號-劑量」，系統換成藥名判定', () => {
  const { c, s } = withCatalog();
  const r = drug(c, s, 'A', 'c6m4-1', 12.5);
  assert.ok(r.ok);
  assert.equal(r.drug, 'Epinephrine（腎上腺素） 1');
  assert.equal(s.log.find((l) => l.action === 'drug').input, 'C6M4-1');
});

test('藥品代號：查不到的代號、直接打英文藥名，都只拒絕、不算做錯', () => {
  const { c, s } = withCatalog();
  assert.match(drug(c, s, 'A', 'ZZZZ-1', 12.5).error, /查無藥品代號/);
  assert.match(drug(c, s, 'A', 'Epinephrine-1', 12.5).error, /查無藥品代號/);
  assert.equal(s.patients.A.events[0].errors, 0);
});

test('藥品代號：代號對但藥或劑量錯，算做錯', () => {
  const { c, s } = withCatalog();
  const r = drug(c, s, 'A', 'V2W2-100', 12.5);
  assert.equal(r.wrong, true);
  assert.match(r.error, /Aspirin/);
});

test('設定檔檢查：故事線用到藥品代號表裡沒有的藥會報錯', async () => {
  const { validateConfig } = await import('../js/core/config.js');
  const { c } = withCatalog();
  c.patients[1].storyline[0].treatment.drugs = ['Penicillin-2'];
  const { errors } = validateConfig(c);
  assert.ok(errors.some((e) => e.includes('Penicillin-2') && e.includes('drugs.json')));
});

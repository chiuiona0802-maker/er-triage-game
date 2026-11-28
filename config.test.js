import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, normalizeConfig } from '../js/core/config.js';
import { baseRules } from './helpers/fixtures.js';

/** 一份最小但正確的設定 */
function validConfig() {
  return {
    rules: baseRules({ restrictedEquipment: { 氧氣面罩: { allowedLevels: [1, 2] } } }),
    equipment: { 'IV-1': '點滴', 'OX-1': '氧氣面罩' },
    patients: [
      {
        id: 'P01',
        displayName: '病患 A',
        arrivalMinute: 0,
        initialVisible: ['HR'],
        initialAnswer: 2,
        registration: { aPassword: '17', idLast5: '01234' },
        disposition: { answer: 'ward', earliestMinute: 30 },
        storyline: [
          {
            id: 'E1',
            minute: 10,
            type: 'critical',
            trueLevel: 1,
            vitals: { HR: 0 },
            treatment: { stations: ['cpr_aed'], drugs: ['Epinephrine-1'], equipment: ['點滴', { type: '氧氣面罩', option: '低流量' }] },
          },
          {
            id: 'E2',
            minute: 20,
            branch: {
              if: { event: 'E1', drugGiven: 'Epinephrine' },
              then: { type: 'stable', trueLevel: 3 },
              else: { type: 'critical', trueLevel: 1, treatment: { drugs: ['Atropine-1'] } },
            },
          },
        ],
      },
    ],
  };
}

test('正確的設定沒有錯誤', () => {
  const { errors, warnings } = validateConfig(validConfig());
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('patients.json 可以是 { patients: [...] } 或直接是陣列', () => {
  const a = normalizeConfig({ patients: { patients: [1] }, equipment: {}, rules: {} });
  const b = normalizeConfig({ patients: [1], equipment: {}, rules: {} });
  assert.deepEqual(a.patients, [1]);
  assert.deepEqual(b.patients, [1]);
});

test('病人 id 重複會報錯', () => {
  const c = validConfig();
  c.patients.push({ ...c.patients[0], registration: { aPassword: '99', idLast5: '01234' } });
  const { errors } = validateConfig(c);
  assert.ok(errors.some((e) => e.includes('重複')));
});

test('級數不是 1～5 會報錯', () => {
  const c = validConfig();
  c.patients[0].initialAnswer = 6;
  c.patients[0].storyline[0].trueLevel = 0;
  const { errors } = validateConfig(c);
  assert.equal(errors.filter((e) => e.includes('1～5')).length, 2);
});

test('身分證末 5 碼必須是 5 位數字字串', () => {
  const c = validConfig();
  c.patients[0].registration.idLast5 = 1234;
  assert.ok(validateConfig(c).errors.some((e) => e.includes('idLast5')));
});

test('故事線用到不存在的器材、實作站會報錯', () => {
  const c = validConfig();
  c.patients[0].storyline[0].treatment = { stations: ['xray'], drugs: [], equipment: ['擔架'] };
  const { errors } = validateConfig(c);
  assert.ok(errors.some((e) => e.includes('xray')));
  assert.ok(errors.some((e) => e.includes('擔架')));
});

test('事件超過關卡時間會報錯', () => {
  const c = validConfig();
  c.patients[0].storyline[0].minute = 50;
  assert.ok(validateConfig(c).errors.some((e) => e.includes('超過關卡時間')));
});

test('事件沒有依時間排列會報錯', () => {
  const c = validConfig();
  c.patients[0].storyline.push({ ...c.patients[0].storyline[0], id: 'E3', minute: 5 });
  assert.ok(validateConfig(c).errors.some((e) => e.includes('由小到大')));
});

test('藥物格式要是「藥名-劑量」', () => {
  const c = validConfig();
  c.patients[0].storyline[0].treatment.drugs = ['Epinephrine'];
  assert.ok(validateConfig(c).errors.some((e) => e.includes('藥名-劑量')));
});

test('限定器材沒有序號時給警告', () => {
  const c = validConfig();
  delete c.equipment['OX-1'];
  assert.ok(validateConfig(c).warnings.some((w) => w.includes('氧氣面罩')));
});

test('解鎖視窗的密碼重複會報錯', () => {
  const c = validConfig();
  c.patients.push({ ...c.patients[0], id: 'P02' });
  assert.ok(validateConfig(c).errors.some((e) => e.includes('解鎖視窗的密碼和')));
});

test('器材選項必須在 equipmentOptions 裡', () => {
  const c = validConfig();
  c.patients[0].storyline[0].treatment.equipment = [{ type: '氧氣面罩', option: '中流量' }];
  assert.ok(validateConfig(c).errors.some((e) => e.includes('中流量')));
});

test('分支事件：條件要指向前面的事件 id，且要有 then 與 else', () => {
  const c = validConfig();
  c.patients[0].storyline[1].branch.if.event = 'NOPE';
  delete c.patients[0].storyline[1].branch.then;
  const { errors } = validateConfig(c);
  assert.ok(errors.some((e) => e.includes('branch.if.event')));
  assert.ok(errors.some((e) => e.includes('缺少 then')));
});

test('事件類型只能是 critical、warning、stable', () => {
  const c = validConfig();
  c.patients[0].storyline[0].type = 'urgent';
  assert.ok(validateConfig(c).errors.some((e) => e.includes('type')));
});

test('去向答案必須在 dispositions 裡', () => {
  const c = validConfig();
  c.patients[0].disposition.answer = 'home';
  assert.ok(validateConfig(c).errors.some((e) => e.includes('disposition.answer')));
});

test('超音波事件要寫正確的出血位置', () => {
  const c = validConfig();
  c.patients[0].storyline[0].treatment.stations = ['ultrasound'];
  assert.ok(validateConfig(c).errors.some((e) => e.includes('ultrasoundSite')));
  c.patients[0].storyline[0].treatment.ultrasoundSite = 'left_leg';
  assert.ok(validateConfig(c).errors.some((e) => e.includes('ultrasoundSite')));
});

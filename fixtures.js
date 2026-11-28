/**
 * 測試共用的設定檔產生器（不是測試檔，不會被 node --test 直接執行）
 */

export function baseRules(overrides = {}) {
  return {
    durationMinutes: 45,
    initialTriageEndMinute: 10,
    initialTriageTimeoutLevel: 3,
    refreshStartMinute: 10,
    refreshMinutesByLevel: { 1: 2, 2: 4, 3: 6, 4: 8, 5: 8 },
    ignorePenaltyMinutes: 3,
    escalateMinutes: 3,
    defaultDeadlineMinutes: 6,
    cprDeadlineMinutes: 5,
    forceRegistrationMinute: 28,
    abHintCount: 2,
    cooldownSeconds: { registration: 10, equipment: 10 },
    beds: { count: 2, occupyLevels: [1, 2] },
    equipmentOptions: { 氧氣面罩: ['低流量', '高流量'] },
    dispositions: [{ id: 'discharge', name: '出院' }, { id: 'ward', name: '轉一般病房' }],
    ...overrides,
  };
}

/** 一位測試病人 */
export function patient(id, initialAnswer, storyline = [], extra = {}) {
  return {
    id,
    displayName: `病患 ${id}`,
    arrivalMinute: 0,
    initialAnswer,
    initialVitals: {},
    registration: { aPassword: `PW${id}`, idLast5: '12345' },
    storyline,
    ...extra,
  };
}

export function makeConfig(patients, ruleOverrides = {}, equipment = {}) {
  return { rules: baseRules(ruleOverrides), equipment, patients };
}

/**
 * 掛號與病歷（純邏輯，不碰畫面）
 *
 * 流程（順序固定）：
 * 1. 解鎖視窗（A 線）：在「掛號櫃台」先選要幫哪位病人掛號，輸入實體考題解出的密碼 → 打開他的掛號視窗。
 * 2. 解鎖歷史病例（B 線）：在該病人的掛號視窗輸入身分證末 5 碼 → 掛號成功、得分、解鎖病歷。
 *
 * - 輸錯不扣分，但要冷卻（預設 10 秒，A、B 各自計算，全隊共用）。
 * - 「幾 A 幾 B」提示：全隊共用 2 次，只能在已打開的掛號視窗使用。
 * - 強制掛號：第 28 分，所有未掛號的病人自動掛號並解鎖病歷，但不給掛號分數。
 * - 時間單位一律是遊戲分鐘（冷卻秒數會換算），所以暫停、倍速都一致。
 */

import { findPatientConfig } from './config.js';

/** 掛號狀態 */
export const RegStatus = Object.freeze({
  NONE: 'none', // 還沒開始
  WINDOW_OPEN: 'windowOpen', // A 線通過，掛號視窗已打開
  REGISTERED: 'registered', // B 線通過，掛號成功（有分數）
  FORCED: 'forced', // 強制掛號（沒有分數）
});

/** 建立全隊共用的掛號狀態 */
export function createRegistrationState(rules) {
  return {
    cooldownUntil: { a: 0, b: 0 }, // 冷卻到第幾分鐘
    abHintsLeft: rules.abHintCount ?? 2,
    abHints: [], // 提示紀錄 { atMin, patientId, guess, a, b }
    forced: false, // 強制掛號已經執行過
  };
}

/** 把輸入整理成可以比對的樣子：去空白、全形轉半形、英文大寫 */
export function normalizeCode(input) {
  return String(input ?? '')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toUpperCase();
}

/** 病歷有沒有解鎖 */
export function isRecordUnlocked(patientState) {
  return patientState.registration === RegStatus.REGISTERED || patientState.registration === RegStatus.FORCED;
}

function cooldownMinutes(rules) {
  return (rules.cooldownSeconds?.registration ?? 10) / 60;
}

/** 剩餘冷卻（分鐘）；0 表示可以輸入 */
export function cooldownLeft(state, which, nowMin) {
  return Math.max(0, state.reg.cooldownUntil[which] - nowMin);
}

function commonCheck(config, state, nowMin) {
  if (!state.started) return '遊戲還沒開始';
  if (state.ended || nowMin >= config.rules.durationMinutes) return '時間已到';
  return null;
}

/**
 * 解鎖視窗（A 線）：對選定的病人輸入密碼。
 * @returns {{ ok: boolean, error?: string, cooldown?: boolean }}
 */
export function submitAPassword(config, state, patientId, input, nowMin) {
  const common = commonCheck(config, state, nowMin);
  if (common) return { ok: false, error: common };
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (!p || !s) return { ok: false, error: '請先選擇要掛號的病人' };
  if (!s.alive) return { ok: false, error: `${p.displayName} 已死亡，無法掛號` };
  if (isRecordUnlocked(s)) return { ok: false, error: `${p.displayName} 已經掛號了` };
  if (s.registration === RegStatus.WINDOW_OPEN) return { ok: false, error: '視窗已經解鎖，請輸入解鎖歷史病例的號碼' };
  if (cooldownLeft(state, 'a', nowMin) > 0) return { ok: false, error: '冷卻中，請稍候再輸入' };
  const code = normalizeCode(input);
  if (!code) return { ok: false, error: '請輸入解鎖視窗的密碼' };

  if (code !== normalizeCode(p.registration.aPassword)) {
    state.reg.cooldownUntil.a = nowMin + cooldownMinutes(config.rules);
    state.log.push({ atMin: nowMin, patientId, action: 'regA', input: code, result: { ok: false } });
    return { ok: false, error: '密碼錯誤', cooldown: true };
  }
  state.log.push({ atMin: nowMin, patientId, action: 'regA', input: code, result: { ok: true } });
  s.registration = RegStatus.WINDOW_OPEN;
  return { ok: true };
}

function windowCheck(config, state, patientId, nowMin) {
  const common = commonCheck(config, state, nowMin);
  if (common) return common;
  const s = state.patients[patientId];
  if (!s) return '找不到這位病人';
  if (!s.alive) return '病人已死亡';
  if (isRecordUnlocked(s)) return '已經掛號了';
  if (s.registration !== RegStatus.WINDOW_OPEN) return '請先解鎖視窗';
  return null;
}

/**
 * 解鎖歷史病例（B 線）：在掛號視窗輸入身分證末 5 碼。
 * @returns {{ ok: boolean, error?: string }}
 */
export function submitIdLast5(config, state, patientId, input, nowMin) {
  const error = windowCheck(config, state, patientId, nowMin);
  if (error) return { ok: false, error };
  if (cooldownLeft(state, 'b', nowMin) > 0) return { ok: false, error: '冷卻中，請稍候再輸入' };
  const code = normalizeCode(input);
  if (!/^\d{5}$/.test(code)) return { ok: false, error: '請輸入 5 位數字' };

  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (code !== normalizeCode(p.registration.idLast5)) {
    state.reg.cooldownUntil.b = nowMin + cooldownMinutes(config.rules);
    state.log.push({ atMin: nowMin, patientId, action: 'regB', input: code, result: { ok: false } });
    return { ok: false, error: '號碼錯誤', cooldown: true };
  }
  s.registration = RegStatus.REGISTERED;
  s.registeredAtMin = nowMin;
  state.log.push({ atMin: nowMin, patientId, action: 'regB', input: code, result: { ok: true, scored: true } });
  return { ok: true };
}

/**
 * 幾 A 幾 B：A＝數字與位置都對，B＝數字對但位置錯（有重複數字時，每個數字只算一次）。
 */
export function abScore(secret, guess) {
  let a = 0;
  const restS = {};
  const restG = {};
  for (let i = 0; i < secret.length; i++) {
    if (secret[i] === guess[i]) a++;
    else {
      restS[secret[i]] = (restS[secret[i]] ?? 0) + 1;
      restG[guess[i]] = (restG[guess[i]] ?? 0) + 1;
    }
  }
  let b = 0;
  for (const d of Object.keys(restG)) b += Math.min(restG[d], restS[d] ?? 0);
  return { a, b };
}

/**
 * 使用一次「幾 A 幾 B」提示（全隊共用）。
 * @returns {{ ok: boolean, error?: string, a?: number, b?: number, hintsLeft?: number }}
 */
export function useAbHint(config, state, patientId, input, nowMin) {
  const error = windowCheck(config, state, patientId, nowMin);
  if (error) return { ok: false, error };
  if (state.reg.abHintsLeft <= 0) return { ok: false, error: '提示次數已用完' };
  const guess = normalizeCode(input);
  if (!/^\d{5}$/.test(guess)) return { ok: false, error: '請輸入 5 位數字' };

  const p = findPatientConfig(config, patientId);
  const { a, b } = abScore(normalizeCode(p.registration.idLast5), guess);
  state.reg.abHintsLeft -= 1;
  state.reg.abHints.push({ atMin: nowMin, patientId, guess, a, b });
  state.log.push({ atMin: nowMin, patientId, action: 'abHint', input: guess, result: { a, b } });
  return { ok: true, a, b, hintsLeft: state.reg.abHintsLeft };
}

// ---------------------------------------------------------------------------
// 強制掛號
// ---------------------------------------------------------------------------

export function forceRegistrationAt(config, state) {
  return state.reg.forced ? null : config.rules.forceRegistrationMinute;
}

export function applyForceRegistration(config, state, atMin, notes) {
  state.reg.forced = true;
  const ids = [];
  for (const p of config.patients) {
    const s = state.patients[p.id];
    if (isRecordUnlocked(s)) continue;
    s.registration = RegStatus.FORCED;
    s.registeredAtMin = atMin;
    ids.push(p.id);
  }
  state.log.push({ atMin, patientId: null, action: 'forceRegistration', input: null, result: { patients: ids } });
  notes.push({ type: 'forceRegistration', atMin, patientIds: ids });
}

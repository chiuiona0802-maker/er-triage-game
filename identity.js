/**
 * 病患身分辨識（純邏輯，不碰畫面）
 *
 * 解鎖歷史病例之後，參賽者可以根據病歷裡的線索，輸入這位病人的真實身分（例如「甘迺迪」）。
 * - 每位病人只能送出一次，送出後鎖定。
 * - 答對加分（rules.scoring.identity）；答錯不扣分。
 * - 對錯在遊戲中不公布，成績頁才顯示。
 * - 可接受的寫法寫在設定檔 patient.identity.answers（中英文、別名都可以）。
 *   比對時忽略大小寫、空格、全形半形，以及「·」「.」「-」這類符號。
 */

import { findPatientConfig } from './config.js';
import { isRecordUnlocked } from './registration.js';

/** 整理名字：去空白與標點、全形轉半形、英文轉小寫 */
export function normalizeName(input) {
  return String(input ?? '')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s·・•．.\-‧_'"]/g, '')
    .toLowerCase();
}

/** 這位病人可以接受的答案（沒寫 answers 就用 realName） */
export function identityAnswers(patientConfig) {
  const list = patientConfig.identity?.answers ?? [];
  return [patientConfig.realName, ...list].filter(Boolean).map(normalizeName);
}

/** 能不能猜身分 */
export function canGuessIdentity(config, state, patientId, nowMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (!p || !s) return { ok: false, reason: '找不到這位病人' };
  if (!identityAnswers(p).length) return { ok: false, reason: '這位病人沒有設定身分題' };
  if (!state.started) return { ok: false, reason: '遊戲還沒開始' };
  if (state.ended || nowMin >= config.rules.durationMinutes) return { ok: false, reason: '時間已到' };
  if (s.identityGuess) return { ok: false, reason: '已經送出了（不能修改）' };
  if (!isRecordUnlocked(s)) return { ok: false, reason: '解鎖歷史病例之後才能作答' };
  return { ok: true };
}

/**
 * 送出病患身分（只能一次）。
 * @returns {{ ok: boolean, error?: string }}
 */
export function submitIdentity(config, state, patientId, input, nowMin) {
  const check = canGuessIdentity(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  const text = String(input ?? '').trim();
  if (!normalizeName(text)) return { ok: false, error: '請輸入病患名稱' };
  if (text.length > 40) return { ok: false, error: '名稱太長了' };

  const p = findPatientConfig(config, patientId);
  const correct = identityAnswers(p).includes(normalizeName(text));
  state.patients[patientId].identityGuess = { input: text, atMin: nowMin, correct };
  state.log.push({ atMin: nowMin, patientId, action: 'identity', input: text, result: { correct } });
  return { ok: true };
}

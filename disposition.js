/**
 * 去向判斷（純邏輯，不碰畫面）
 *
 * 病人穩定後，參賽者選擇去向：出院、轉診、轉一般病房、轉加護病房、送開刀房。
 * 系統依「按下當下」的真實狀態判定：
 * - 已經穩定（到了設定檔的 earliestMinute、沒有未處理的狀況、故事線後面也沒有事件）：
 *     選對 → 病人離開急診、得去向分數；選錯 → 病人一樣離開，但不給分。
 * - 還不穩定就轉出（太早）→ 病人「回診」：重新出現、真實級數升一級、扣分，要重新檢傷。
 *   （規格只寫「太早出院」；為了避免「把病人全部提早送走就不會死」的漏洞，
 *     太早選任何去向都當作回診。見 docs/QUESTIONS.md V3）
 * - 送出後鎖定。離開急診的病人不再刷新、不會再有事件，也會釋放急救床。
 */

import { findPatientConfig } from './config.js';
import { inEd } from './patientState.js';
import { syncBed } from './beds.js';
import { applyRefresh } from './triage.js';

/** 現在選去向算不算「已經穩定」 */
export function isReadyForDisposition(config, state, patientId, nowMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (!p.disposition) return false;
  if (nowMin < p.disposition.earliestMinute) return false;
  return s.events.every((e) => e.status !== 'open' && e.status !== 'future');
}

/** 能不能選去向（不透露是否穩定） */
export function canChooseDisposition(config, state, patientId, nowMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (!p || !s) return { ok: false, reason: '找不到這位病人' };
  if (!state.started) return { ok: false, reason: '遊戲還沒開始' };
  if (state.ended || nowMin >= config.rules.durationMinutes) return { ok: false, reason: '時間已到' };
  if (!s.alive) return { ok: false, reason: '病人已死亡' };
  if (s.left) return { ok: false, reason: '病人已離開急診' };
  if (!p.disposition) return { ok: false, reason: '這位病人沒有設定去向' };
  if (s.initial.status !== 'done' || s.awaitingConfirm) return { ok: false, reason: '請先完成這次的檢傷（確認或改判）' };
  return { ok: true };
}

/**
 * 選擇去向（送出後鎖定）。
 * @returns {{ ok: boolean, error?: string, outcome?: 'left' | 'returned' }}
 */
export function chooseDisposition(config, state, patientId, choice, nowMin, notes = []) {
  const check = canChooseDisposition(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  if (!(config.rules.dispositions ?? []).some((d) => d.id === choice)) return { ok: false, error: '沒有這個去向選項' };

  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];

  if (!isReadyForDisposition(config, state, patientId, nowMin)) {
    // 太早：回診，真實級數升一級，重新出現要再檢傷
    s.returns.push(nowMin);
    state.log.push({ atMin: nowMin, patientId, action: 'earlyDischarge', input: choice, result: { returned: true } });
    notes.push({ type: 'patientReturned', patientId, atMin: nowMin });
    applyRefresh(config, state, patientId, nowMin, notes);
    return { ok: true, outcome: 'returned' };
  }

  const correct = choice === p.disposition.answer;
  s.left = { atMin: nowMin, choice, correct };
  s.nextRefreshAtMin = null;
  s.awaitingConfirm = false;
  syncBed(config, state, patientId, notes);
  state.log.push({ atMin: nowMin, patientId, action: 'disposition', input: choice, result: { correct } });
  notes.push({ type: 'patientLeft', patientId, atMin: nowMin });
  return { ok: true, outcome: 'left' };
}

export function isInEd(state, patientId) {
  return inEd(state.patients[patientId]);
}

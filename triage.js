/**
 * 檢傷與刷新（純邏輯，不碰畫面）
 *
 * 負責：
 * 1. 初次檢傷：前 10 分鐘內完成；第 10 分還沒判的病人暫定三級、該次 0 分。
 * 2. 判級鎖定：每次送出都記在 triageLog，沒有任何修改的方法。
 * 3. 刷新：固定時刻表。前 10 分鐘不刷新；第 10 分起依「目前判的級數」的間隔刷新，
 *    例如一級 12、14、16…，二級 14、18、22…（從第 10 分起算，不是從判級那一刻起算）。
 *    刷新時才把故事線上「已發生」的事件顯示出來。
 *    刷新後要等參賽者確認或改判；送出後，下一次刷新是新級數時刻表上的下一個時刻。
 *
 * 時間推進（tick）與送出判級（submitTriage）的入口在 engine.js。
 */

import { isValidLevel } from './levels.js';
import { findPatientConfig } from './config.js';
import { trueLevelAt } from './storyline.js';
import { inEd } from './patientState.js';

/** 某級數的刷新間隔（分鐘） */
export function refreshMinutesFor(rules, level) {
  return rules.refreshMinutesByLevel[String(level)];
}

/**
 * 某級數時刻表上，在 afterMin「之後」（不含）的下一個刷新時刻。
 * 例：一級（間隔 2）、afterMin = 12 → 14；afterMin = 3 → 12。
 */
export function nextScheduledRefresh(rules, level, afterMin) {
  const start = rules.refreshStartMinute;
  const interval = refreshMinutesFor(rules, level);
  const k = Math.max(1, Math.floor((afterMin - start) / interval + 1e-9) + 1);
  return start + k * interval;
}

export function isArrived(patientConfig, nowMin) {
  return nowMin >= patientConfig.arrivalMinute;
}

// ---------------------------------------------------------------------------
// 初次檢傷
// ---------------------------------------------------------------------------

/** 這位病人「初次檢傷超時」的時間；沒有就回傳 null */
export function initialTimeoutAt(config, s) {
  return inEd(s) && s.initial.status === 'pending' ? config.rules.initialTriageEndMinute : null;
}

export function applyInitialTimeout(config, state, patientId, atMin, notes) {
  const s = state.patients[patientId];
  const level = config.rules.initialTriageTimeoutLevel;
  s.initial.status = 'done';
  recordTriage(config, state, patientId, { atMin, level, kind: 'timeout' });
  setJudgedLevel(config, s, level, atMin);
  notes.push({ type: 'initialTimeout', patientId, atMin, level });
}

// ---------------------------------------------------------------------------
// 刷新
// ---------------------------------------------------------------------------

/** 這位病人下一次刷新的時間；沒有就回傳 null */
export function refreshAt(s) {
  return inEd(s) ? s.nextRefreshAtMin : null;
}

export function applyRefresh(config, state, patientId, atMin, notes) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  const storyline = p.storyline ?? [];

  // 只顯示「刷新這一刻之前已經發生」的事件
  const newEventIndices = [];
  for (let i = s.revealedCount; i < storyline.length && storyline[i].minute <= atMin; i++) {
    newEventIndices.push(i);
  }
  s.revealedCount += newEventIndices.length;
  s.refreshes.push({
    atMin,
    newEventIndices,
    trueLevel: trueLevelAt(config, state, patientId, atMin),
    ignorePenalized: false,
  });
  s.nextRefreshAtMin = null;
  s.awaitingConfirm = true;
  state.log.push({ atMin, patientId, action: 'refresh', input: null, result: { newEvents: newEventIndices.length } });
  notes.push({ type: 'refresh', patientId, atMin, hasNewEvents: newEventIndices.length > 0 });
}

// ---------------------------------------------------------------------------
// 判級
// ---------------------------------------------------------------------------

function setJudgedLevel(config, s, level, atMin) {
  s.judgedLevel = level;
  s.awaitingConfirm = false;
  s.nextRefreshAtMin = nextScheduledRefresh(config.rules, level, atMin);
}

/** 寫一筆判級紀錄（只會新增，不會修改） */
function recordTriage(config, state, patientId, { atMin, level, kind }) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  // 正確答案：初次檢傷用 initialAnswer；刷新後的判級用「刷新那一刻」的真實級數
  const correctLevel =
    kind === 'refresh' ? s.refreshes[s.refreshes.length - 1].trueLevel : p.initialAnswer;
  const record = { atMin, level, kind, correctLevel, correct: kind !== 'timeout' && level === correctLevel };
  s.triageLog.push(record);
  state.log.push({ atMin, patientId, action: 'triage', input: level, result: { kind, correctLevel, correct: record.correct } });
  return record;
}

/**
 * 查詢某位病人現在可不可以判級。
 * @returns {{ ok: boolean, mode?: 'initial'|'refresh', reason?: string }}
 */
export function canTriage(config, state, patientId, nowMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  if (!p || !s) return { ok: false, reason: '找不到這位病人' };
  if (!state.started) return { ok: false, reason: '遊戲還沒開始' };
  if (state.ended || nowMin >= config.rules.durationMinutes) return { ok: false, reason: '時間已到' };
  if (!s.alive) return { ok: false, reason: '病人已死亡' };
  if (s.left) return { ok: false, reason: '病人已離開急診' };
  if (!isArrived(p, nowMin)) return { ok: false, reason: '病人尚未到院' };
  if (s.initial.status === 'pending') return { ok: true, mode: 'initial' };
  if (s.awaitingConfirm) return { ok: true, mode: 'refresh' };
  return { ok: false, reason: '還沒到刷新時間，不能改判' };
}

/**
 * 套用一次判級（呼叫前要先 tick 到 nowMin，engine.submitTriage 會處理）。
 * @returns {{ ok: boolean, error?: string, record?: object }}
 */
export function applyTriage(config, state, patientId, level, nowMin) {
  if (!isValidLevel(level)) return { ok: false, error: '級數必須是 1～5' };
  const check = canTriage(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };

  const s = state.patients[patientId];
  if (check.mode === 'initial') s.initial.status = 'done';
  const record = recordTriage(config, state, patientId, { atMin: nowMin, level, kind: check.mode });
  setJudgedLevel(config, s, level, nowMin);
  return { ok: true, record };
}

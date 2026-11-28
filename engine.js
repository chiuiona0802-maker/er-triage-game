/**
 * 遊戲引擎：時間推進與參賽者操作的入口
 *
 * - tick(config, state, nowMin)：把遊戲推進到 nowMin。
 *   會依「確切的時間點」一件一件處理這段期間該發生的事
 *   （事件發生、升一級、死亡、強制掛號、初次檢傷超時、未理會扣分、刷新、時間到），
 *   所以就算當機很久、10 倍速，結果都和正常速度一樣。
 * - submitTriage(...)：參賽者送出判級。
 *
 * 回傳的 notes 是給畫面響提示音、顯示訊息用的，只會包含參賽者「看得到」的事。
 */

import { initialTimeoutAt, applyInitialTimeout, refreshAt, applyRefresh, applyTriage } from './triage.js';
import {
  nextOccurAt, applyOccur, nextEscalationAt, applyEscalation, nextDeathAt, applyEventMissed,
  ignorePenaltyAt, applyIgnorePenalty, applyGameEnd,
} from './storyline.js';
import { forceRegistrationAt, applyForceRegistration } from './registration.js';
import { syncBed } from './beds.js';

/**
 * 同一個時間點有好幾件事時的處理順序（數字小的先）：
 * 事件先發生，才能被同一刻的刷新看到；先判死亡，死掉的病人就不會再刷新或扣分。
 */
const PRIORITY = {
  occur: 0, death: 1, escalation: 2, forceRegistration: 3, initialTimeout: 4, ignorePenalty: 5, refresh: 6,
};

export function tick(config, state, nowMin) {
  const notes = [];
  const end = config.rules.durationMinutes;
  const now = Math.min(nowMin, end);

  state.started = true;
  if (state.ended) return notes;

  for (;;) {
    const next = findNextTimedEvent(config, state, now);
    if (!next) break;
    const { type, patientId, atMin, eventIndex } = next;
    if (type === 'occur') applyOccur(config, state, patientId, eventIndex, atMin);
    else if (type === 'death') applyEventMissed(config, state, patientId, eventIndex, atMin, notes);
    else if (type === 'escalation') applyEscalation(config, state, patientId, eventIndex, atMin);
    else if (type === 'forceRegistration') applyForceRegistration(config, state, atMin, notes);
    else if (type === 'initialTimeout') {
      applyInitialTimeout(config, state, patientId, atMin, notes);
      syncBed(config, state, patientId, notes);
    } else if (type === 'ignorePenalty') applyIgnorePenalty(config, state, patientId, atMin, notes);
    else if (type === 'refresh') applyRefresh(config, state, patientId, atMin, notes);
  }

  if (nowMin >= end) applyGameEnd(config, state, end, notes);
  return notes;
}

/** 找出 now 之前（含）最早該發生的事 */
function findNextTimedEvent(config, state, now) {
  const end = config.rules.durationMinutes;
  let best = null;
  const consider = (type, patientId, atMin, eventIndex) => {
    if (atMin == null || !Number.isFinite(atMin) || atMin > now) return;
    // 時間到那一刻起由 applyGameEnd 統一處理
    if (atMin >= end) return;
    if (!best || atMin < best.atMin || (atMin === best.atMin && PRIORITY[type] < PRIORITY[best.type])) {
      best = { type, patientId, atMin, eventIndex };
    }
  };
  for (const p of config.patients) {
    const s = state.patients[p.id];
    const occur = nextOccurAt(p, s);
    if (occur) consider('occur', p.id, occur.atMin, occur.eventIndex);
    const death = nextDeathAt(s);
    if (death) consider('death', p.id, death.atMin, death.eventIndex);
    const esc = nextEscalationAt(s);
    if (esc) consider('escalation', p.id, esc.atMin, esc.eventIndex);
    consider('initialTimeout', p.id, initialTimeoutAt(config, s));
    consider('ignorePenalty', p.id, ignorePenaltyAt(config, s));
    consider('refresh', p.id, refreshAt(s));
  }
  consider('forceRegistration', null, forceRegistrationAt(config, state));
  return best;
}

/**
 * 參賽者送出判級（送出後鎖定）。
 * @returns {{ ok: boolean, error?: string, record?: object, notes: object[] }}
 */
export function submitTriage(config, state, patientId, level, nowMin) {
  const notes = tick(config, state, nowMin);
  const result = applyTriage(config, state, patientId, level, nowMin);
  if (result.ok) syncBed(config, state, patientId, notes);
  return { ...result, notes };
}

/**
 * 其他操作（掛號等）共用的包裝：先推進時間，再執行動作。
 * action(nowMin, notes) 回傳 { ok, ... }
 */
export function runAction(config, state, nowMin, action) {
  const notes = tick(config, state, nowMin);
  const result = action(nowMin, notes);
  return { ...result, notes };
}

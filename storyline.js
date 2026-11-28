/**
 * 故事線事件、處理時限、死亡判定、未理會扣分（純邏輯，不碰畫面）
 *
 * 重點：
 * - 故事線照「真實的遊戲時間」進行，不管參賽者有沒有看到。
 * - 事件類型（type）：
 *     critical 危急：需要治療，有時限
 *         ・給藥／器材 3 分鐘沒完成 → 病情升一級（真實級數更嚴重）＋扣分
 *         ・6 分鐘沒處理完 → 死亡（有 CPR＋AED 的事件是 5 分鐘）
 *     warning  警訊：生命徵象變差，只需要再檢傷（有時加實作站），沒有死亡倒數
 *     stable   穩定：不用處理
 *   沒寫 type 時：有處理方式 → critical，沒有 → stable。
 * - 所有時限都從事件「真正發生」的那一刻開始算，每個事件都可以個別覆寫。
 * - 分支事件（branch）：在事件發生那一刻，依前面某個事件的處理結果決定走哪一支。
 * - 45 分鐘到時還沒處理完的危急事件 → 病人死亡。
 * - 未理會：刷新顯示了「新狀況」後 3 分鐘內沒有確認或改判 → 扣分（每次刷新只扣一次）。
 */

import { findPatientConfig } from './config.js';
import { syncBed } from './beds.js';
import { inEd } from './patientState.js';

// ---------------------------------------------------------------------------
// 讀取事件內容
// ---------------------------------------------------------------------------

/** 器材項目統一成 { type, option } */
function normalizeEquipmentItem(item) {
  return typeof item === 'string' ? { type: item, option: null } : { type: item.type, option: item.option ?? null };
}

/** 事件的正確處理方式，統一格式（舊格式的 drug 也接受） */
export function treatmentOf(ev) {
  const t = ev.treatment ?? {};
  const drugs = [...(t.drugs ?? [])];
  if (t.drug) drugs.push(t.drug);
  return {
    stations: [...(t.stations ?? [])],
    drugs,
    equipment: (t.equipment ?? []).map(normalizeEquipmentItem),
    ultrasoundSite: t.ultrasoundSite ?? null,
  };
}

export function treatmentItemCount(ev) {
  const t = treatmentOf(ev);
  return t.stations.length + t.drugs.length + t.equipment.length;
}

/** 事件類型 */
export function eventType(ev) {
  return ev.type ?? (treatmentItemCount(ev) > 0 ? 'critical' : 'stable');
}

/**
 * 事件的實際內容：分支事件會依發生時決定的分支（variant）合併內容。
 * 分支還沒決定時（事件還沒發生）先用 else 分支，但這種情況不應該被畫面用到。
 */
export function effectiveEvent(patientConfig, patientState, index) {
  const base = patientConfig.storyline[index];
  if (!base.branch) return base;
  const variant = patientState?.events[index]?.variant ?? 'else';
  const { branch, ...rest } = base;
  return { ...rest, ...branch[variant] };
}

/** 藥名（「Quinine-600」→「quinine」） */
export function drugName(drugInput) {
  return String(drugInput).split('-')[0].trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// 事件狀態
// ---------------------------------------------------------------------------

/** 建立某位病人每個事件的狀態（放在遊戲狀態裡） */
export function createEventStates(patientConfig) {
  return (patientConfig.storyline ?? []).map(() => ({
    status: 'future', // future 還沒發生 / open 未處理 / handled 已處理 / missed 超時 / none 不用處理
    variant: null, // 分支事件走哪一支（then / else）
    deadlineMin: null, // 死亡時限
    escalateAtMin: null, // 升一級的時限
    escalatedAtMin: null, // 真的升級的時間
    errors: 0, // 治療做錯次數：第 1 次剩餘時間減半，第 2 次死亡
    handledAtMin: null,
    given: { drugs: [], equipment: [], stations: [] }, // 參賽者對這個事件做過的治療（每筆含 correct）
  }));
}

/** 下一個還沒發生的事件 */
export function nextOccurAt(patientConfig, patientState) {
  const i = patientState.events.findIndex((e) => e.status === 'future');
  return i < 0 ? null : { atMin: patientConfig.storyline[i].minute, eventIndex: i };
}

/** 判斷分支條件 */
function evaluateCondition(config, state, patientId, condition, atMin) {
  const p = findPatientConfig(config, patientId);
  const index = p.storyline.findIndex((ev) => ev.id === condition.event);
  if (index < 0) return false;
  const e = state.patients[patientId].events[index];
  if (condition.handled) return e.status === 'handled' && e.handledAtMin <= atMin;
  if (condition.drugGiven) {
    const name = condition.drugGiven.toLowerCase();
    // 只算「給對」的藥（藥名與劑量都正確）
    return e.given.drugs.some((g) => g.correct !== false && drugName(g.input) === name && g.atMin <= atMin);
  }
  return false;
}

/** 事件發生：決定分支、開始計時。不會產生給畫面的 notes（避免洩漏） */
export function applyOccur(config, state, patientId, index, atMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  const e = s.events[index];
  const base = p.storyline[index];
  if (base.branch) e.variant = evaluateCondition(config, state, patientId, base.branch.if, atMin) ? 'then' : 'else';

  const ev = effectiveEvent(p, s, index);
  const t = treatmentOf(ev);
  const type = eventType(ev);
  const { rules } = config;

  if (!inEd(s) || treatmentItemCount(ev) === 0 || type === 'stable') {
    e.status = 'none';
  } else if (type === 'warning') {
    e.status = 'open'; // 沒有時限，但要處理完才算成功出院
  } else {
    e.status = 'open';
    const deathMinutes =
      ev.deadlineMinutes ?? (t.stations.includes('cpr_aed') ? rules.cprDeadlineMinutes : rules.defaultDeadlineMinutes);
    e.deadlineMin = ev.minute + deathMinutes;
    if (t.drugs.length + t.equipment.length > 0) {
      e.escalateAtMin = ev.minute + (ev.escalateMinutes ?? rules.escalateMinutes);
    }
  }
  state.log.push({ atMin, patientId, action: 'eventOccurred', input: base.id ?? index, result: { variant: e.variant, status: e.status } });
}

/** 已經發生、還沒處理完的事件編號 */
export function openEventIndices(state, patientId) {
  const result = [];
  state.patients[patientId].events.forEach((e, i) => {
    if (e.status === 'open') result.push(i);
  });
  return result;
}

/**
 * 某個時間點，故事線上的真實級數。
 * 依時間順序套用：事件的 trueLevel、以及「升一級」。還沒有事件時用 initialAnswer。
 */
export function trueLevelAt(config, state, patientId, atMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  const changes = [];
  (p.storyline ?? []).forEach((base, i) => {
    if (base.minute > atMin || s.events[i].status === 'future') return;
    const ev = effectiveEvent(p, s, i);
    if (ev.trueLevel != null) changes.push({ atMin: base.minute, order: 0, set: ev.trueLevel });
    const esc = s.events[i].escalatedAtMin;
    if (esc != null && esc <= atMin) changes.push({ atMin: esc, order: 1, bump: true });
  });
  // 太早轉出而回診：每次升一級
  for (const r of s.returns ?? []) {
    if (r <= atMin) changes.push({ atMin: r, order: 1, bump: true });
  }
  changes.sort((a, b) => a.atMin - b.atMin || a.order - b.order);
  let level = p.initialAnswer;
  for (const c of changes) level = c.bump ? Math.max(1, level - 1) : c.set;
  return level;
}

// ---------------------------------------------------------------------------
// 時限：升一級、死亡
// ---------------------------------------------------------------------------

export function nextEscalationAt(s) {
  if (!inEd(s)) return null;
  let best = null;
  s.events.forEach((e, i) => {
    if (e.status === 'open' && e.escalateAtMin != null && e.escalatedAtMin == null) {
      if (!best || e.escalateAtMin < best.atMin) best = { atMin: e.escalateAtMin, eventIndex: i };
    }
  });
  return best;
}

/** 給藥／器材超過時限沒完成 → 病情升一級＋扣分（不通知畫面，見 QUESTIONS V1） */
export function applyEscalation(config, state, patientId, index, atMin) {
  state.patients[patientId].events[index].escalatedAtMin = atMin;
  state.log.push({ atMin, patientId, action: 'escalation', input: index, result: null });
}

export function nextDeathAt(s) {
  if (!inEd(s)) return null;
  let best = null;
  s.events.forEach((e, i) => {
    if (e.status === 'open' && e.deadlineMin != null && (!best || e.deadlineMin < best.atMin)) {
      best = { atMin: e.deadlineMin, eventIndex: i };
    }
  });
  return best;
}

/** 事件超過時限沒處理 → 病人死亡 */
export function applyEventMissed(config, state, patientId, eventIndex, atMin, notes) {
  state.patients[patientId].events[eventIndex].status = 'missed';
  killPatient(config, state, patientId, atMin, { type: 'missed', eventIndex }, notes);
}

/** 標記事件處理完成（第 5 階段治療模組會呼叫） */
export function markEventHandled(state, patientId, eventIndex, atMin) {
  const e = state.patients[patientId].events[eventIndex];
  if (e.status !== 'open') return false;
  e.status = 'handled';
  e.handledAtMin = atMin;
  state.log.push({ atMin, patientId, action: 'eventHandled', input: eventIndex, result: null });
  return true;
}

/** 病人死亡：停止刷新、不能再作答、釋放病床 */
export function killPatient(config, state, patientId, atMin, cause, notes) {
  const s = state.patients[patientId];
  if (!s.alive) return;
  s.alive = false;
  s.diedAtMin = atMin;
  s.deathCause = cause;
  s.awaitingConfirm = false;
  s.nextRefreshAtMin = null;
  if (s.initial.status !== 'done') s.initial.status = 'cancelled';
  state.log.push({ atMin, patientId, action: 'death', input: null, result: cause });
  notes.push({ type: 'death', patientId, atMin });
  syncBed(config, state, patientId, notes);
}

// ---------------------------------------------------------------------------
// 未理會扣分
// ---------------------------------------------------------------------------

/** 這位病人下一次「未理會扣分」的時間；沒有就回傳 null */
export function ignorePenaltyAt(config, s) {
  if (!inEd(s) || !s.awaitingConfirm) return null;
  const r = s.refreshes[s.refreshes.length - 1];
  if (!r || r.ignorePenalized || r.newEventIndices.length === 0) return null;
  return r.atMin + config.rules.ignorePenaltyMinutes;
}

export function applyIgnorePenalty(config, state, patientId, atMin, notes) {
  const s = state.patients[patientId];
  const r = s.refreshes[s.refreshes.length - 1];
  r.ignorePenalized = true;
  state.log.push({ atMin, patientId, action: 'ignorePenalty', input: null, result: { refreshAtMin: r.atMin } });
  notes.push({ type: 'ignorePenalty', patientId, atMin });
}

// ---------------------------------------------------------------------------
// 時間到
// ---------------------------------------------------------------------------

/** 45 分鐘到：還沒處理完的「危急」事件 → 病人死亡；警訊事件不會死 */
export function applyGameEnd(config, state, atMin, notes) {
  state.ended = true;
  for (const p of config.patients) {
    const s = state.patients[p.id];
    if (!inEd(s)) continue;
    const critical = openEventIndices(state, p.id).filter((i) => s.events[i].deadlineMin != null);
    if (critical.length > 0) {
      for (const i of critical) s.events[i].status = 'missed';
      killPatient(config, state, p.id, atMin, { type: 'timeUp', eventIndex: critical[0] }, notes);
    }
    s.nextRefreshAtMin = null;
  }
  state.log.push({ atMin, patientId: null, action: 'gameEnd', input: null, result: null });
  notes.push({ type: 'gameEnd', atMin });
}

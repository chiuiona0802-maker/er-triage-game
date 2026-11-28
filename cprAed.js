/**
 * CPR＋AED 實作站（純邏輯，不碰畫面、不碰鍵盤）
 *
 * 輸入是統一格式的感測器事件（見 js/sensors/sensorInput.js），時間用毫秒（真實時間）：
 *   { station: 'cpr', type: 'compression', timestamp }
 *   { station: 'aed', type: 'pad_placed', position, timestamp }
 *   { station: 'aed', type: 'touch', timestamp }      // 有人碰到病人（現在是按到任何鍵）
 *
 * 流程：
 * 1. CPR：連續 90 秒維持每分鐘 100～120 下。
 *    偏離綠色區時計時暫停；連續偏離超過 5 秒，計時歸零。
 *    速率用最近 5 次按壓的間隔換算；超過 1.5 秒沒按，速率視為 0。
 * 2. AED：兩片貼片貼對（右上胸鎖骨下方、左側胸腋中線）→ 按「分析」（5 秒）
 *    → 建議電擊 → 按「電擊」（2 秒）→ 完成。
 *    分析、等待電擊、電擊期間只要有人碰到病人就失敗（算治療做錯一次），要從貼片重來（CPR 不用重做）。
 *
 * ⚠️ 這裡用真實時間（不是遊戲時鐘），因為按壓是真人的動作，測試模式的倍速不應該影響 CPR 速率。
 */

/** AED 人體圖上可以點的位置 */
export const AED_POSITIONS = Object.freeze({
  right_upper_chest: { name: '右上胸（鎖骨下方）', correct: true },
  left_lateral_chest: { name: '左側胸（腋中線附近）', correct: true },
  left_upper_chest: { name: '左上胸', correct: false },
  right_lateral_chest: { name: '右側胸', correct: false },
  center_chest: { name: '胸骨正中', correct: false },
  upper_abdomen: { name: '上腹部', correct: false },
});

const DEFAULTS = {
  durationSeconds: 90,
  minRate: 100,
  maxRate: 120,
  offZoneResetSeconds: 5,
  rateWindow: 5, // 用最近幾次間隔算速率
  idleMs: 1500, // 超過多久沒按，速率視為 0
  analyzeMs: 5000,
  shockMs: 2000,
};

/** AED 中「不能碰觸病人」的階段 */
const DANGER_PHASES = ['analyzing', 'ready', 'shocking'];

export function createCprAedSession(cprRules = {}) {
  return {
    rules: { ...DEFAULTS, ...cprRules },
    cpr: { presses: [], goodMs: 0, offSinceMs: null, lastUpdateMs: null, done: false, resets: 0 },
    aed: { pads: [], phase: 'idle', phaseStartMs: null, failures: 0 },
    completed: false,
  };
}

// ---------------------------------------------------------------------------
// CPR
// ---------------------------------------------------------------------------

/** 目前的按壓速率（次／分鐘） */
export function cprRate(session, nowMs) {
  const { presses } = session.cpr;
  const { rateWindow, idleMs } = session.rules;
  if (presses.length < 2) return 0;
  const last = presses[presses.length - 1];
  if (nowMs - last > idleMs) return 0;
  // 從最後一次往回取間隔；遇到超過 1.5 秒的停頓就停止（停頓前的節奏不算），
  // 這樣停一下再繼續按，速率會馬上恢復，不會被停頓拖累
  const intervals = [];
  for (let i = presses.length - 1; i > 0 && intervals.length < rateWindow; i--) {
    const gap = presses[i] - presses[i - 1];
    if (gap > idleMs) break;
    intervals.push(gap);
  }
  if (intervals.length === 0) return 0;
  const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  return avgInterval > 0 ? 60000 / avgInterval : 0;
}

export function isInZone(session, rate) {
  return rate >= session.rules.minRate && rate <= session.rules.maxRate;
}

/** 依時間推進 CPR 計時（呼叫越頻繁越準；畫面每 0.1 秒、每次按壓都會呼叫） */
function updateCpr(session, nowMs) {
  const c = session.cpr;
  if (c.done) return;
  if (c.lastUpdateMs == null) c.lastUpdateMs = nowMs;
  const dt = Math.max(0, nowMs - c.lastUpdateMs);
  const inZone = isInZone(session, cprRate(session, nowMs));
  if (inZone) {
    c.goodMs += dt;
    c.offSinceMs = null;
  } else {
    if (c.offSinceMs == null) c.offSinceMs = c.lastUpdateMs;
    if (nowMs - c.offSinceMs >= session.rules.offZoneResetSeconds * 1000) {
      if (c.goodMs > 0) c.resets += 1;
      c.goodMs = 0;
      c.offSinceMs = nowMs;
    }
  }
  c.lastUpdateMs = nowMs;
  if (c.goodMs >= session.rules.durationSeconds * 1000) {
    c.goodMs = session.rules.durationSeconds * 1000;
    c.done = true;
  }
}

// ---------------------------------------------------------------------------
// AED
// ---------------------------------------------------------------------------

export function padsCorrect(session) {
  const pads = session.aed.pads;
  return pads.length === 2 && pads.every((p) => AED_POSITIONS[p]?.correct);
}

/** 按「分析」 */
export function startAnalyze(session, nowMs) {
  if (session.completed) return { ok: false, error: '已完成' };
  if (!session.cpr.done) return { ok: false, error: '請先完成 90 秒 CPR' };
  if (session.aed.phase !== 'idle') return { ok: false, error: 'AED 正在運作中' };
  if (session.aed.pads.length < 2) return { ok: false, error: '請貼上兩片貼片' };
  if (!padsCorrect(session)) return { ok: false, error: '貼片位置不正確，AED 無法分析' };
  session.aed.phase = 'analyzing';
  session.aed.phaseStartMs = nowMs;
  return { ok: true };
}

/** 按「電擊」 */
export function shock(session, nowMs) {
  if (session.aed.phase !== 'ready') return { ok: false, error: '還不能電擊' };
  session.aed.phase = 'shocking';
  session.aed.phaseStartMs = nowMs;
  return { ok: true };
}

function failAed(session) {
  session.aed.failures += 1;
  session.aed.phase = 'idle';
  session.aed.phaseStartMs = null;
  session.aed.pads = []; // 從貼片步驟重來
}

// ---------------------------------------------------------------------------
// 對外：感測器事件、時間推進、顯示資料
// ---------------------------------------------------------------------------

/**
 * 處理一個感測器事件。
 * @returns {'fail' | null} 'fail' 代表 AED 期間碰到病人（呼叫端要記一次治療做錯）
 */
export function handleSensorEvent(session, event) {
  if (session.completed) return null;
  const t = event.timestamp;
  const danger = DANGER_PHASES.includes(session.aed.phase);

  // AED 分析／電擊期間：任何碰觸（包含按壓）都算失敗
  if (danger && (event.type === 'touch' || event.type === 'compression')) {
    failAed(session);
    return 'fail';
  }
  if (event.station === 'cpr' && event.type === 'compression') {
    updateCpr(session, t);
    if (!session.cpr.done) session.cpr.presses.push(t);
    if (session.cpr.presses.length > 50) session.cpr.presses.splice(0, session.cpr.presses.length - 50);
    updateCpr(session, t);
  } else if (event.station === 'aed' && event.type === 'pad_placed' && session.aed.phase === 'idle') {
    const pads = session.aed.pads;
    const i = pads.indexOf(event.position);
    if (i >= 0) pads.splice(i, 1); // 再點一次 = 撕掉
    else if (pads.length < 2 && event.position in AED_POSITIONS) pads.push(event.position);
  }
  return null;
}

/**
 * 推進時間（畫面每 0.1 秒呼叫）。
 * @returns {'success' | null} 'success' 代表電擊完成，整個實作站成功
 */
export function updateSession(session, nowMs) {
  if (session.completed) return null;
  updateCpr(session, nowMs);
  const a = session.aed;
  if (a.phase === 'analyzing' && nowMs - a.phaseStartMs >= session.rules.analyzeMs) {
    a.phase = 'ready';
    a.phaseStartMs = nowMs;
  } else if (a.phase === 'shocking' && nowMs - a.phaseStartMs >= session.rules.shockMs) {
    a.phase = 'done';
    session.completed = true;
    return 'success';
  }
  return null;
}

/** 畫面要顯示的資料 */
export function sessionView(session, nowMs) {
  const rate = cprRate(session, nowMs);
  const c = session.cpr;
  return {
    rate: Math.round(rate),
    inZone: isInZone(session, rate),
    minRate: session.rules.minRate,
    maxRate: session.rules.maxRate,
    progressMs: c.goodMs,
    targetMs: session.rules.durationSeconds * 1000,
    offZoneMs: c.offSinceMs == null || c.done ? 0 : Math.max(0, nowMs - c.offSinceMs),
    offZoneLimitMs: session.rules.offZoneResetSeconds * 1000,
    resets: c.resets,
    cprDone: c.done,
    pads: [...session.aed.pads],
    padsCorrect: padsCorrect(session),
    phase: session.aed.phase,
    danger: DANGER_PHASES.includes(session.aed.phase),
    canAnalyze: c.done && session.aed.phase === 'idle' && padsCorrect(session),
    failures: session.aed.failures,
    completed: session.completed,
  };
}

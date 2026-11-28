/**
 * 病人頁顯示資料
 *
 * ⚠️ 防洩漏規則：只能放參賽者「已經看得到」的資訊——
 * 已刷新的生命徵象與事件、自己送出的判級、已解鎖的病歷。
 * 不能放：還沒刷新的事件、真實級數、正確答案、密碼、身分證末碼、處理方式。
 * 判級對錯也不顯示（遊戲結束後才在成績頁公布）。
 */

import { canTriage, isArrived } from './triage.js';
import { VITAL_KEYS, findPatientConfig } from './config.js';
import { hasBed, wantsBed } from './beds.js';
import { ignorePenaltyAt, effectiveEvent } from './storyline.js';
import { isRecordUnlocked, cooldownLeft } from './registration.js';
import { canTreat, equipmentCooldownLeft, stationAvailability, STATION_NAMES } from './treatment.js';
import { canChooseDisposition } from './disposition.js';
import { canGuessIdentity } from './identity.js';

/** 目前參賽者看得到的生命徵象 { HR: 128, BP: '82/50', ... }，看不到的不會出現 */
export function visibleVitals(patientConfig, patientState) {
  if (patientState.refreshes.length === 0) {
    const result = {};
    for (const key of patientConfig.initialVisible ?? VITAL_KEYS) {
      if (key in (patientConfig.initialVitals ?? {})) result[key] = patientConfig.initialVitals[key];
    }
    return result;
  }
  // 第一次刷新之後：全部生命徵象，再依序套上已顯示事件的變化
  const result = { ...(patientConfig.initialVitals ?? {}) };
  for (let i = 0; i < patientState.revealedCount; i++) {
    Object.assign(result, effectiveEvent(patientConfig, patientState, i).vitals ?? {});
  }
  return result;
}

/**
 * 病歷：字串或 { 標題: 內容 } 都可以，統一成 [{ title, text }]。
 * 內容是陣列時（例如「就診記錄」）變成 { title, list: [...] }。
 */
export function medicalRecordItems(record) {
  if (record == null) return [];
  if (typeof record === 'string') return [{ title: '病歷', text: record }];
  return Object.entries(record).map(([title, value]) =>
    Array.isArray(value) ? { title, list: value.map(String) } : { title, text: String(value) });
}

export function dispositionName(config, id) {
  return config.rules.dispositions?.find((d) => d.id === id)?.name ?? id;
}

/** 病患身分作答區要顯示的資料：能不能作答、自己送出的答案（不含對錯、不含正確答案） */
export function identityView(config, state, patientId, nowMin) {
  const s = state.patients[patientId];
  const check = canGuessIdentity(config, state, patientId, nowMin);
  return {
    canGuess: check.ok,
    reason: check.ok ? null : check.reason,
    submitted: s.identityGuess ? s.identityGuess.input : null,
  };
}

const msLeft = (atMin, nowMin) => (atMin == null ? null : Math.max(0, (atMin - nowMin) * 60000));

export function buildPatientView(config, state, patientId, nowMin) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  const arrived = state.started && isArrived(p, nowMin);
  const triage = canTriage(config, state, patientId, nowMin);

  // 事件只標示「在第幾分鐘刷新時看到」，不標示故事線上真正發生的時間
  const events = [];
  for (const r of s.refreshes) {
    for (const i of r.newEventIndices) {
      events.push({ seenAtMin: r.atMin, description: effectiveEvent(p, s, i).description });
    }
  }

  const initialPending = arrived && s.alive && s.initial.status === 'pending';
  const recordUnlocked = isRecordUnlocked(s);

  return {
    id: p.id,
    displayName: p.displayName,
    arrived,
    alive: s.alive,
    // 死亡立刻顯示，但不顯示死因（死因可能是還沒刷新的事件，成績頁才公布）
    diedAtMin: s.alive ? null : s.diedAtMin,
    hasBed: hasBed(state, patientId),
    noBed: wantsBed(config, s) && !hasBed(state, patientId),
    chiefComplaint: arrived ? p.chiefComplaint : null,
    judgedLevel: s.judgedLevel,
    vitals: arrived ? visibleVitals(p, s) : {},
    events,
    refreshCount: s.refreshes.length,
    lastRefreshHadNewEvents: s.refreshes.length > 0 && s.refreshes[s.refreshes.length - 1].newEventIndices.length > 0,
    initialStatus: s.initial.status,
    initialCountdownMs: initialPending ? msLeft(config.rules.initialTriageEndMinute, nowMin) : null,
    awaitingConfirm: s.awaitingConfirm,
    ignoreInMs: msLeft(ignorePenaltyAt(config, s), nowMin),
    refreshInMs: msLeft(s.nextRefreshAtMin, nowMin),
    canTriage: triage.ok,
    triageMode: triage.mode ?? null,
    triageBlockedReason: triage.ok ? null : triage.reason,
    // 自己送出過的判級（不含正確答案）
    triageHistory: s.triageLog.map((r) => ({ atMin: r.atMin, level: r.level, kind: r.kind })),

    // ---- 離院、去向（不透露正確答案與是否已穩定）----
    left: s.left ? { atMin: s.left.atMin, choiceName: dispositionName(config, s.left.choice) } : null,
    disposition: (() => {
      const d = canChooseDisposition(config, state, patientId, nowMin);
      return { canChoose: d.ok, reason: d.ok ? null : d.reason, options: config.rules.dispositions ?? [] };
    })(),
    returns: s.returns.length,

    // ---- 病患身分（不含正確答案）----
    identity: identityView(config, state, patientId, nowMin),

    // ---- 掛號 ----
    registration: s.registration,

    // ---- 治療（不顯示還需要幾項、需要什麼，只顯示自己做對的項目）----
    treatment: (() => {
      const t = canTreat(config, state, patientId, nowMin);
      const e = t.ok ? s.events[t.eventIndex] : null;
      return {
        canTreat: t.ok,
        reason: t.ok ? null : t.reason,
        eventDescription: t.ok ? effectiveEvent(p, s, t.eventIndex).description : null,
        accepted: e
          ? [
              ...e.given.drugs.filter((g) => g.correct).map((g) => `給藥 ${g.label ?? g.input}`),
              ...e.given.equipment.filter((g) => g.correct).map((g) => `器材 ${g.type}${g.option ? `（${g.option}）` : ''}`),
              ...e.given.stations.filter((g) => g.correct).map((g) => `實作站 ${STATION_NAMES[g.station] ?? g.station}`),
            ]
          : [],
        errors: e ? e.errors : 0,
        // 實作站按鈕：能不能用、不能用的原因
        stations: Object.keys(STATION_NAMES).map((id) => {
          const st = stationAvailability(config, state, patientId, id, nowMin);
          return { id, name: STATION_NAMES[id], available: st.ok, reason: st.ok ? null : st.reason };
        }),
        equipmentCooldownMs: equipmentCooldownLeft(state, nowMin) * 60000,
      };
    })(),
    medicalRecord: recordUnlocked ? medicalRecordItems(p.medicalRecord) : null,
  };
}

/**
 * 掛號櫃台顯示資料：全隊共用的冷卻與提示次數、已打開的掛號視窗。
 * 不含任何密碼或末 5 碼。
 */
export function buildRegistrationView(config, state, nowMin) {
  return {
    cooldownAMs: cooldownLeft(state, 'a', nowMin) * 60000,
    cooldownBMs: cooldownLeft(state, 'b', nowMin) * 60000,
    abHintsLeft: state.reg.abHintsLeft,
    abHints: state.reg.abHints.map((h) => ({
      displayName: findPatientConfig(config, h.patientId).displayName, guess: h.guess, a: h.a, b: h.b,
    })),
    forceAtMin: config.rules.forceRegistrationMinute,
    forced: state.reg.forced,
    patients: config.patients.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      alive: state.patients[p.id].alive,
      registration: state.patients[p.id].registration,
      identity: identityView(config, state, p.id, nowMin),
      // 解鎖歷史病例之後才給病歷
      medicalRecord: isRecordUnlocked(state.patients[p.id]) ? medicalRecordItems(p.medicalRecord) : null,
      // 解鎖視窗的題目（題目本身不是答案，可以顯示）
      puzzle: p.registration.puzzle
        ? {
          title: p.registration.puzzle.title ?? '',
          hint: p.registration.puzzle.hint ?? '',
          images: p.registration.puzzle.images ?? [],
          layout: p.registration.puzzle.layout === 'row' ? 'row' : 'column', // row：圖片左右並排
          intro: p.registration.puzzle.intro ?? '',
          task: p.registration.puzzle.task ?? '',
          code: p.registration.puzzle.code ?? [],
          questions: p.registration.puzzle.questions ?? [], // 問答題的題目（不含答案）
          outputTitle: p.registration.puzzle.outputTitle ?? '輸出',
          output: p.registration.puzzle.output ?? [],
          note: p.registration.puzzle.note ?? '',
          runnable: Boolean(p.registration.puzzle.runnable), // 程式碼可以修改、執行
          answerFormat: p.registration.puzzle.answerFormat ?? '', // 密碼要怎麼輸入
          expectedTitle: p.registration.puzzle.expectedTitle ?? '正確輸出',
          expected: p.registration.puzzle.expected ?? [], // 正確的輸出（讓參賽者對照）
          fileName: p.registration.puzzle.fileName ?? 'main.py',
        }
        : null,
    })),
  };
}

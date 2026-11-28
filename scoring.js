/**
 * 計分（純邏輯，不碰畫面）
 *
 * 分數全部從遊戲狀態「重新算出來」，不另外存，所以改了 rules.json 的分數重新整理就會套用，
 * 也不會有算錯累加的問題。
 *
 * | 項目       | 規則                                         | 設定（rules.scoring） |
 * |------------|----------------------------------------------|-----------------------|
 * | 級數判斷   | 每一次檢傷判對                               | triageCorrect（判錯 triageWrong；判太輕／太重另外加減 underTriageExtra／overTriageExtra） |
 * | 掛號       | 掛號成功（強制掛號不給分）                   | registration          |
 * | 病患身分   | 看病歷猜出病人的真實身分（一次機會）         | identity              |
 * | 治療       | 每個事件處理完成（開關 treatmentEnabled）    | treatment             |
 * | 出院       | 時間結束時存活，且所有已發生的事件都處理完成 | discharge             |
 * | 去向       | 去向判對                                     | disposition           |
 * | 給藥超時   | 給藥／器材 3 分鐘沒完成（升一級）            | escalation            |
 * | 太早出院   | 病人回診                                     | earlyDischarge        |
 * | 未理會     | 刷新後 3 分鐘沒理會                          | ignore                |
 * | 死亡       | 病人死亡                                     | death                 |
 */

import { findPatientConfig } from './config.js';
import { effectiveEvent } from './storyline.js';

export const SCORE_ITEMS = Object.freeze([
  { key: 'triage', name: '級數判斷' },
  { key: 'registration', name: '掛號' },
  { key: 'identity', name: '病患身分' },
  { key: 'treatment', name: '治療' },
  { key: 'discharge', name: '成功出院' },
  { key: 'disposition', name: '去向' },
  { key: 'escalation', name: '給藥超時（升級）' },
  { key: 'earlyDischarge', name: '太早出院（回診）' },
  { key: 'ignore', name: '未理會' },
  { key: 'death', name: '死亡' },
]);

/** 一次判級的分數 */
export function triagePoints(scoring, record) {
  if (record.kind === 'timeout') return 0;
  if (record.correct) return scoring.triageCorrect;
  // 級數數字越大越輕：判的數字比答案大 = 判太輕
  const extra = record.level > record.correctLevel ? scoring.underTriageExtra ?? 0 : scoring.overTriageExtra ?? 0;
  return (scoring.triageWrong ?? 0) + extra;
}

/** 成功出院：時間結束時存活，且所有已發生的事件都處理完成（沒有超時、沒有未處理） */
export function isSuccessfulDischarge(patientState) {
  if (!patientState.alive) return false;
  return patientState.events.every((e) => e.status === 'handled' || e.status === 'none' || e.status === 'future');
}

/**
 * 計算完整成績。
 * @returns {{ total, items: {key: {count, points}}, patients: [...] }}
 */
export function computeScore(config, state) {
  const sc = config.rules.scoring;
  const items = Object.fromEntries(SCORE_ITEMS.map((i) => [i.key, { count: 0, points: 0 }]));
  const add = (key, points, count = 1) => {
    items[key].count += count;
    items[key].points += points;
  };
  const countLog = (action, patientId) =>
    state.log.filter((l) => l.action === action && l.patientId === patientId).length;

  const patients = config.patients.map((p) => {
    const s = state.patients[p.id];
    let subtotal = 0;
    const addP = (key, points, count = 1) => {
      add(key, points, count);
      subtotal += points;
    };

    // 級數判斷
    const triage = s.triageLog.map((r) => ({ ...r, points: triagePoints(sc, r) }));
    for (const r of triage) {
      items.triage.count += r.correct ? 1 : 0;
      items.triage.points += r.points;
      subtotal += r.points;
    }

    if (s.registration === 'registered') addP('registration', sc.registration);
    if (s.identityGuess?.correct) addP('identity', sc.identity ?? 0);
    if (sc.treatmentEnabled) {
      const handled = s.events.filter((e) => e.status === 'handled').length;
      if (handled) addP('treatment', sc.treatment * handled, handled);
    }
    const discharged = state.ended && isSuccessfulDischarge(s);
    if (discharged) addP('discharge', sc.discharge);
    if (s.left?.correct) addP('disposition', sc.disposition);

    const escalations = countLog('escalation', p.id);
    if (escalations) addP('escalation', sc.escalation * escalations, escalations);
    const early = countLog('earlyDischarge', p.id);
    if (early) addP('earlyDischarge', sc.earlyDischarge * early, early);
    const ignores = countLog('ignorePenalty', p.id);
    if (ignores) addP('ignore', sc.ignore * ignores, ignores);
    if (!s.alive) addP('death', sc.death);

    const dispositionName = (id) => config.rules.dispositions?.find((d) => d.id === id)?.name ?? id;
    return {
      id: p.id,
      displayName: p.displayName,
      realName: p.realName ?? null, // 真實身分：遊戲結束後才在成績頁公布
      alive: s.alive,
      diedAtMin: s.diedAtMin,
      deathReason: s.deathCause ? deathReasonText(p, s) : null,
      registration: s.registration,
      identity: s.identityGuess ? { input: s.identityGuess.input, correct: s.identityGuess.correct } : null,
      triage,
      discharged,
      disposition: {
        answer: p.disposition ? dispositionName(p.disposition.answer) : null,
        chosen: s.left ? dispositionName(s.left.choice) : null,
        correct: s.left?.correct ?? null,
        returns: s.returns.length,
      },
      escalations,
      ignores,
      subtotal,
    };
  });

  const total = Object.values(items).reduce((sum, i) => sum + i.points, 0);
  return { total, items, patients };
}

function deathReasonText(p, s) {
  const ev = s.deathCause.eventIndex != null ? effectiveEvent(p, s, s.deathCause.eventIndex) : null;
  const what = ev?.description ? `「${ev.description}」` : '';
  return {
    missed: `${what}超過時限沒有處理`,
    timeUp: `時間結束時${what}還沒處理完`,
    treatmentError: `${what}治療做錯兩次`,
  }[s.deathCause.type] ?? '死亡';
}

/**
 * 某一筆操作紀錄造成的分數變化（匯出紀錄用）。
 * 「成功出院」要等遊戲結束才知道，記在 gameEnd 那一筆。
 */
export function logScoreDelta(config, state, entry) {
  const sc = config.rules.scoring;
  switch (entry.action) {
    case 'triage':
      return triagePoints(sc, { kind: entry.result.kind, correct: entry.result.correct, level: entry.input, correctLevel: entry.result.correctLevel });
    case 'regB':
      return entry.result.scored ? sc.registration : 0;
    case 'identity':
      return entry.result.correct ? sc.identity ?? 0 : 0;
    case 'eventHandled':
      return sc.treatmentEnabled ? sc.treatment : 0;
    case 'disposition':
      return entry.result.correct ? sc.disposition : 0;
    case 'escalation':
      return sc.escalation;
    case 'earlyDischarge':
      return sc.earlyDischarge;
    case 'ignorePenalty':
      return sc.ignore;
    case 'death':
      return sc.death;
    case 'gameEnd':
      return sc.discharge * Object.values(state.patients).filter((s) => isSuccessfulDischarge(s)).length;
    default:
      return 0;
  }
}

/**
 * 儀表板顯示資料
 *
 * 把「設定檔＋遊戲狀態＋目前時間」整理成畫面要顯示的資料。
 *
 * ⚠️ 防洩漏規則：這裡產生的資料會送到投影幕視窗，
 * 只能放參賽者「已經可以看到」的資訊。
 * 絕對不能放故事線、正確答案、密碼、還沒刷新的事件。
 */

import { countEquipment } from './game.js';
import { hasBed, patientsWithoutBed } from './beds.js';
import { ignorePenaltyAt } from './storyline.js';
import { computeScore } from './scoring.js';

/**
 * @param {object} config   設定檔
 * @param {object} state    遊戲狀態
 * @param {number} nowMin   目前遊戲分鐘
 * @param {string} clockStatus 時鐘狀態（idle / running / paused）
 */
export function buildDashboardView(config, state, nowMin, clockStatus) {
  const { rules } = config;
  const durationMin = rules.durationMinutes;
  const remainingMs = Math.max(0, (durationMin - nowMin) * 60000);

  const noBedIds = patientsWithoutBed(config, state);

  const cards = config.patients.map((p) => {
    const s = state.patients[p.id];
    const arrived = clockStatus !== 'idle' && state.started !== false && nowMin >= p.arrivalMinute;
    const initialActive = arrived && s.alive && s.initial.status === 'pending';
    const refreshInMs =
      s.nextRefreshAtMin == null ? null : Math.max(0, (s.nextRefreshAtMin - nowMin) * 60000);
    return {
      id: p.id,
      displayName: p.displayName,
      arrived,
      // 主訴是到院時就看得到的資訊；還沒到院就不顯示
      chiefComplaint: arrived ? p.chiefComplaint : null,
      judgedLevel: s.judgedLevel,
      initialStatus: arrived ? s.initial.status : null,
      // 初次檢傷：前 10 分鐘內要完成
      initialCountdownMs: initialActive ? Math.max(0, (rules.initialTriageEndMinute - nowMin) * 60000) : null,
      awaitingConfirm: Boolean(s.awaitingConfirm),
      refreshInMs,
      // 未理會倒數：刷新顯示了新狀況後，幾分鐘內要回應（不然扣分）
      ignoreInMs: (() => {
        const at = ignorePenaltyAt(config, s);
        return at == null ? null : Math.max(0, (at - nowMin) * 60000);
      })(),
      // 待處理：正在初次檢傷倒數，或刷新後還沒確認
      pendingAction: initialActive || Boolean(s.awaitingConfirm),
      hasBed: hasBed(state, p.id),
      noBed: noBedIds.includes(p.id), // 判一、二級但急救床已滿
      registration: s.registration, // none / windowOpen / registered / forced
      leftAs: s.left ? (rules.dispositions?.find((d) => d.id === s.left.choice)?.name ?? s.left.choice) : null,
      alive: s.alive,
    };
  });


  const equipment = Object.entries(countEquipment(config.equipment, state.usedSerials)).map(
    ([type, n]) => ({ type, remaining: n.remaining, total: n.total }),
  );

  return {
    clockStatus,
    remainingMs,
    timeUp: clockStatus !== 'idle' && remainingMs === 0,
    beds: {
      total: state.beds.length,
      used: state.beds.filter((id) => id != null).length,
      occupants: state.beds.map((id) => (id == null ? null : config.patients.find((p) => p.id === id).displayName)),
      overflow: noBedIds.length > 0, // 有人判一、二級卻沒有床 → 顯示「急救床已滿」
    },
    equipment,
    cards,
    // 遊戲結束後才公布總分（投影幕也會顯示）
    finalScore: state.ended ? computeScore(config, state).total : null,
  };
}

/** 毫秒 → 「mm:ss」 */
export function formatMs(ms) {
  // 減去極小值，避免小數誤差讓剛好 10 秒顯示成 00:11
  const totalSec = Math.max(0, Math.ceil(ms / 1000 - 1e-6));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 遊戲分鐘 → 「mm:ss」（例如 12.5 → 12:30） */
export function formatMin(min) {
  const totalSec = Math.round(min * 60);
  return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
}

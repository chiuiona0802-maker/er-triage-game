/**
 * 遊戲狀態
 *
 * 規則：遊戲狀態只能是「純資料」（可以 JSON.stringify），方便自動存檔。
 * 所有時間都用「遊戲分鐘」（可以有小數），例如 1.5 = 第 1 分 30 秒。
 */

import { createEventStates } from './storyline.js';
import { createRegistrationState, RegStatus } from './registration.js';

/** 建立一場新遊戲的初始狀態 */
export function createInitialState(config) {
  const patients = {};
  for (const p of config.patients) {
    patients[p.id] = {
      id: p.id,
      alive: true,
      diedAtMin: null,
      deathCause: null, // { type: 'missed' | 'timeUp' | 'treatmentError', eventIndex }
      left: null, // 離開急診：{ atMin, choice, correct }
      returns: [], // 太早轉出而回診的時間（每次真實級數升一級）

      // ---- 掛號 ----
      registration: RegStatus.NONE, // none / windowOpen / registered / forced
      registeredAtMin: null,
      identityGuess: null, // 病患身分作答：{ input, atMin, correct }（只能一次）

      // ---- 檢傷 ----
      judgedLevel: null, // 參賽者目前判的級數（還沒判是 null）
      initial: { status: 'pending' }, // pending 待初次檢傷 / done 已完成 / cancelled 死亡取消
      nextRefreshAtMin: null, // 下一次刷新的時間；等待確認時是 null
      awaitingConfirm: false, // 已刷新、等參賽者確認或改判
      revealedCount: 0, // 故事線前幾個事件已經顯示給參賽者
      refreshes: [], // 每次刷新：{ atMin, newEventIndices, trueLevel, ignorePenalized }
      triageLog: [], // 每次判級（送出後不能修改）

      // ---- 故事線事件的狀態（和 storyline 一一對應）----
      events: createEventStates(p),
    };
  }
  return {
    started: false,
    ended: false,
    patients,
    beds: Array(config.rules.beds?.count ?? 2).fill(null), // 每張床躺的病人 id，空床是 null
    reg: createRegistrationState(config.rules), // 全隊共用的掛號資料（冷卻、提示次數）
    usedSerials: [], // 已經用掉的器材序號
    equipmentCooldownUntil: 0, // 輸入不存在的序號後，冷卻到第幾分鐘
    log: [], // 全部操作紀錄（第 8 階段匯出）
  };
}

/** 依器材種類計算剩餘數量，例如 { 點滴: { total: 3, remaining: 2 } } */
export function countEquipment(equipment, usedSerials) {
  const used = new Set(usedSerials);
  const result = {};
  for (const [serial, type] of Object.entries(equipment)) {
    if (serial.startsWith('_')) continue;
    if (!(type in result)) result[type] = { total: 0, remaining: 0 };
    result[type].total += 1;
    if (!used.has(serial)) result[type].remaining += 1;
  }
  return result;
}

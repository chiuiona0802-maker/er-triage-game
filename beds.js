/**
 * 急救區病床（純邏輯）
 *
 * 規則【預設】：
 * - 病人被判一、二級（rules.beds.occupyLevels）時佔一張床，床有 rules.beds.count 張。
 * - 床滿時，再被判一、二級的病人沒有床，畫面顯示「急救床已滿」（提示有人判太重了）。
 * - 改判三級以下或死亡時釋放病床。
 * - 床空出來時「不會」自動補位：沒床的病人要在下一次判級時再判一、二級才會拿到床。
 * - 實作站只能對有床的病人使用（第 6 階段）。
 */

import { inEd } from './patientState.js';

function occupyLevels(config) {
  return config.rules.beds?.occupyLevels ?? [1, 2];
}

/** 這位病人「應該」佔床嗎（判一、二級且存活） */
export function wantsBed(config, patientState) {
  return inEd(patientState) && occupyLevels(config).includes(patientState.judgedLevel);
}

export function hasBed(state, patientId) {
  return state.beds.includes(patientId);
}

/**
 * 判級或死亡之後呼叫：依目前級數拿床或還床。
 * 只在「這次判級」時拿床，不會因為別人還床而自動補位。
 */
export function syncBed(config, state, patientId, notes) {
  const s = state.patients[patientId];
  const index = state.beds.indexOf(patientId);
  if (wantsBed(config, s)) {
    if (index >= 0) return; // 已經有床，繼續用
    const free = state.beds.indexOf(null);
    if (free >= 0) {
      state.beds[free] = patientId;
      notes.push({ type: 'bedAssigned', patientId, bed: free + 1 });
    } else {
      notes.push({ type: 'bedFull', patientId });
    }
  } else if (index >= 0) {
    state.beds[index] = null;
    notes.push({ type: 'bedReleased', patientId, bed: index + 1 });
  }
}

/** 判一、二級但沒有床的病人 */
export function patientsWithoutBed(config, state) {
  return Object.values(state.patients)
    .filter((s) => wantsBed(config, s) && !hasBed(state, s.id))
    .map((s) => s.id);
}

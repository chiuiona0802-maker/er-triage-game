/**
 * 救治：給藥、器材序號、治療做錯規則（純邏輯，不碰畫面）
 *
 * 規則：
 * - 只能處理「已經刷新顯示、還沒處理完」的事件；而且要先對這次刷新完成判級。
 * - 每個事件的處理是 1～2 項（藥、器材、實作站），全部給對才算完成，順序不限。
 * - 治療做錯：第 1 次 → 該事件剩餘的處理時間減半；第 2 次 → 病人死亡。
 *   多輸入一項錯的藥、輸入種類不對的器材、器材選項選錯，都算做錯。
 * - 器材序號：每個只能用一次（用過就扣庫存，做錯也一樣用掉）；
 *   不存在的序號 → 拒絕並冷卻 10 秒（不算做錯）。
 * - 以下「不算做錯」，只是拒絕：格式不對、重複給同一個正確的藥、目前沒有要處理的狀況、還沒檢傷。
 *
 * 實作站（超音波、CPR＋AED）的結果由第 6 階段呼叫 recordStationResult()。
 */

import { findPatientConfig } from './config.js';
import { effectiveEvent, treatmentOf, markEventHandled, killPatient } from './storyline.js';
import { normalizeCode } from './registration.js';

// ---------------------------------------------------------------------------
// 輸入整理
// ---------------------------------------------------------------------------

/**
 * 藥物輸入 → { name, dose, key }；格式不對回傳 null。
 * 不分大小寫、全形半形，各種破折號都當作「-」，數字劑量 1.0 和 1 視為相同。
 */
/** 顯示用的藥名：「Epinephrine（腎上腺素）1」 */
export function drugLabel(drug) {
  const name = drug.code ? `${drug.name}${drug.zh ? `（${drug.zh}）` : ''}` : drug.name;
  return `${name} ${drug.dose}`;
}

export function parseDrug(input) {
  const text = String(input ?? '')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[‐‑‒–—―−ー]/g, '-')
    .trim();
  const m = text.match(/^(.+?)\s*-\s*(.+)$/);
  if (!m) return null;
  const name = m[1].trim().toLowerCase();
  let dose = m[2].replace(/\s+/g, '').toLowerCase();
  if (/^\d+(\.\d+)?$/.test(dose)) dose = String(Number(dose));
  if (!name || !dose) return null;
  return { name, dose, key: `${name}-${dose}` };
}

/** 查器材序號是什麼物品（不分大小寫、全形半形）；查不到回傳 null。不會透露是否已用過 */
export function lookupEquipmentSerial(config, serial) {
  const key = normalizeCode(serial);
  if (!key || key.startsWith('_')) return null;
  const type = config.equipment[key];
  return type ? { serial: key, type } : null;
}

/** 查藥品代號（不分大小寫、全形半形）；查不到回傳 null */
export function lookupDrugCode(config, code) {
  const key = normalizeCode(code);
  const info = config.drugs?.[key];
  return info ? { code: key, name: info.name, zh: info.zh ?? '' } : null;
}

/**
 * 參賽者輸入的藥物 → { code, name, zh, dose, key }。
 * 有藥品代號表（config/drugs.json）時，輸入「代號-劑量」（例如 C6M4-1）；
 * 沒有代號表時（例如單元測試），直接輸入「英文藥名-劑量」。
 * @returns {{ ok: true, drug } | { ok: false, error }}
 */
export function resolveDrugInput(config, input) {
  const parsed = parseDrug(input);
  const hasCatalog = Object.keys(config.drugs ?? {}).length > 0;
  if (!parsed) {
    return { ok: false, error: hasCatalog
      ? '格式錯誤，請輸入「藥品代號-劑量」，例如 X0X0-123'
      : '格式錯誤，請輸入「英文藥名-劑量」，例如 Acetaminophen-500' };
  }
  if (!hasCatalog) return { ok: true, drug: { code: null, name: parsed.name, zh: '', dose: parsed.dose, key: parsed.key } };
  const info = lookupDrugCode(config, parsed.name);
  if (!info) return { ok: false, error: `查無藥品代號「${normalizeCode(parsed.name)}」，請對照醫療秘笈藥品右上角的方框` };
  const name = info.name.toLowerCase();
  return { ok: true, drug: { ...info, dose: parsed.dose, key: `${name}-${parsed.dose}` } };
}

// ---------------------------------------------------------------------------
// 查詢
// ---------------------------------------------------------------------------

/**
 * 目前可以處理的事件：已經刷新顯示、還沒處理完的最早一個。
 * 參賽者還沒看到的事件不會被選到（就算它已經發生），避免洩漏。
 */
export function currentTreatableEvent(state, patientId) {
  const s = state.patients[patientId];
  for (let i = 0; i < s.revealedCount; i++) {
    if (s.events[i].status === 'open') return i;
  }
  return null;
}

/** 這個事件需要的器材（含 levelEquipment：判到某級數時額外需要的器材） */
export function requiredEquipment(patientConfig, patientState, eventIndex) {
  const ev = effectiveEvent(patientConfig, patientState, eventIndex);
  const extra = (patientConfig.levelEquipment?.[String(patientState.judgedLevel)] ?? []).map((type) => ({ type, option: null }));
  return [...treatmentOf(ev).equipment, ...extra];
}

/** 還沒完成的項目 { drugs: [key], equipment: [{type, option}], stations: [id] } */
export function remainingItems(config, state, patientId, eventIndex) {
  const p = findPatientConfig(config, patientId);
  const s = state.patients[patientId];
  const e = s.events[eventIndex];
  const t = treatmentOf(effectiveEvent(p, s, eventIndex));

  const drugs = t.drugs.map((d) => parseDrug(d).key);
  for (const g of e.given.drugs.filter((x) => x.correct)) {
    const i = drugs.indexOf(parseDrug(g.input).key);
    if (i >= 0) drugs.splice(i, 1);
  }
  const equipment = requiredEquipment(p, s, eventIndex);
  for (const g of e.given.equipment.filter((x) => x.correct)) {
    const i = equipment.findIndex((r) => r.type === g.type && (r.option == null || r.option === g.option));
    if (i >= 0) equipment.splice(i, 1);
  }
  const stations = t.stations.filter((st) => !e.given.stations.some((g) => g.correct && g.station === st));
  return { drugs, equipment, stations };
}

function isComplete(remaining) {
  return remaining.drugs.length + remaining.equipment.length + remaining.stations.length === 0;
}

/**
 * 能不能對這位病人做治療。
 * @returns {{ ok: boolean, reason?: string, eventIndex?: number }}
 */
export function canTreat(config, state, patientId, nowMin) {
  const s = state.patients[patientId];
  if (!s) return { ok: false, reason: '找不到這位病人' };
  if (!state.started) return { ok: false, reason: '遊戲還沒開始' };
  if (state.ended || nowMin >= config.rules.durationMinutes) return { ok: false, reason: '時間已到' };
  if (!s.alive) return { ok: false, reason: '病人已死亡' };
  if (s.left) return { ok: false, reason: '病人已離開急診' };
  if (s.awaitingConfirm || s.initial.status !== 'done') return { ok: false, reason: '請先完成這次的檢傷（確認或改判）' };
  const eventIndex = currentTreatableEvent(state, patientId);
  if (eventIndex == null) return { ok: false, reason: '目前沒有需要處理的狀況' };
  return { ok: true, eventIndex };
}

// ---------------------------------------------------------------------------
// 做錯、完成
// ---------------------------------------------------------------------------

/** 治療做錯：第 1 次剩餘時間減半，第 2 次病人死亡 */
function applyTreatmentError(config, state, patientId, eventIndex, nowMin, notes) {
  const e = state.patients[patientId].events[eventIndex];
  e.errors += 1;
  if (e.errors >= 2) {
    e.status = 'missed';
    killPatient(config, state, patientId, nowMin, { type: 'treatmentError', eventIndex }, notes);
    return 'death';
  }
  const halve = (deadline) => (deadline == null || deadline <= nowMin ? deadline : nowMin + (deadline - nowMin) / 2);
  e.deadlineMin = halve(e.deadlineMin);
  if (e.escalatedAtMin == null) e.escalateAtMin = halve(e.escalateAtMin);
  return 'halved';
}

/** 檢查是否全部完成；完成就標記並通知畫面 */
function checkCompletion(config, state, patientId, eventIndex, nowMin, notes) {
  if (!isComplete(remainingItems(config, state, patientId, eventIndex))) return false;
  markEventHandled(state, patientId, eventIndex, nowMin);
  notes.push({ type: 'eventHandled', patientId, atMin: nowMin });
  return true;
}

function errorResult(config, state, patientId, eventIndex, nowMin, notes, message) {
  const outcome = applyTreatmentError(config, state, patientId, eventIndex, nowMin, notes);
  return {
    ok: false,
    wrong: true,
    outcome,
    error: outcome === 'death' ? `${message}　第二次治療錯誤，病人死亡` : `${message}　治療錯誤！剩餘處理時間減半`,
  };
}

// ---------------------------------------------------------------------------
// 給藥
// ---------------------------------------------------------------------------

/**
 * 給藥（輸入「藥品代號-劑量」；沒有代號表時輸入「英文藥名-劑量」）。
 * @returns {{ ok: boolean, error?: string, wrong?: boolean, completed?: boolean }}
 */
export function submitDrug(config, state, patientId, input, nowMin, notes = []) {
  const check = canTreat(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  const resolved = resolveDrugInput(config, input);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  const drug = resolved.drug;

  const { eventIndex } = check;
  const e = state.patients[patientId].events[eventIndex];
  const remaining = remainingItems(config, state, patientId, eventIndex);
  const alreadyGiven = e.given.drugs.some((g) => g.correct && parseDrug(g.input).key === drug.key);
  if (alreadyGiven && !remaining.drugs.includes(drug.key)) return { ok: false, error: '這個藥已經給過了' };

  const correct = remaining.drugs.includes(drug.key);
  const label = drugLabel(drug);
  e.given.drugs.push({ input: drug.key, code: drug.code, label, atMin: nowMin, correct });
  state.log.push({ atMin: nowMin, patientId, action: 'drug', input: drug.code ? `${drug.code}-${drug.dose}` : drug.key, result: { eventIndex, correct, drug: label } });
  if (!correct) return { ...errorResult(config, state, patientId, eventIndex, nowMin, notes, `${label}：藥物或劑量錯誤。`), drug: label };
  const completed = checkCompletion(config, state, patientId, eventIndex, nowMin, notes);
  return { ok: true, completed, drug: label };
}

// ---------------------------------------------------------------------------
// 器材
// ---------------------------------------------------------------------------

export function equipmentCooldownLeft(state, nowMin) {
  return Math.max(0, state.equipmentCooldownUntil - nowMin);
}

/**
 * 使用器材（輸入序號；需要選項的器材再帶 option）。
 * 需要選項但還沒選時，回傳 { needOption: true, type, options }，不會用掉器材。
 * @returns {{ ok: boolean, error?: string, wrong?: boolean, completed?: boolean, needOption?: boolean }}
 */
export function submitEquipment(config, state, patientId, serialInput, option, nowMin, notes = []) {
  const check = canTreat(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  if (equipmentCooldownLeft(state, nowMin) > 0) return { ok: false, error: '冷卻中，請稍候再輸入序號' };

  const serial = normalizeCode(serialInput);
  if (!serial) return { ok: false, error: '請輸入器材序號' };
  const type = config.equipment[serial];
  if (!type || serial.startsWith('_')) {
    state.equipmentCooldownUntil = nowMin + (config.rules.cooldownSeconds?.equipment ?? 10) / 60;
    state.log.push({ atMin: nowMin, patientId, action: 'equipment', input: serial, result: { exists: false } });
    return { ok: false, error: '序號不存在（冷卻 10 秒）', cooldown: true };
  }
  if (state.usedSerials.includes(serial)) return { ok: false, error: '這個序號已經用過了' };

  const s = state.patients[patientId];
  const restricted = config.rules.restrictedEquipment?.[type];
  if (restricted && !restricted.allowedLevels.includes(s.judgedLevel)) {
    return { ok: false, error: `「${type}」只限 ${restricted.allowedLevels.join('、')} 級病人使用` };
  }
  const options = config.rules.equipmentOptions?.[type];
  if (options?.length && !options.includes(option)) {
    return { ok: false, needOption: true, type, options, serial };
  }

  // 確定使用：扣庫存（做錯也一樣用掉）
  const { eventIndex } = check;
  const e = s.events[eventIndex];
  const remaining = remainingItems(config, state, patientId, eventIndex);
  const correct = remaining.equipment.some((r) => r.type === type && (r.option == null || r.option === (option ?? null)));
  state.usedSerials.push(serial);
  e.given.equipment.push({ serial, type, option: option ?? null, atMin: nowMin, correct });
  state.log.push({ atMin: nowMin, patientId, action: 'equipment', input: serial, result: { type, option: option ?? null, eventIndex, correct } });
  if (!correct) {
    const label = option ? `${type}（${option}）` : type;
    return errorResult(config, state, patientId, eventIndex, nowMin, notes, `「${label}」不是這次需要的處理。`);
  }
  const completed = checkCompletion(config, state, patientId, eventIndex, nowMin, notes);
  return { ok: true, completed, type };
}

// ---------------------------------------------------------------------------
// 實作站（第 6 階段使用）
// ---------------------------------------------------------------------------

/**
 * 記錄實作站結果。success = false 代表失敗（例如超音波選錯位置、AED 分析時碰到病人），算治療做錯。
 */
export function recordStationResult(config, state, patientId, station, success, nowMin, notes = []) {
  const check = canTreat(config, state, patientId, nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  const { eventIndex } = check;
  const remaining = remainingItems(config, state, patientId, eventIndex);
  const e = state.patients[patientId].events[eventIndex];
  const correct = success && remaining.stations.includes(station);
  e.given.stations.push({ station, atMin: nowMin, correct });
  state.log.push({ atMin: nowMin, patientId, action: 'station', input: station, result: { eventIndex, success, correct } });
  if (!correct) return errorResult(config, state, patientId, eventIndex, nowMin, notes, '實作站失敗。');
  const completed = checkCompletion(config, state, patientId, eventIndex, nowMin, notes);
  return { ok: true, completed };
}

// ---------------------------------------------------------------------------
// 實作站：能不能使用、超音波
// ---------------------------------------------------------------------------

/** 實作站中文名稱 */
export const STATION_NAMES = Object.freeze({ ultrasound: '超音波', cpr_aed: 'CPR＋AED' });

/**
 * 某個實作站現在能不能對這位病人使用。
 * 只對「目前這次狀況需要這個實作站」的病人開放；急救區實作站只能用在有急救床的病人。
 * @returns {{ ok: boolean, reason?: string, eventIndex?: number }}
 */
export function stationAvailability(config, state, patientId, station, nowMin) {
  const check = canTreat(config, state, patientId, nowMin);
  if (!check.ok) return check;
  const remaining = remainingItems(config, state, patientId, check.eventIndex);
  if (!remaining.stations.includes(station)) return { ok: false, reason: '此病人目前不需要這個實作站' };
  if (config.rules.stationsRequireBed && !state.beds.includes(patientId)) {
    return { ok: false, reason: '此病人沒有急救床，不能使用急救區實作站' };
  }
  return { ok: true, eventIndex: check.eventIndex };
}

/**
 * 超音波掃描某個位置（不限次數、不算錯），回傳該位置有沒有液體（出血）。
 * 之後接 NFC：手機掃到標籤＝呼叫這個函式。
 */
export function scanUltrasound(config, state, patientId, site, nowMin) {
  const check = stationAvailability(config, state, patientId, 'ultrasound', nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  const p = findPatientConfig(config, patientId);
  const answer = treatmentOf(effectiveEvent(p, state.patients[patientId], check.eventIndex)).ultrasoundSite;
  state.log.push({ atMin: nowMin, patientId, action: 'ultrasoundScan', input: site, result: null });
  return { ok: true, fluid: site === answer };
}

/** 送出超音波判斷的出血位置：對 → 完成這一項；錯 → 治療做錯 */
export function submitUltrasound(config, state, patientId, site, nowMin, notes = []) {
  const check = stationAvailability(config, state, patientId, 'ultrasound', nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  const p = findPatientConfig(config, patientId);
  const answer = treatmentOf(effectiveEvent(p, state.patients[patientId], check.eventIndex)).ultrasoundSite;
  return recordStationResult(config, state, patientId, 'ultrasound', site === answer, nowMin, notes);
}

/** CPR＋AED 的結果（成功或碰觸病人失敗），由實作站畫面呼叫 */
export function submitCprAedResult(config, state, patientId, success, nowMin, notes = []) {
  const check = stationAvailability(config, state, patientId, 'cpr_aed', nowMin);
  if (!check.ok) return { ok: false, error: check.reason };
  return recordStationResult(config, state, patientId, 'cpr_aed', success, nowMin, notes);
}

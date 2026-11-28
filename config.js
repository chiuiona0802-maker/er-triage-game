/**
 * 設定檔載入與檢查
 *
 * 設定檔放在 config/ 底下：
 * - patients.json  病人資料、故事線、答案
 * - equipment.json 器材序號 → 器材種類
 * - rules.json     時間、分數等規則數字
 *
 * validateConfig() 是純函式，不碰網路也不碰畫面，可以用 node --test 測試。
 * 檢查結果分兩種：
 * - errors   一定要修，不然遊戲無法正確進行
 * - warnings 建議檢查，但遊戲還是可以跑
 */

import { isValidLevel } from './levels.js';

/** 依 id 找設定檔裡的病人 */
export function findPatientConfig(config, id) {
  return config.patients.find((p) => p.id === id) ?? null;
}

/** 目前支援的實作站代號 */
export const STATION_IDS = Object.freeze(['ultrasound', 'cpr_aed']);

/** 超音波的四個位置：右上腹、左上腹、骨盆、劍突下 */
export const ULTRASOUND_SITES = Object.freeze({
  right_upper: '右上腹', left_upper: '左上腹', pelvis: '骨盆', subxiphoid: '劍突下',
});

/** 生命徵象欄位 */
export const VITAL_KEYS = Object.freeze(['BP', 'HR', 'RR', 'SpO2', 'GCS', 'Temp']);

const CONFIG_FILES = {
  patients: 'patients.json',
  equipment: 'equipment.json',
  rules: 'rules.json',
  drugs: 'drugs.json',
};

/**
 * 從網頁伺服器讀取三個設定檔。
 * @param {string} baseUrl 設定檔資料夾，例如 './config/'
 * @param {typeof fetch} fetchFn
 * @returns {Promise<{patients: object[], equipment: object, rules: object}>}
 */
export async function loadConfig(baseUrl = './config/', fetchFn = fetch) {
  const raw = {};
  for (const [key, file] of Object.entries(CONFIG_FILES)) {
    const url = baseUrl + file;
    let res;
    try {
      // no-store：避免瀏覽器用到舊的快取，改完設定檔重新整理就會生效
      res = await fetchFn(url, { cache: 'no-store' });
    } catch (err) {
      throw new Error(`讀不到設定檔 ${url}（是不是沒有用本機伺服器開啟？）：${err.message}`);
    }
    if (!res.ok) throw new Error(`讀不到設定檔 ${url}（HTTP ${res.status}）`);
    const text = await res.text();
    try {
      raw[key] = JSON.parse(text);
    } catch (err) {
      throw new Error(`設定檔 ${file} 的 JSON 格式有錯：${err.message}`);
    }
  }
  return normalizeConfig(raw);
}

/** 把讀進來的 JSON 整理成程式使用的形狀 */
export function normalizeConfig(raw) {
  const patients = Array.isArray(raw.patients) ? raw.patients : raw.patients?.patients ?? [];
  // 藥品代號表：去掉底線開頭的說明欄位，代號一律大寫
  const drugs = {};
  for (const [code, info] of Object.entries(raw.drugs ?? {})) {
    if (!code.startsWith('_')) drugs[code.toUpperCase()] = info;
  }
  return { patients, equipment: raw.equipment ?? {}, rules: raw.rules ?? {}, drugs };
}

/**
 * 檢查設定檔內容。
 * @returns {{errors: string[], warnings: string[]}}
 */
export function validateConfig(config) {
  const errors = [];
  const warnings = [];
  const { patients, equipment, rules } = config;

  // ---- rules.json ----
  const duration = rules.durationMinutes;
  if (!(typeof duration === 'number' && duration > 0)) {
    errors.push('rules.json：durationMinutes（關卡總分鐘數）必須是大於 0 的數字');
  }
  for (const lv of [1, 2, 3, 4, 5]) {
    const m = rules.refreshMinutesByLevel?.[String(lv)];
    if (!(typeof m === 'number' && m > 0)) {
      errors.push(`rules.json：refreshMinutesByLevel 缺少第 ${lv} 級的刷新分鐘數`);
    }
  }
  for (const key of ['initialTriageEndMinute', 'refreshStartMinute', 'ignorePenaltyMinutes',
    'escalateMinutes', 'defaultDeadlineMinutes', 'cprDeadlineMinutes', 'forceRegistrationMinute']) {
    if (typeof rules[key] !== 'number') errors.push(`rules.json：缺少 ${key}（數字）`);
  }
  if (!isValidLevel(rules.initialTriageTimeoutLevel)) {
    errors.push('rules.json：initialTriageTimeoutLevel 必須是 1～5 的整數');
  }
  const dispositionIds = new Set((rules.dispositions ?? []).map((d) => d.id));

  // ---- equipment.json ----
  const equipmentTypes = new Set();
  for (const [serial, type] of Object.entries(equipment)) {
    if (serial.startsWith('_')) continue; // 底線開頭的欄位當作註解
    if (typeof type !== 'string' || type.trim() === '') {
      errors.push(`equipment.json：序號 ${serial} 沒有寫器材種類`);
      continue;
    }
    equipmentTypes.add(type);
  }
  for (const type of Object.keys(rules.restrictedEquipment ?? {})) {
    if (!equipmentTypes.has(type)) {
      warnings.push(`rules.json：限定器材「${type}」在 equipment.json 裡沒有任何序號`);
    }
  }

  // ---- drugs.json ----
  const drugNames = new Set();
  for (const [code, info] of Object.entries(config.drugs ?? {})) {
    if (!info?.name) errors.push(`drugs.json：代號 ${code} 沒有寫 name（英文藥名）`);
    else if (drugNames.has(info.name.toLowerCase())) errors.push(`drugs.json：藥名「${info.name}」出現兩次`);
    else drugNames.add(info.name.toLowerCase());
  }

  // ---- patients.json ----
  if (!Array.isArray(patients) || patients.length === 0) {
    errors.push('patients.json：至少要有一位病人');
    return { errors, warnings };
  }

  const ids = new Set();
  const passwords = new Map();
  for (const [index, p] of patients.entries()) {
    const label = `patients.json 第 ${index + 1} 位病人（${p.displayName ?? p.id ?? '沒有 id'}）`;

    if (!p.id) errors.push(`${label}：缺少 id`);
    else if (ids.has(p.id)) errors.push(`${label}：id「${p.id}」重複了`);
    else ids.add(p.id);

    if (!p.displayName) errors.push(`${label}：缺少 displayName（畫面上顯示的名字）`);
    if (!isValidLevel(p.initialAnswer)) errors.push(`${label}：initialAnswer 必須是 1～5 的整數`);
    if (typeof p.arrivalMinute !== 'number' || p.arrivalMinute < 0) {
      errors.push(`${label}：arrivalMinute（到院分鐘）必須是 0 以上的數字`);
    } else if (typeof rules.initialTriageEndMinute === 'number' && p.arrivalMinute >= rules.initialTriageEndMinute) {
      warnings.push(`${label}：到院時間在第 ${rules.initialTriageEndMinute} 分之後，初次檢傷會立刻超時`);
    }

    for (const key of p.initialVisible ?? []) {
      if (!VITAL_KEYS.includes(key)) {
        errors.push(`${label}：initialVisible 裡的「${key}」不是生命徵象欄位（可用：${VITAL_KEYS.join('、')}）`);
      }
    }

    const aPassword = p.registration?.aPassword;
    if (!aPassword) errors.push(`${label}：缺少 registration.aPassword（解鎖視窗的密碼）`);
    else {
      const key = String(aPassword).trim().toUpperCase();
      if (passwords.has(key)) errors.push(`${label}：解鎖視窗的密碼和「${passwords.get(key)}」重複了`);
      else passwords.set(key, p.displayName);
    }
    const puzzle = p.registration?.puzzle;
    if (puzzle != null) {
      const isTextList = (v) => v == null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
      if (!isTextList(puzzle.images) || (puzzle.images ?? []).some((x) => !x)) {
        errors.push(`${label}：registration.puzzle.images 要寫成圖片路徑的陣列，例如 ["assets/puzzles/a.png"]`);
      }
      if (!isTextList(puzzle.code) || !isTextList(puzzle.output)) {
        errors.push(`${label}：registration.puzzle.code / output 要寫成「一行一個字串」的陣列`);
      }
    }
    if (!/^\d{5}$/.test(p.registration?.idLast5 ?? '')) {
      errors.push(`${label}：registration.idLast5 必須是 5 位數字（用字串寫，例如 "03157"）`);
    }

    if (p.identity != null && (!Array.isArray(p.identity.answers) || p.identity.answers.some((x) => typeof x !== 'string' || !x.trim()))) {
      errors.push(`${label}：identity.answers 要寫成名稱字串的陣列，例如 ["甘迺迪", "JFK"]`);
    }

    if (p.disposition) {
      if (!dispositionIds.has(p.disposition.answer)) {
        errors.push(`${label}：disposition.answer「${p.disposition.answer}」不在 rules.json 的 dispositions 裡`);
      }
      if (typeof p.disposition.earliestMinute !== 'number') {
        errors.push(`${label}：disposition.earliestMinute（最早可判斷去向的分鐘）必須是數字`);
      }
    }

    validateStoryline(p, label, { rules, duration, equipmentTypes, drugNames, errors });
  }

  return { errors, warnings };
}

const EVENT_TYPES = ['critical', 'warning', 'stable'];

function validateStoryline(patient, label, { rules, duration, equipmentTypes, drugNames, errors }) {
  const storyline = patient.storyline ?? [];
  if (!Array.isArray(storyline)) {
    errors.push(`${label}：storyline 必須是陣列`);
    return;
  }

  const eventIds = new Set();
  let prevMinute = -Infinity;
  for (const [i, ev] of storyline.entries()) {
    const evLabel = `${label} 的第 ${i + 1} 個事件${ev.id ? `（${ev.id}）` : ''}`;
    if (typeof ev.minute !== 'number') {
      errors.push(`${evLabel}：缺少 minute`);
      continue;
    }
    if (ev.minute < prevMinute) errors.push(`${evLabel}：事件要依照分鐘由小到大排列`);
    prevMinute = ev.minute;
    if (ev.minute < patient.arrivalMinute) errors.push(`${evLabel}：事件發生在病人到院之前`);
    if (typeof duration === 'number' && ev.minute >= duration) {
      errors.push(`${evLabel}：第 ${ev.minute} 分鐘已經超過關卡時間 ${duration} 分鐘`);
    }

    if (ev.branch) {
      const cond = ev.branch.if ?? {};
      if (!cond.event || !eventIds.has(cond.event)) {
        errors.push(`${evLabel}：branch.if.event 要寫「這位病人前面某個事件的 id」`);
      }
      if (!cond.drugGiven && !cond.handled) {
        errors.push(`${evLabel}：branch.if 要寫 drugGiven（有沒有給某藥）或 handled: true（有沒有處理完成）`);
      }
      for (const variant of ['then', 'else']) {
        if (!ev.branch[variant]) errors.push(`${evLabel}：branch 缺少 ${variant}`);
        else validateEventBody({ ...ev, ...ev.branch[variant] }, `${evLabel} 的 ${variant} 分支`, { rules, equipmentTypes, drugNames, errors });
      }
    } else {
      validateEventBody(ev, evLabel, { rules, equipmentTypes, drugNames, errors });
    }
    if (ev.id) {
      if (eventIds.has(ev.id)) errors.push(`${evLabel}：事件 id「${ev.id}」重複了`);
      eventIds.add(ev.id);
    }
  }
  // 事件間隔、時限超過關卡結束等「故事線檢查」放在第 8 階段的故事線檢查工具
}

function validateEventBody(ev, evLabel, { rules, equipmentTypes, drugNames, errors }) {
  if (ev.type != null && !EVENT_TYPES.includes(ev.type)) {
    errors.push(`${evLabel}：type 只能是 critical（危急）、warning（警訊）、stable（穩定）`);
  }
  if (ev.trueLevel != null && !isValidLevel(ev.trueLevel)) errors.push(`${evLabel}：trueLevel 必須是 1～5 的整數`);
  for (const key of Object.keys(ev.vitals ?? {})) {
    if (!VITAL_KEYS.includes(key)) errors.push(`${evLabel}：vitals 裡的「${key}」不是生命徵象欄位`);
  }

  const t = ev.treatment ?? {};
  for (const s of t.stations ?? []) {
    if (!STATION_IDS.includes(s)) errors.push(`${evLabel}：實作站「${s}」不存在（可用：${STATION_IDS.join('、')}）`);
  }
  for (const item of t.equipment ?? []) {
    const type = typeof item === 'string' ? item : item?.type;
    if (!equipmentTypes.has(type)) errors.push(`${evLabel}：器材「${type}」在 equipment.json 裡沒有序號`);
    if (typeof item === 'object' && item.option != null) {
      const options = rules.equipmentOptions?.[type] ?? [];
      if (!options.includes(item.option)) {
        errors.push(`${evLabel}：器材「${type}」的選項「${item.option}」不在 rules.json 的 equipmentOptions 裡`);
      }
    }
  }
  const drugs = [...(t.drugs ?? []), ...(t.drug != null ? [t.drug] : [])];
  for (const d of drugs) {
    if (!/^.+-.+$/.test(d)) errors.push(`${evLabel}：藥物「${d}」要寫成「英文藥名-劑量」，例如 Acetaminophen-911`);
    else if (drugNames.size && !drugNames.has(d.split('-')[0].trim().toLowerCase())) {
      errors.push(`${evLabel}：藥物「${d}」不在 drugs.json 的藥品代號表裡（藥名要和表上的英文名一樣）`);
    }
  }
  if ((t.stations ?? []).includes('ultrasound') && !t.ultrasoundSite) {
    errors.push(`${evLabel}：有超音波實作站時要寫 ultrasoundSite（正確出血位置）`);
  } else if (t.ultrasoundSite && !(t.ultrasoundSite in ULTRASOUND_SITES)) {
    errors.push(`${evLabel}：ultrasoundSite 只能是 ${Object.keys(ULTRASOUND_SITES).join('、')}`);
  }
  if (ev.type === 'stable' && (t.stations?.length || drugs.length || t.equipment?.length)) {
    errors.push(`${evLabel}：stable（穩定）事件不應該有處理方式`);
  }
}

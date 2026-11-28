/**
 * 紀錄匯出（純邏輯）：每一筆操作的時間、病人、動作、輸入內容、系統判定、分數變化。
 * 可以轉成 JSON 或 CSV（CSV 開頭加 BOM，Excel 打開中文不會亂碼）。
 */

import { findPatientConfig } from './config.js';
import { getLevel } from './levels.js';
import { computeScore, logScoreDelta } from './scoring.js';
import { formatMin } from './dashboardView.js';
import { STATION_NAMES } from './treatment.js';

export const ACTION_LABELS = Object.freeze({
  triage: '檢傷判級',
  refresh: '狀態刷新',
  eventOccurred: '故事線事件發生',
  eventHandled: '狀況處理完成',
  escalation: '給藥超時升一級',
  death: '病人死亡',
  ignorePenalty: '未理會扣分',
  regA: '解鎖視窗',
  regB: '解鎖歷史病例',
  abHint: '幾 A 幾 B 提示',
  identity: '病患身分',
  forceRegistration: '強制掛號',
  drug: '給藥',
  equipment: '使用器材',
  station: '實作站結果',
  ultrasoundScan: '超音波掃描',
  disposition: '去向',
  earlyDischarge: '太早轉出（回診）',
  gameEnd: '時間到',
});

const KIND_LABELS = { initial: '初次檢傷', refresh: '刷新後檢傷', timeout: '超時暫定' };
const DEATH_LABELS = { missed: '超過時限沒處理', timeUp: '時間結束時未處理完', treatmentError: '治療做錯兩次' };

function levelText(level) {
  const lv = getLevel(level);
  return lv ? `${lv.level} 級 ${lv.name}` : String(level);
}

function dispositionName(config, id) {
  return config.rules.dispositions?.find((d) => d.id === id)?.name ?? id;
}

/** 輸入內容 → 文字 */
function describeInput(config, entry) {
  const { action, input } = entry;
  if (input == null) return '';
  if (action === 'triage') return levelText(input);
  if (action === 'disposition' || action === 'earlyDischarge') return dispositionName(config, input);
  if (action === 'station') return STATION_NAMES[input] ?? input;
  if (action === 'eventHandled' || action === 'escalation') {
    const p = findPatientConfig(config, entry.patientId);
    return p?.storyline[input]?.id ?? `第 ${input + 1} 個事件`;
  }
  return String(input);
}

/** 系統判定 → 文字 */
function describeResult(config, entry) {
  const r = entry.result ?? {};
  switch (entry.action) {
    case 'triage':
      return `${KIND_LABELS[r.kind]}：${r.correct ? '判對' : `判錯（正確 ${levelText(r.correctLevel)}）`}`;
    case 'refresh':
      return r.newEvents ? `顯示 ${r.newEvents} 個新狀況` : '無新狀況';
    case 'eventOccurred':
      return `${r.variant ? `分支 ${r.variant}，` : ''}${{ open: '需要處理', none: '不用處理' }[r.status] ?? r.status}`;
    case 'eventHandled':
      return '處理完成';
    case 'escalation':
      return '給藥／器材超時，病情升一級';
    case 'death':
      return DEATH_LABELS[r.type] ?? '死亡';
    case 'ignorePenalty':
      return '刷新後 3 分鐘未理會';
    case 'regA':
      return r.ok ? '密碼正確，視窗已解鎖' : '密碼錯誤（冷卻）';
    case 'regB':
      return r.ok ? '掛號成功，歷史病例已解鎖' : '號碼錯誤（冷卻）';
    case 'identity':
      return r.correct ? '答對' : '答錯';
    case 'abHint':
      return `${r.a}A${r.b}B`;
    case 'forceRegistration':
      return `強制掛號：${(r.patients ?? []).map((id) => findPatientConfig(config, id)?.displayName ?? id).join('、') || '無'}`;
    case 'drug':
      return `${r.drug ? `${r.drug}：` : ''}${r.correct ? '正確' : '錯誤'}`;
    case 'equipment':
      if (r.exists === false) return '序號不存在（冷卻）';
      return `${r.type}${r.option ? `（${r.option}）` : ''}：${r.correct ? '正確' : '錯誤'}`;
    case 'station':
      return r.correct ? '成功' : '失敗';
    case 'ultrasoundScan':
      return '掃描';
    case 'disposition':
      return r.correct ? '去向正確，離院' : '去向錯誤，離院';
    case 'earlyDischarge':
      return '病人尚未穩定，回診';
    case 'gameEnd':
      return '遊戲結束';
    default:
      return JSON.stringify(r);
  }
}

/** 整理成表格的每一列 */
export function buildLogRows(config, state) {
  let total = 0;
  return state.log.map((entry) => {
    const delta = logScoreDelta(config, state, entry);
    total += delta;
    return {
      time: formatMin(entry.atMin),
      atMin: Math.round(entry.atMin * 6000) / 6000,
      patient: entry.patientId ? findPatientConfig(config, entry.patientId)?.displayName ?? entry.patientId : '',
      action: ACTION_LABELS[entry.action] ?? entry.action,
      input: describeInput(config, entry),
      result: describeResult(config, entry),
      delta,
      total,
    };
  });
}

const CSV_HEADER = ['時間', '病人', '動作', '輸入內容', '系統判定', '分數變化', '累計分數'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  const lines = [CSV_HEADER, ...rows.map((r) => [r.time, r.patient, r.action, r.input, r.result, r.delta, r.total])];
  return '﻿' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function buildExportJson(config, state, exportedAtIso) {
  return {
    exportedAt: exportedAtIso,
    ended: state.ended,
    score: computeScore(config, state),
    log: buildLogRows(config, state),
    rawLog: state.log,
  };
}

/**
 * 故事線檢查工具（純邏輯）：給團隊寫故事線時檢查常見問題。
 *
 * 檢查項目：
 * 1. 同一位病人兩個事件間隔太近（小於 rules.storylineMinGapMinutes，預設 8 分鐘）→ 警告
 * 2. 危急事件的死亡時限超過關卡結束時間 → 警告（時間到時一定還沒處理完，病人會被判死亡）
 * 3. 事件沒有排在「正確級數的刷新時刻」上 → 提醒（判對的隊伍沒辦法在事件發生當下看到）
 * 4. 去向的最早時間早於最後一個事件 → 警告（病人會被判定「還不穩定」）
 * 分支事件的兩支都會檢查。
 */

import { treatmentOf, eventType } from './storyline.js';
import { refreshMinutesFor } from './triage.js';
import { getLevel } from './levels.js';

/** 時刻表上的刷新時間：第 refreshStartMinute 分起，每 interval 分鐘一次 */
function isOnSchedule(rules, level, minute) {
  const start = rules.refreshStartMinute;
  const interval = refreshMinutesFor(rules, level);
  if (minute <= start) return false;
  const k = (minute - start) / interval;
  return Math.abs(k - Math.round(k)) < 1e-9;
}

/** 分支事件展開成兩支；一般事件只有一支 */
function variantsOf(ev) {
  if (!ev.branch) return [{ label: '', ev }];
  const { branch, ...rest } = ev;
  return ['then', 'else'].map((v) => ({ label: `（${v} 分支）`, ev: { ...rest, ...branch[v] } }));
}

/**
 * @returns {{ level: 'warning' | 'info', patient: string, minute: number|null, message: string }[]}
 */
export function checkStoryline(config) {
  const { rules } = config;
  const minGap = rules.storylineMinGapMinutes ?? 8;
  const results = [];

  for (const p of config.patients) {
    const add = (level, minute, message) => results.push({ level, patient: p.displayName, minute, message });
    const storyline = p.storyline ?? [];

    // 1. 事件間隔
    for (let i = 1; i < storyline.length; i++) {
      const gap = storyline[i].minute - storyline[i - 1].minute;
      if (gap < minGap) {
        add('warning', storyline[i].minute,
          `第 ${storyline[i - 1].minute} 分和第 ${storyline[i].minute} 分的事件只隔 ${gap} 分鐘（建議至少 ${minGap} 分鐘）`);
      }
    }

    // 2、3：逐一檢查事件（分支兩支都看）。級數依「前一個事件之後」推算（分支取兩種可能）
    let possibleLevels = [p.initialAnswer];
    for (const base of storyline) {
      const nextLevels = new Set();
      for (const { label, ev } of variantsOf(base)) {
        const t = treatmentOf(ev);
        const type = eventType(ev);
        if (type === 'critical') {
          const deadline = ev.deadlineMinutes ??
            (t.stations.includes('cpr_aed') ? rules.cprDeadlineMinutes : rules.defaultDeadlineMinutes);
          if (base.minute + deadline > rules.durationMinutes) {
            add('warning', base.minute,
              `「${ev.description ?? base.id}」${label}的死亡時限（第 ${base.minute + deadline} 分）超過關卡結束（第 ${rules.durationMinutes} 分），時間到時會被判死亡`);
          }
        }
        for (const level of possibleLevels) {
          if (!isOnSchedule(rules, level, base.minute)) {
            add('info', base.minute,
              `「${ev.description ?? base.id}」${label}不在 ${getLevel(level)?.level ?? level} 級的刷新時刻上，判對的隊伍要等下一個刷新才看得到`);
          }
          nextLevels.add(ev.trueLevel ?? level);
        }
      }
      possibleLevels = [...nextLevels];
    }

    // 4. 去向時間
    if (p.disposition && storyline.length) {
      const last = storyline[storyline.length - 1].minute;
      if (p.disposition.earliestMinute < last) {
        add('warning', p.disposition.earliestMinute,
          `去向最早時間（第 ${p.disposition.earliestMinute} 分）早於最後一個事件（第 ${last} 分），病人在那之前都會被判定「還不穩定」`);
      }
    }
  }
  return results.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warning' ? -1 : 1));
}

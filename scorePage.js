/**
 * 成績頁：遊戲結束後顯示總分、各項分數，以及每位病人每次判級與正確答案的對照。
 * 資料來自 computeScore()（遊戲結束後才會打開，所以可以顯示答案）。
 */

import { SCORE_ITEMS } from '../core/scoring.js';
import { getLevel } from '../core/levels.js';
import { formatMin } from '../core/dashboardView.js';

const KIND_LABELS = { initial: '初次', refresh: '刷新後', timeout: '超時暫定' };
const REG_LABELS = { none: '未掛號', windowOpen: '未完成掛號（只解鎖視窗）', registered: '已掛號', forced: '強制掛號' };

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function levelChip(level) {
  const lv = getLevel(level);
  const chip = el('span', 'level-chip', lv ? `${lv.level}` : '?');
  if (lv) {
    chip.style.background = lv.hex;
    chip.title = lv.name;
  }
  return chip;
}

function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

export function createScorePage(root, { onClose }) {
  return {
    get isOpen() {
      return !root.hidden;
    },
    close() {
      root.hidden = true;
    },
    /** 顯示成績（score 是 computeScore() 的結果） */
    open(score) {
      root.innerHTML = '';
      const page = el('div', 'score-page');

      const head = el('header', 'pp-head');
      const back = el('button', 'pp-back', '← 返回儀表板');
      back.addEventListener('click', () => onClose());
      const print = el('button', 'pp-back', '列印成績');
      print.addEventListener('click', () => window.print());
      head.append(back, el('h1', 'pp-name', '成績'), print);
      page.appendChild(head);

      // 總分與各項
      const summary = el('section', 'pp-panel');
      summary.append(el('h2', null, '總分'), el('div', 'score-total', String(score.total)));
      const table = el('table', 'score-table');
      table.innerHTML = '<tr><th>項目</th><th>次數</th><th>分數</th></tr>';
      for (const item of SCORE_ITEMS) {
        const v = score.items[item.key];
        const tr = el('tr');
        tr.append(el('td', null, item.name), el('td', 'num', String(v.count)));
        const pts = el('td', `num ${v.points > 0 ? 'pos' : v.points < 0 ? 'neg' : ''}`, signed(v.points));
        tr.appendChild(pts);
        table.appendChild(tr);
      }
      summary.appendChild(table);
      page.appendChild(summary);

      // 每位病人
      const grid = el('div', 'score-patients');
      for (const p of score.patients) {
        const sec = el('section', 'pp-panel score-patient');
        const h = el('h2');
        h.append(el('span', null, p.realName ? `${p.displayName}（${p.realName}）` : p.displayName), el('span', p.subtotal >= 0 ? 'ok' : 'bad', `小計 ${signed(p.subtotal)}`));
        sec.appendChild(h);

        const facts = el('ul', 'pp-list');
        const fact = (text, ok) => facts.appendChild(el('li', ok == null ? null : ok ? 'ok' : 'bad', text));
        fact(p.alive ? '存活' : `死亡（${formatMin(p.diedAtMin)}）：${p.deathReason}`, p.alive);
        fact(p.discharged ? '成功出院' : '未達成功出院條件', p.discharged);
        fact(REG_LABELS[p.registration] ?? p.registration, p.registration === 'registered');
        fact(
          p.identity
            ? `病患身分：${p.identity.input}　${p.identity.correct ? '✔ 答對' : `✘ 答錯（正確：${p.realName}）`}`
            : '病患身分：沒有作答',
          p.identity?.correct ?? false,
        );
        if (p.disposition.answer) {
          fact(
            `去向：${p.disposition.chosen ?? '未選擇'}（正確：${p.disposition.answer}）` +
              (p.disposition.returns ? `，回診 ${p.disposition.returns} 次` : ''),
            p.disposition.correct === true,
          );
        }
        if (p.escalations) fact(`給藥超時升級 ${p.escalations} 次`, false);
        if (p.ignores) fact(`未理會 ${p.ignores} 次`, false);
        sec.appendChild(facts);

        const t = el('table', 'score-table');
        t.innerHTML = '<tr><th>時間</th><th>類型</th><th>判級</th><th>正確</th><th>分數</th></tr>';
        for (const r of p.triage) {
          const tr = el('tr');
          const judged = el('td');
          judged.appendChild(levelChip(r.level));
          const correct = el('td');
          correct.appendChild(levelChip(r.correctLevel));
          tr.append(el('td', null, formatMin(r.atMin)), el('td', null, KIND_LABELS[r.kind]), judged, correct);
          tr.appendChild(el('td', `num ${r.correct ? 'pos' : 'neg'}`, r.correct ? `✔ ${signed(r.points)}` : `✘ ${signed(r.points)}`));
          t.appendChild(tr);
        }
        if (p.triage.length === 0) t.appendChild(el('tr', null, '沒有判級紀錄'));
        sec.appendChild(t);
        grid.appendChild(sec);
      }
      page.appendChild(grid);
      root.appendChild(page);
      root.hidden = false;
    },
  };
}

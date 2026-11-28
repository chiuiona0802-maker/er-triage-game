/**
 * 管理員面板：Ctrl＋Shift＋A 開啟，要輸入密碼（rules.json 的 adminPassword）。
 * 只在比賽開始前與結束後使用：開始、重置、測試模式、匯出紀錄、故事線檢查、查看真實故事線。
 *
 * ⚠️ 真實故事線只會出現在這個面板裡，參賽者看到的畫面都不會有。
 */

import { formatMs, formatMin } from '../core/dashboardView.js';
import { treatmentOf, eventType, effectiveEvent } from '../core/storyline.js';
import { getLevel } from '../core/levels.js';
import { STATION_NAMES } from '../core/treatment.js';
import { ULTRASOUND_SITES } from '../core/config.js';

const TYPE_LABELS = { critical: '危急', warning: '警訊', stable: '穩定' };
const STATUS_LABELS = { future: '尚未發生', open: '未處理', handled: '已處理', missed: '超時', none: '不用處理' };
const CLOCK_LABELS = { idle: '尚未開始', running: '進行中', paused: '暫停中' };

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function button(text, onClick, className = 'reg-btn') {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** 處理方式 → 文字 */
function treatmentText(ev, config) {
  const t = treatmentOf(ev);
  const codeOf = (drug) => {
    const name = drug.split('-')[0].trim().toLowerCase();
    return Object.entries(config.drugs ?? {}).find(([, info]) => info.name.toLowerCase() === name)?.[0];
  };
  const parts = [
    ...t.stations.map((s) => STATION_NAMES[s] + (s === 'ultrasound' && t.ultrasoundSite ? `（${ULTRASOUND_SITES[t.ultrasoundSite]}）` : '')),
    ...t.drugs.map((d) => {
      const code = codeOf(d);
      return code ? `${d}（輸入 ${code}-${d.split('-').slice(1).join('-')}）` : d;
    }),
    ...t.equipment.map((e) => e.type + (e.option ? `（${e.option}）` : '')),
  ];
  return parts.join('、') || '—';
}

/**
 * @param {HTMLElement} root
 * @param {object} deps
 * @param {string} deps.password
 * @param {number[]} deps.testSpeeds
 * @param {() => object} deps.getInfo        { clockStatus, nowMin, speed, ended, lastSavedAt, blockedSave }
 * @param {() => object[]} deps.getStorylineCheck
 * @param {() => {config, state}} deps.getGame
 * @param {object} deps.actions             start/pause/resume/reset/setSpeed/advance/exportJson/exportCsv/showScore/openDisplay/connectSerial/restoreSave/deleteSave
 */
export function createAdminPanel(root, deps) {
  let loggedIn = false;
  let timer = null;
  let resetArmed = false;

  function open() {
    root.hidden = false;
    loggedIn = false;
    renderLogin();
  }

  function close() {
    root.hidden = true;
    loggedIn = false;
    clearInterval(timer);
    root.innerHTML = '';
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyA') {
      e.preventDefault();
      if (root.hidden) open();
      else close();
    } else if (e.key === 'Escape' && !root.hidden) {
      close();
    }
  });

  function renderLogin() {
    root.innerHTML = '';
    const page = el('div', 'admin-page');
    const form = el('form', 'admin-login');
    form.append(el('h1', 'pp-name', '管理員面板'));
    const input = el('input', 'reg-input');
    input.type = 'password';
    input.placeholder = '管理員密碼';
    const msg = el('div', 'pp-message');
    form.append(input, button('登入', () => form.requestSubmit()), button('取消', close, 'reg-btn tx-cancel'), msg);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input.value === deps.password) {
        loggedIn = true;
        renderMain();
      } else {
        msg.textContent = '密碼錯誤';
        msg.className = 'pp-message error';
        input.value = '';
      }
    });
    page.appendChild(form);
    root.appendChild(page);
    input.focus();
  }

  function renderMain() {
    if (!loggedIn) return;
    root.innerHTML = '';
    const page = el('div', 'admin-page');
    const head = el('header', 'pp-head');
    head.append(button('← 關閉（Esc）', close, 'pp-back'), el('h1', 'pp-name', '管理員面板'));
    page.appendChild(head);

    // ---- 比賽控制 ----
    const control = el('section', 'pp-panel');
    control.append(el('h2', null, '比賽控制'));
    const status = el('div', 'admin-status');
    control.appendChild(status);
    const row = el('div', 'admin-row');
    const resetBtn = button('重置遊戲', () => {
      if (!resetArmed) {
        resetArmed = true;
        resetBtn.textContent = '再按一次確定重置（所有紀錄會清除）';
        resetBtn.classList.add('danger');
        return;
      }
      resetArmed = false;
      deps.actions.reset();
      renderMain();
    }, 'reg-btn');
    row.append(
      button('開始', () => deps.actions.start()),
      button('暫停', () => deps.actions.pause()),
      button('繼續', () => deps.actions.resume()),
      resetBtn,
    );
    control.appendChild(row);
    page.appendChild(control);

    // ---- 測試模式 ----
    const testing = el('section', 'pp-panel');
    testing.append(el('h2', null, '測試模式（比賽時請維持 1 倍速）'));
    const speedRow = el('div', 'admin-row');
    for (const s of deps.testSpeeds) speedRow.appendChild(button(`${s} 倍速`, () => deps.actions.setSpeed(s), 'reg-btn admin-speed'));
    testing.appendChild(speedRow);
    const jumpRow = el('div', 'admin-row');
    for (const m of [1, 5, 10]) jumpRow.appendChild(button(`快轉 ${m} 分鐘`, () => deps.actions.advance(m), 'reg-btn us-choice'));
    testing.appendChild(jumpRow);
    page.appendChild(testing);

    // ---- 紀錄與存檔 ----
    const records = el('section', 'pp-panel');
    records.append(el('h2', null, '紀錄與存檔'));
    const recRow = el('div', 'admin-row');
    recRow.append(
      button('匯出紀錄 JSON', () => deps.actions.exportJson()),
      button('匯出紀錄 CSV', () => deps.actions.exportCsv()),
      button('查看成績', () => {
        close();
        deps.actions.showScore();
      }),
    );
    records.appendChild(recRow);
    const saveInfo = el('div', 'admin-save');
    records.appendChild(saveInfo);
    const blockedRow = el('div', 'admin-row');
    records.appendChild(blockedRow);
    page.appendChild(records);

    // ---- 其他 ----
    const misc = el('section', 'pp-panel');
    misc.append(el('h2', null, '其他'));
    const miscRow = el('div', 'admin-row');
    miscRow.append(
      button('開啟投影幕視窗', () => deps.actions.openDisplay()),
      button('連接 Arduino（Web Serial）', () => deps.actions.connectSerial()),
    );
    misc.appendChild(miscRow);
    page.appendChild(misc);

    // ---- 故事線檢查 ----
    const check = el('section', 'pp-panel');
    check.append(el('h2', null, '故事線檢查'));
    const results = deps.getStorylineCheck();
    const list = el('ul', 'pp-list admin-check');
    if (!results.length) list.appendChild(el('li', 'ok', '✔ 沒有發現問題'));
    for (const r of results) {
      list.appendChild(el('li', r.level, `${r.level === 'warning' ? '⚠' : 'ℹ'} ${r.patient}：${r.message}`));
    }
    check.appendChild(list);
    page.appendChild(check);

    // ---- 真實故事線（只給管理員） ----
    const story = el('section', 'pp-panel');
    story.append(el('h2', null, '真實故事線（只給管理員看）'));
    const storyBody = el('div');
    story.appendChild(storyBody);
    page.appendChild(story);

    root.appendChild(page);

    let lastBlockedKey = null;
    function refresh() {
      if (!loggedIn || root.hidden) return;
      const info = deps.getInfo();
      status.textContent =
        `遊戲時間 ${formatMs(info.nowMin * 60000)}｜${info.ended ? '已結束' : CLOCK_LABELS[info.clockStatus]}｜${info.speed} 倍速`;
      for (const b of speedRow.children) b.classList.toggle('selected', b.textContent === `${info.speed} 倍速`);
      saveInfo.textContent = info.lastSavedAt
        ? `最後自動存檔：${new Date(info.lastSavedAt).toLocaleTimeString('zh-TW')}（每 ${info.autosaveSeconds} 秒自動存檔；當機重開會自動恢復）`
        : '尚未存檔（遊戲開始後每幾秒自動存檔）';
      const blockedKey = info.blockedSave ? info.blockedSave.reason : '';
      if (blockedKey !== lastBlockedKey) {
        lastBlockedKey = blockedKey;
        blockedRow.innerHTML = '';
        if (info.blockedSave) {
          blockedRow.append(
            el('div', 'pp-message error', `有一份舊存檔沒有自動恢復：${info.blockedSave.reason}`),
            button('仍要恢復舊存檔', () => deps.actions.restoreSave()),
            button('刪除舊存檔', () => deps.actions.deleteSave(), 'reg-btn tx-cancel'),
          );
        }
      }
      renderStory(storyBody);
    }
    refresh();
    clearInterval(timer);
    timer = setInterval(refresh, 1000);
  }

  /** 真實故事線：每位病人的事件、正確答案與目前的執行狀態 */
  function renderStory(container) {
    const { config, state } = deps.getGame();
    container.innerHTML = '';
    for (const p of config.patients) {
      const s = state.patients[p.id];
      const details = el('details', 'admin-story');
      details.open = true;
      const status = !s.alive ? `死亡（${formatMin(s.diedAtMin)}）` : s.left ? `已離院（${s.left.correct ? '去向正確' : '去向錯誤'}）` : '在急診';
      details.appendChild(el('summary', null,
        `${p.displayName}${p.realName ? `（${p.realName}）` : ''}｜初次答案 ${p.initialAnswer} 級｜目前判 ${s.judgedLevel ?? '—'} 級｜${status}｜解鎖視窗 ${p.registration.aPassword}／歷史病例 ${p.registration.idLast5}`));
      const table = el('table', 'score-table');
      table.innerHTML = '<tr><th>分鐘</th><th>類型</th><th>事件</th><th>真實級數</th><th>正確處理</th><th>狀態</th></tr>';
      (p.storyline ?? []).forEach((base, i) => {
        const e = s.events[i];
        const ev = effectiveEvent(p, s, i);
        const tr = el('tr');
        const desc = base.branch
          ? `分支：${base.branch.then.description}／${base.branch.else.description}${e.variant ? `（實際走 ${e.variant}）` : ''}`
          : ev.description;
        const lv = getLevel(ev.trueLevel);
        const extra = e.status === 'open' && e.deadlineMin != null ? `，${formatMin(e.deadlineMin)} 死亡` : '';
        tr.append(
          el('td', 'num', String(base.minute)),
          el('td', null, TYPE_LABELS[eventType(ev)] ?? ''),
          el('td', null, desc),
          el('td', null, lv ? `${lv.level} 級` : '—'),
          el('td', null, treatmentText(ev, config)),
          el('td', null, STATUS_LABELS[e.status] + extra + (e.escalatedAtMin != null ? '，已升級' : '') + (e.errors ? `，做錯 ${e.errors} 次` : '')),
        );
        table.appendChild(tr);
      });
      details.appendChild(table);
      if (p.disposition) {
        const d = config.rules.dispositions.find((x) => x.id === p.disposition.answer)?.name;
        details.appendChild(el('div', 'admin-dispo', `正確去向：${d}（第 ${p.disposition.earliestMinute} 分後）`));
      }
      container.appendChild(details);
    }
  }

  return {
    get isOpen() {
      return !root.hidden;
    },
    open,
    close,
  };
}

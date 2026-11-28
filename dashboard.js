/**
 * 儀表板畫面（操作視窗與投影幕視窗共用）
 *
 * 只負責把 buildDashboardView() 產生的資料畫出來，不含任何遊戲邏輯。
 * DOM 只建立一次，之後每次只更新文字和樣式，閃爍動畫才不會一直重來。
 */

import { formatMs } from '../core/dashboardView.js';
import { getLevel } from '../core/levels.js';

const REG_LABELS = { none: '未掛號', windowOpen: '掛號中', registered: '已掛號', forced: '強制掛號' };

/**
 * @param {HTMLElement} root
 * @param {object} [options]
 * @param {(patientId: string) => void} [options.onCardClick] 點病人卡片時呼叫（投影幕視窗不傳，就不能點）
 * @param {() => void} [options.onRegistrationClick] 點「掛號櫃台」時呼叫（投影幕視窗沒有這個按鈕）
 */
export function createDashboard(root, { onCardClick, onRegistrationClick, onScoreClick } = {}) {
  root.innerHTML = `
    <header class="topbar">
      <div class="topbar-block">
        <div class="label">剩餘時間</div>
        <div class="big-number" data-ref="remaining">--:--</div>
        <div class="clock-status" data-ref="clockStatus"></div>
      </div>
      <div class="topbar-block">
        <div class="label">急救床</div>
        <div class="beds" data-ref="beds"></div>
        <div class="bed-warning" data-ref="bedWarning" hidden>急救床已滿</div>
      </div>
      <div class="topbar-block topbar-equipment">
        <div class="label">器材剩餘</div>
        <ul class="equipment-list" data-ref="equipment"></ul>
      </div>
      <button class="topbar-button" data-ref="regButton" hidden>掛號櫃台</button>
      <button class="topbar-button score-button" data-ref="scoreButton" hidden>查看成績</button>
    </header>
    <main class="cards" data-ref="cards"></main>
    <div class="start-splash" data-ref="splash" hidden>
      <div class="splash-inner">
        <div class="splash-pulse"></div>
        <h1>奪命急診室</h1>
        <p>急診檢傷系統待命中</p>
        <p class="splash-wait">等待關主開始</p>
      </div>
    </div>
  `;
  const ref = (name) => root.querySelector(`[data-ref="${name}"]`);
  const els = {
    remaining: ref('remaining'),
    clockStatus: ref('clockStatus'),
    beds: ref('beds'),
    bedWarning: ref('bedWarning'),
    equipment: ref('equipment'),
    cards: ref('cards'),
    splash: ref('splash'),
  };
  if (onScoreClick) ref('scoreButton').addEventListener('click', () => onScoreClick());
  if (onRegistrationClick) {
    const btn = ref('regButton');
    btn.hidden = false;
    btn.addEventListener('click', () => onRegistrationClick());
  }
  const cardEls = new Map();

  function getCard(card) {
    let el = cardEls.get(card.id);
    if (el) return el;
    el = document.createElement('article');
    el.className = 'card';
    el.dataset.patientId = card.id;
    el.innerHTML = `
      <div class="card-head">
        <span class="card-name"></span>
        <span class="card-life"></span>
      </div>
      <div class="card-complaint"></div>
      <div class="card-level"></div>
      <div class="card-refresh">
        <span class="label">下次刷新</span>
        <span class="card-refresh-time"></span>
      </div>
      <div class="card-tags">
        <span class="tag tag-pending">待處理</span>
        <span class="tag tag-registered"></span>
        <span class="tag tag-bed"></span>
      </div>
    `;
    if (onCardClick) {
      el.classList.add('clickable');
      el.addEventListener('click', () => onCardClick(card.id));
    }
    els.cards.appendChild(el);
    cardEls.set(card.id, el);
    return el;
  }

  /** 用新的顯示資料更新畫面 */
  function update(view) {
    // 遊戲還沒開始：整個畫面蓋上待命畫面，參賽者看不到病人
    els.splash.hidden = view.clockStatus !== 'idle';
    els.remaining.textContent = formatMs(view.remainingMs);
    els.remaining.classList.toggle('danger', view.clockStatus !== 'idle' && view.remainingMs <= 5 * 60000);
    els.clockStatus.textContent =
      { idle: '尚未開始｜等待關主開始（Ctrl＋Shift＋A）', running: '', paused: '⏸ 暫停中' }[view.clockStatus] ?? '';
    if (view.timeUp) els.clockStatus.textContent = '時間到';
    if (view.finalScore != null) els.clockStatus.textContent = `時間到｜總分 ${view.finalScore}`;
    els.clockStatus.classList.toggle('final', view.finalScore != null);
    if (onScoreClick) {
      root.querySelector('[data-ref="scoreButton"]').hidden = view.finalScore == null;
      root.querySelector('[data-ref="regButton"]').hidden = !onRegistrationClick || view.finalScore != null;
    }

    // 急救床：一張床一個方塊
    els.beds.innerHTML = '';
    view.beds.occupants.forEach((name) => {
      const bed = document.createElement('span');
      bed.className = 'bed' + (name ? ' bed-used' : '');
      bed.textContent = name ?? '空床';
      els.beds.appendChild(bed);
    });
    els.bedWarning.hidden = !view.beds.overflow;
    // 床滿 → 「急救床已滿」；床已空出但還有沒床的一、二級病人 → 提示下次判級時才會拿到床
    els.bedWarning.textContent =
      view.beds.used >= view.beds.total ? '急救床已滿' : '有一、二級病人尚未取得病床（下次判級時分配）';

    els.equipment.innerHTML = '';
    for (const eq of view.equipment) {
      const li = document.createElement('li');
      li.className = eq.remaining === 0 ? 'empty' : '';
      li.innerHTML = '<span class="eq-name"></span><span class="eq-count"></span>';
      li.querySelector('.eq-name').textContent = eq.type;
      li.querySelector('.eq-count').textContent = `${eq.remaining}／${eq.total}`;
      els.equipment.appendChild(li);
    }

    for (const card of view.cards) {
      const el = getCard(card);
      const level = getLevel(card.judgedLevel);
      el.classList.toggle('not-arrived', !card.arrived);
      el.classList.toggle('dead', !card.alive);
      el.classList.toggle('left', Boolean(card.leftAs));
      el.classList.toggle('pending', card.pendingAction && card.alive);
      el.style.setProperty('--level-color', level ? level.hex : 'var(--muted)');

      el.querySelector('.card-name').textContent = card.displayName;
      el.querySelector('.card-life').textContent = !card.arrived
        ? '尚未到院'
        : !card.alive
          ? '死亡'
          : card.leftAs
            ? `已離院：${card.leftAs}`
            : '存活';
      el.querySelector('.card-complaint').textContent = card.chiefComplaint ?? '';
      el.querySelector('.card-level').textContent = level
        ? `${level.level} 級　${level.name}`
        : card.initialCountdownMs != null
          ? '待初次檢傷'
          : '—';

      // 倒數欄：初次檢傷倒數 → 等待確認 → 下次刷新
      const refreshLabel = el.querySelector('.card-refresh .label');
      const refreshTime = el.querySelector('.card-refresh-time');
      refreshTime.classList.toggle('urgent', false);
      if (!card.alive) {
        refreshLabel.textContent = '下次刷新';
        refreshTime.textContent = '—';
      } else if (card.initialCountdownMs != null) {
        refreshLabel.textContent = '檢傷倒數';
        refreshTime.textContent = formatMs(card.initialCountdownMs);
        refreshTime.classList.toggle('urgent', true);
      } else if (card.awaitingConfirm) {
        refreshLabel.textContent = card.ignoreInMs != null ? '有新狀況！請檢傷' : '狀態已刷新';
        refreshTime.textContent = card.ignoreInMs != null ? formatMs(card.ignoreInMs) : '請檢傷';
        refreshTime.classList.toggle('urgent', true);
      } else {
        refreshLabel.textContent = '下次刷新';
        refreshTime.textContent = card.refreshInMs == null ? '—' : formatMs(card.refreshInMs);
      }
      const reg = el.querySelector('.tag-registered');
      reg.textContent = REG_LABELS[card.registration] ?? '未掛號';
      reg.classList.toggle('on', card.registration === 'registered' || card.registration === 'forced');
      reg.classList.toggle('half', card.registration === 'windowOpen');
      const bedTag = el.querySelector('.tag-bed');
      bedTag.textContent = card.hasBed ? '急救床' : card.noBed ? '無病床' : '';
      bedTag.className = 'tag tag-bed' + (card.hasBed ? ' on' : card.noBed ? ' warn' : ' none');
    }
  }

  return { update };
}

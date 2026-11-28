/**
 * 實作站畫面（只在筆電的操作視窗出現）：超音波、CPR＋AED
 *
 * 所有輸入都透過 SensorInput（感測器抽象層）：
 * - 鍵盤（空白鍵按壓、任何鍵＝碰觸）由 KeyboardSource 產生
 * - 畫面上點 AED 貼片位置、超音波位置，也是送出感測器事件
 * 之後換成 Arduino（Web Serial）時，只要換事件來源，這裡和遊戲邏輯都不用改。
 */

import {
  AED_POSITIONS, createCprAedSession, handleSensorEvent, updateSession, sessionView, startAnalyze, shock,
} from '../core/cprAed.js';
import { ULTRASOUND_SITES } from '../core/config.js';
import { formatMs } from '../core/dashboardView.js';
import { KeyboardSource, now } from '../sensors/sensorInput.js';

/** 人體圖上的位置（SVG 座標，畫面左邊＝病人的右邊） */
const ULTRASOUND_SPOTS = {
  right_upper: { x: 120, y: 200 },
  left_upper: { x: 200, y: 200 },
  subxiphoid: { x: 160, y: 160 },
  pelvis: { x: 160, y: 300 },
};
const AED_SPOTS = {
  right_upper_chest: { x: 115, y: 115 },
  left_upper_chest: { x: 205, y: 115 },
  center_chest: { x: 160, y: 150 },
  right_lateral_chest: { x: 95, y: 185 },
  left_lateral_chest: { x: 228, y: 190 },
  upper_abdomen: { x: 160, y: 230 },
};

/** 簡單的人體輪廓（正面） */
const BODY_SVG = `
  <ellipse cx="160" cy="40" rx="32" ry="38" class="body-part" />
  <rect x="145" y="72" width="30" height="20" class="body-part" />
  <path d="M85 95 Q160 80 235 95 L250 250 Q160 275 70 250 Z" class="body-part" />
  <path d="M70 250 Q160 275 250 250 L240 340 Q160 360 80 340 Z" class="body-part" />
  <path d="M85 95 L45 250 L65 255 L100 130 Z" class="body-part" />
  <path d="M235 95 L275 250 L255 255 L220 130 Z" class="body-part" />
`;

/**
 * @param {HTMLElement} root
 * @param {object} deps
 * @param {import('../sensors/sensorInput.js').SensorInput} deps.sensorInput
 * @param {object} deps.cprRules rules.cpr
 * @param {(patientId, site) => object} deps.onUltrasoundScan
 * @param {(patientId, site) => object} deps.onUltrasoundSubmit
 * @param {(patientId, success) => object} deps.onCprAedResult
 * @param {() => void} deps.onClose
 */
export function createStationPage(root, deps) {
  const { sensorInput } = deps;
  let patientId = null;
  let station = null;
  let finished = false;
  let available = true;
  // 「軟性暫停」：病人剛好刷新、還沒確認級數。CPR 可以繼續做，但結果要等確認後才送出
  let softBlocked = false;
  const pendingResults = [];
  let session = null;
  let timerId = null;
  let selectedSite = null;

  const keyboard = new KeyboardSource(sensorInput, { isActive: () => !root.hidden && station === 'cpr_aed' });
  keyboard.start();
  sensorInput.subscribe(onSensorEvent);

  root.innerHTML = `
    <div class="station-page">
      <header class="pp-head">
        <button class="pp-back" data-ref="back">← 返回病人頁</button>
        <h1 class="pp-name" data-ref="title"></h1>
      </header>
      <div class="pp-banner" data-ref="banner"></div>
      <div data-ref="body"></div>
    </div>
  `;
  const ref = (name) => root.querySelector(`[data-ref="${name}"]`);
  const els = { back: ref('back'), title: ref('title'), banner: ref('banner'), body: ref('body') };
  els.back.addEventListener('click', () => deps.onClose());

  function setBanner(text, kind = '') {
    els.banner.textContent = text;
    els.banner.className = `pp-banner ${kind}`;
  }

  // -------------------------------------------------------------------------
  // 超音波
  // -------------------------------------------------------------------------

  function buildUltrasound() {
    els.body.innerHTML = `
      <div class="station-columns">
        <section class="pp-panel">
          <h2>點選假人上的位置進行掃描（不限次數）</h2>
          <svg class="body-map" viewBox="0 0 320 370">${BODY_SVG}<g data-ref="spots"></g></svg>
        </section>
        <section class="pp-panel">
          <h2>超音波影像</h2>
          <div class="us-screen" data-ref="screen"><div class="us-fan"></div><div class="us-label">請點選位置掃描</div></div>
          <h2>判定出血位置</h2>
          <div class="us-choices" data-ref="choices"></div>
          <button class="triage-submit" data-ref="submit" disabled>請先選擇出血位置</button>
          <div class="pp-message" data-ref="message"></div>
        </section>
      </div>
    `;
    const spots = ref('spots');
    for (const [site, pos] of Object.entries(ULTRASOUND_SPOTS)) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.classList.add('spot');
      g.innerHTML = `<circle cx="${pos.x}" cy="${pos.y}" r="22" /><text x="${pos.x}" y="${pos.y + 40}">${ULTRASOUND_SITES[site]}</text>`;
      g.addEventListener('click', () => sensorInput.emit({ station: 'ultrasound', type: 'scan', position: site }));
      spots.appendChild(g);
    }
    const choices = ref('choices');
    for (const [site, name] of Object.entries(ULTRASOUND_SITES)) {
      const b = document.createElement('button');
      b.className = 'reg-btn us-choice';
      b.textContent = name;
      b.dataset.site = site;
      b.addEventListener('click', () => {
        selectedSite = site;
        for (const x of choices.children) x.classList.toggle('selected', x.dataset.site === site);
        const submit = ref('submit');
        submit.disabled = !available || finished;
        submit.textContent = `送出：出血在${name}（選錯算治療錯誤）`;
      });
      choices.appendChild(b);
    }
    ref('submit').addEventListener('click', () => {
      if (!selectedSite || finished) return;
      const result = deps.onUltrasoundSubmit(patientId, selectedSite);
      const msg = ref('message');
      if (result.ok) {
        finished = true;
        msg.textContent = `✔ 判斷正確：出血在${ULTRASOUND_SITES[selectedSite]}` + (result.completed ? '。這次的狀況已處理完成！' : '');
        msg.className = 'pp-message ok';
        ref('submit').disabled = true;
      } else {
        msg.textContent = result.error;
        msg.className = 'pp-message error';
      }
    });
  }

  function showScan(site, fluid) {
    const screen = ref('screen');
    if (!screen) return;
    screen.classList.toggle('fluid', fluid);
    screen.querySelector('.us-label').textContent =
      `${ULTRASOUND_SITES[site]}：` + (fluid ? '可見無回音液體（疑似出血）' : '未見明顯液體');
  }

  // -------------------------------------------------------------------------
  // CPR＋AED
  // -------------------------------------------------------------------------

  function buildCprAed() {
    session = createCprAedSession(deps.cprRules);
    els.body.innerHTML = `
      <div class="station-columns">
        <section class="pp-panel">
          <h2>CPR：按<strong>空白鍵</strong>＝按壓一次</h2>
          <div class="cpr-rate"><span data-ref="rate">0</span><small>次／分</small></div>
          <div class="cpr-gauge">
            <div class="cpr-zone" data-ref="zone"></div>
            <div class="cpr-needle" data-ref="needle"></div>
          </div>
          <div class="cpr-scale"><span>0</span><span>40</span><span>80</span><span>120</span><span>160</span></div>
          <div class="cpr-progress"><div class="cpr-progress-bar" data-ref="progress"></div></div>
          <div class="cpr-progress-text" data-ref="progressText"></div>
          <div class="pp-message" data-ref="cprMessage"></div>
        </section>
        <section class="pp-panel">
          <h2>AED：點選貼片位置（再點一次可撕掉）</h2>
          <svg class="body-map" viewBox="0 0 320 370">${BODY_SVG}<g data-ref="pads"></g></svg>
          <div class="aed-buttons">
            <button class="reg-btn" data-ref="analyze">分析</button>
            <button class="reg-btn aed-shock" data-ref="shock" disabled>電擊</button>
          </div>
          <div class="aed-status" data-ref="aedStatus"></div>
          <div class="pp-message" data-ref="aedMessage"></div>
        </section>
      </div>
    `;
    const zone = ref('zone');
    zone.style.left = `${(session.rules.minRate / 160) * 100}%`;
    zone.style.width = `${((session.rules.maxRate - session.rules.minRate) / 160) * 100}%`;

    const pads = ref('pads');
    for (const [position, pos] of Object.entries(AED_SPOTS)) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.classList.add('spot', 'pad-spot');
      g.dataset.position = position;
      g.innerHTML = `<rect x="${pos.x - 18}" y="${pos.y - 12}" width="36" height="24" rx="5" />`;
      g.addEventListener('click', () => sensorInput.emit({ station: 'aed', type: 'pad_placed', position }));
      pads.appendChild(g);
    }
    ref('analyze').addEventListener('click', () => {
      const r = startAnalyze(session, now());
      setAedMessage(r.ok ? '' : r.error, r.ok ? '' : 'error');
    });
    ref('shock').addEventListener('click', () => shock(session, now()));
    loop();
  }

  function setAedMessage(text, kind) {
    const m = ref('aedMessage');
    if (!m) return;
    m.textContent = text;
    m.className = `pp-message ${kind}`;
  }

  function renderCprAed() {
    const v = sessionView(session, now());
    ref('rate').textContent = v.rate;
    ref('rate').parentElement.classList.toggle('in-zone', v.inZone);
    ref('needle').style.left = `${Math.min(100, (v.rate / 160) * 100)}%`;
    ref('progress').style.width = `${(v.progressMs / v.targetMs) * 100}%`;
    ref('progress').classList.toggle('done', v.cprDone);
    ref('progressText').textContent = v.cprDone
      ? '✔ CPR 完成 90 秒，請進行 AED'
      : `綠色區累計 ${formatMs(v.progressMs)} ／ ${formatMs(v.targetMs)}`;
    const cprMsg = ref('cprMessage');
    if (!v.cprDone && v.offZoneMs > 0 && v.progressMs > 0) {
      cprMsg.textContent = `⚠ 偏離綠色區 ${(v.offZoneMs / 1000).toFixed(1)} 秒（超過 ${v.offZoneLimitMs / 1000} 秒會歸零）`;
      cprMsg.className = 'pp-message error';
    } else if (!v.cprDone && v.resets > 0 && v.progressMs === 0) {
      cprMsg.textContent = `偏離太久，計時已歸零（第 ${v.resets} 次）`;
      cprMsg.className = 'pp-message error';
    } else {
      cprMsg.textContent = '';
    }

    for (const g of ref('pads').children) g.classList.toggle('placed', v.pads.includes(g.dataset.position));
    ref('analyze').disabled = finished || (!available && !softBlocked) || v.phase !== 'idle';
    ref('shock').disabled = v.phase !== 'ready';
    const status = {
      idle: v.pads.length < 2 ? `已貼 ${v.pads.length}／2 片` : v.padsCorrect ? '貼片位置正確，可以分析' : '已貼 2 片',
      analyzing: '⚡ 分析中…請勿碰觸病人！',
      ready: '⚡ 建議電擊！請勿碰觸病人，按「電擊」',
      shocking: '⚡ 電擊中…請勿碰觸病人！',
      done: '✔ 電擊完成',
    }[v.phase];
    const aedStatus = ref('aedStatus');
    aedStatus.textContent = status;
    aedStatus.classList.toggle('danger', v.danger);
    root.querySelector('.station-page').classList.toggle('danger', v.danger);
  }

  /**
   * 每 50 毫秒推進 AED 計時並重畫。
   * 用 setInterval 而不是 requestAnimationFrame：視窗不在最前面（例如正在看投影幕視窗）時，
   * requestAnimationFrame 會停止，AED 分析就永遠不會結束。
   */
  function loop() {
    clearInterval(timerId);
    timerId = setInterval(() => {
      if (root.hidden || station !== 'cpr_aed' || !session) {
        clearInterval(timerId);
        return;
      }
      if (updateSession(session, now()) === 'success') sendCprAedResult(true);
      renderCprAed();
    }, 50);
  }

  // -------------------------------------------------------------------------
  // 感測器事件
  // -------------------------------------------------------------------------

  /** 送出 CPR＋AED 結果；病人剛刷新還沒確認級數時，先排隊，確認後自動送出 */
  function sendCprAedResult(success) {
    if (!available) {
      pendingResults.push(success);
      setAedMessage(
        (success ? '✔ CPR＋AED 完成' : '✘ AED 運作中碰到病人，失敗！請重新貼片') + '（請先回病人頁確認級數，結果會自動送出）',
        success ? 'ok' : 'error');
      if (success) finished = true;
      return;
    }
    const result = deps.onCprAedResult(patientId, success);
    if (success) {
      finished = true;
      setAedMessage(result.ok ? '✔ CPR＋AED 完成' + (result.completed ? '。這次的狀況已處理完成！' : '') : result.error,
        result.ok ? 'ok' : 'error');
    } else {
      setAedMessage(`✘ AED 運作中碰到病人，失敗！請重新貼片。${result.error ?? ''}`, 'error');
    }
  }

  function onSensorEvent(event) {
    if (root.hidden || finished) return;
    if (!available && !softBlocked) return;
    if (station === 'ultrasound' && event.station === 'ultrasound' && event.type === 'scan') {
      const r = deps.onUltrasoundScan(patientId, event.position);
      if (r.ok) showScan(event.position, r.fluid);
    } else if (station === 'cpr_aed' && session) {
      if (handleSensorEvent(session, event) === 'fail') sendCprAedResult(false);
    }
  }

  return {
    open(id, stationId, displayName) {
      patientId = id;
      station = stationId;
      finished = false;
      available = true;
      softBlocked = false;
      pendingResults.length = 0;
      selectedSite = null;
      els.title.textContent = `${displayName}｜${stationId === 'ultrasound' ? '超音波' : 'CPR＋AED'}`;
      root.hidden = false;
      setBanner('');
      if (stationId === 'ultrasound') buildUltrasound();
      else buildCprAed();
    },
    close() {
      root.hidden = true;
      station = null;
      session = null;
      clearInterval(timerId);
    },
    get isOpen() {
      return !root.hidden;
    },
    get patientId() {
      return root.hidden ? null : patientId;
    },
    /** 用病人頁資料檢查實作站是否還能使用（病人死亡、時間到、失去病床…） */
    update(patientView) {
      if (root.hidden) return;
      const st = patientView.treatment.stations.find((x) => x.id === station);
      available = Boolean(st?.available);
      softBlocked = !available && patientView.alive && patientView.awaitingConfirm;
      // 確認級數後，把排隊中的結果送出
      if (available && pendingResults.length) {
        const queued = pendingResults.splice(0);
        for (const success of queued) {
          const result = deps.onCprAedResult(patientId, success);
          if (success) setAedMessage(result.ok ? '✔ CPR＋AED 結果已送出' + (result.completed ? '。這次的狀況已處理完成！' : '') : result.error, result.ok ? 'ok' : 'error');
        }
        return;
      }
      if (finished) return;
      if (softBlocked) setBanner('⚠ 病人狀態已刷新：CPR 可以繼續，但請盡快回病人頁確認級數', 'urgent');
      else if (!available) setBanner(`實作站目前無法使用：${st?.reason ?? patientView.treatment.reason ?? ''}`, 'urgent');
      else setBanner(station === 'cpr_aed' ? '提醒：AED 分析與電擊期間按到任何鍵＝碰到病人，會失敗' : '');
    },
  };
}

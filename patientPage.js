/**
 * 病人頁（只在筆電的操作視窗出現）
 *
 * 顯示 buildPatientView() 的資料：監視器樣式的生命徵象、已刷新的事件、檢傷按鈕。
 * 檢傷是兩步驟：先點顏色，再按「送出」，避免手滑；送出後鎖定。
 */

import { LEVELS, getLevel } from '../core/levels.js';
import { formatMs, formatMin } from '../core/dashboardView.js';
import { renderMedicalRecord } from './medicalRecord.js';
import { createIdentityForm } from './identityForm.js';

const VITAL_LABELS = [
  { key: 'HR', name: '心跳', unit: 'bpm' },
  { key: 'BP', name: '血壓', unit: 'mmHg' },
  { key: 'RR', name: '呼吸', unit: '次/分' },
  { key: 'SpO2', name: '血氧', unit: '%' },
  { key: 'GCS', name: '意識 GCS', unit: '' },
  { key: 'Temp', name: '體溫', unit: '°C' },
];

const KIND_LABELS = { initial: '初次檢傷', refresh: '刷新後檢傷', timeout: '超時，系統暫定' };

/**
 * @param {HTMLElement} root 病人頁容器
 * @param {object} handlers
 * @param {(patientId: string, level: number) => {ok: boolean, error?: string}} handlers.onSubmitTriage
 * @param {(patientId: string, input: string) => object} handlers.onSubmitDrug
 * @param {(patientId: string, serial: string, option: string|null) => object} handlers.onSubmitEquipment
 * @param {() => void} handlers.onClose
 */
export function createPatientPage(root, {
  onSubmitTriage, onSubmitDrug, onSubmitEquipment, onOpenStation, onChooseDisposition, onClose, lookupDrug = () => null, lookupEquipment = () => null, onGuessIdentity = () => ({ ok: false }),
}) {
  root.innerHTML = `
    <div class="patient-page">
      <header class="pp-head">
        <button class="pp-back" data-ref="back">← 返回儀表板</button>
        <h1 class="pp-name" data-ref="name"></h1>
        <div class="pp-level" data-ref="level"></div>
      </header>
      <div class="pp-complaint" data-ref="complaint"></div>
      <div class="pp-banner" data-ref="banner"></div>

      <section class="monitor" data-ref="monitor"></section>

      <div class="pp-columns">
        <div class="pp-left">
        <section class="pp-panel">
          <h2>檢傷判級</h2>
          <div class="triage-buttons" data-ref="triageButtons"></div>
          <button class="triage-submit" data-ref="submit" disabled>請先選擇級數</button>
          <div class="pp-message" data-ref="message"></div>
        </section>
        <section class="pp-panel">
          <h2>治療</h2>
          <div class="tx-status" data-ref="txStatus"></div>
          <form class="reg-row" data-ref="drugForm">
            <input class="reg-input" data-ref="drugInput" autocomplete="off" placeholder="藥品代號-劑量，例如 X0X0-123" />
            <button class="reg-btn" data-ref="drugButton">給藥</button>
          </form>
          <div class="drug-preview" data-ref="drugPreview"></div>
          <form class="reg-row tx-row" data-ref="eqForm">
            <input class="reg-input" data-ref="eqInput" autocomplete="off" placeholder="輸入物品上的序號" />
            <button class="reg-btn" data-ref="eqButton">使用器材</button>
          </form>
          <div class="drug-preview" data-ref="eqPreview"></div>
          <div class="tx-options" data-ref="eqOptions" hidden></div>
          <div class="tx-stations" data-ref="stations"></div>
          <div class="pp-message" data-ref="txMessage"></div>
          <ul class="pp-list tx-accepted" data-ref="txAccepted"></ul>
        </section>
        <section class="pp-panel">
          <h2>去向（病人穩定後選擇；太早轉出病人會回診並扣分）</h2>
          <div class="dispo-buttons" data-ref="dispoButtons"></div>
          <button class="triage-submit" data-ref="dispoSubmit" disabled>請先選擇去向</button>
          <div class="pp-message" data-ref="dispoMessage"></div>
        </section>
        </div>
        <section class="pp-panel">
          <h2>病歷</h2>
          <div class="pp-record" data-ref="record"></div>
          <h2>狀況紀錄</h2>
          <ul class="pp-list" data-ref="events"></ul>
          <h2>我的判級紀錄（已鎖定）</h2>
          <ul class="pp-list" data-ref="history"></ul>
        </section>
      </div>
    </div>
  `;
  const ref = (name) => root.querySelector(`[data-ref="${name}"]`);
  const els = {
    back: ref('back'), name: ref('name'), level: ref('level'), complaint: ref('complaint'),
    banner: ref('banner'), monitor: ref('monitor'), triageButtons: ref('triageButtons'),
    submit: ref('submit'), message: ref('message'), events: ref('events'), history: ref('history'),
    record: ref('record'),
    txStatus: ref('txStatus'), drugForm: ref('drugForm'), drugInput: ref('drugInput'), drugButton: ref('drugButton'),
    eqForm: ref('eqForm'), eqInput: ref('eqInput'), eqButton: ref('eqButton'), eqOptions: ref('eqOptions'),
    txMessage: ref('txMessage'), txAccepted: ref('txAccepted'), stations: ref('stations'), drugPreview: ref('drugPreview'), eqPreview: ref('eqPreview'),
    dispoButtons: ref('dispoButtons'), dispoSubmit: ref('dispoSubmit'), dispoMessage: ref('dispoMessage'),
  };

  // 生命徵象格子（只建一次）
  const vitalEls = {};
  for (const v of VITAL_LABELS) {
    const cell = document.createElement('div');
    cell.className = `vital vital-${v.key}`;
    cell.innerHTML = '<div class="vital-name"></div><div class="vital-value"></div><div class="vital-unit"></div>';
    cell.querySelector('.vital-name').textContent = v.name;
    cell.querySelector('.vital-unit').textContent = v.unit;
    els.monitor.appendChild(cell);
    vitalEls[v.key] = cell.querySelector('.vital-value');
  }

  // 五個檢傷顏色按鈕
  const levelButtons = new Map();
  for (const lv of LEVELS) {
    const btn = document.createElement('button');
    btn.className = 'triage-btn';
    btn.style.setProperty('--level-color', lv.hex);
    btn.innerHTML = `<span class="tb-num"></span><span class="tb-name"></span>`;
    btn.querySelector('.tb-num').textContent = `${lv.level} 級`;
    btn.querySelector('.tb-name').textContent = lv.name;
    btn.addEventListener('click', () => {
      selectedLevel = lv.level;
      render();
    });
    els.triageButtons.appendChild(btn);
    levelButtons.set(lv.level, btn);
  }

  let currentId = null;
  let selectedLevel = null;
  let lastView = null;
  let lastHistoryLength = -1;
  let lastEventsLength = -1;
  let lastRecordKey = null;
  const identityForm = createIdentityForm((input) => onGuessIdentity(currentId, input));

  els.back.addEventListener('click', () => onClose());

  // ---- 去向（兩步驟：先選、再送出）----
  let selectedDispo = null;
  els.dispoSubmit.addEventListener('click', () => {
    if (!currentId || !selectedDispo) return;
    const name = lastView.disposition.options.find((o) => o.id === selectedDispo)?.name;
    const result = onChooseDisposition(currentId, selectedDispo);
    selectedDispo = null;
    if (!result.ok) {
      setDispoMessage(result.error, 'error');
    } else if (result.outcome === 'returned') {
      setDispoMessage(`⚠ 病人回診！狀況還不穩定就轉出（${name}），病情加重，請重新檢傷`, 'error');
    } else {
      setDispoMessage(`已送出：${name}（已鎖定）。病人離開急診`, 'ok');
    }
    render();
  });
  function setDispoMessage(text, kind) {
    els.dispoMessage.textContent = text;
    els.dispoMessage.className = `pp-message ${kind}`;
  }

  // ---- 治療：給藥 ----
  // 打完藥品代號（「-」前面的部分）就立刻顯示是什麼藥，方便參賽者確認
  function updateDrugPreview() {
    const text = els.drugInput.value.trim();
    const code = text.split(/[-－‐‑‒–—―−]/)[0].trim();
    if (!code) {
      els.drugPreview.textContent = '';
      els.drugPreview.className = 'drug-preview';
      return;
    }
    const info = lookupDrug(code);
    if (info) {
      els.drugPreview.textContent = `${info.code} → ${info.name}（${info.zh}）`;
      els.drugPreview.className = 'drug-preview ok';
    } else {
      els.drugPreview.textContent = code.length >= 4 ? `查無藥品代號「${code}」` : '';
      els.drugPreview.className = 'drug-preview error';
    }
  }
  els.drugInput.addEventListener('input', updateDrugPreview);

  // 打完器材序號就顯示是什麼物品
  function updateEqPreview() {
    const serial = els.eqInput.value.trim();
    const info = serial ? lookupEquipment(serial) : null;
    els.eqPreview.textContent = info ? `${info.serial} → ${info.type}` : serial.length >= 6 ? `查無序號「${serial}」` : '';
    els.eqPreview.className = `drug-preview ${info ? 'ok' : 'error'}`;
  }
  els.eqInput.addEventListener('input', updateEqPreview);

  els.drugForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!currentId) return;
    const input = els.drugInput.value;
    const result = onSubmitDrug(currentId, input);
    if (result.ok || result.wrong) els.drugInput.value = '';
    updateDrugPreview();
    showTreatmentResult(result, `給藥 ${result.drug ?? input.trim()}`);
  });

  // ---- 治療：器材（需要選項時，先顯示選項按鈕，選完才真的使用）----
  let pendingSerial = null;
  function submitEquipment(option) {
    if (!currentId) return;
    const serial = pendingSerial ?? els.eqInput.value;
    const result = onSubmitEquipment(currentId, serial, option);
    if (result.needOption) {
      pendingSerial = serial;
      showOptions(result.type, result.options);
      setTxMessage(`「${result.type}」請選擇使用方式（選錯算治療錯誤，器材照樣用掉）`, '');
      return;
    }
    pendingSerial = null;
    els.eqOptions.hidden = true;
    if (result.ok || result.wrong) els.eqInput.value = '';
    updateEqPreview();
    showTreatmentResult(result, `器材 ${result.type ?? ''}${option ? `（${option}）` : ''}`);
  }
  els.eqForm.addEventListener('submit', (e) => {
    e.preventDefault();
    pendingSerial = null;
    submitEquipment(null);
  });
  function showOptions(type, options) {
    els.eqOptions.innerHTML = '';
    for (const opt of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'reg-btn tx-option';
      b.textContent = opt;
      b.addEventListener('click', () => submitEquipment(opt));
      els.eqOptions.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'reg-btn tx-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      pendingSerial = null;
      els.eqOptions.hidden = true;
      setTxMessage('', '');
    });
    els.eqOptions.appendChild(cancel);
    els.eqOptions.hidden = false;
  }

  function setTxMessage(text, kind) {
    els.txMessage.textContent = text;
    els.txMessage.className = `pp-message ${kind}`;
  }
  function showTreatmentResult(result, label) {
    if (result.ok) {
      setTxMessage(result.completed ? `✔ ${label} 正確。這次的狀況已處理完成！` : `✔ ${label} 正確`, 'ok');
    } else {
      setTxMessage(result.error, 'error');
    }
  }
  els.submit.addEventListener('click', () => {
    if (!currentId || selectedLevel == null) return;
    // 先記下級數：送出後畫面會立刻重畫，selectedLevel 會被清掉
    const lv = getLevel(selectedLevel);
    const result = onSubmitTriage(currentId, lv.level);
    if (result.ok) {
      const bedFull = result.notes.some((n) => n.type === 'bedFull' && n.patientId === currentId);
      showMessage(
        `已送出：${lv.level} 級 ${lv.name}（已鎖定，不能修改）` + (bedFull ? '　⚠ 急救床已滿，此病人沒有病床' : ''),
        bedFull ? 'error' : 'ok',
      );
      selectedLevel = null;
    } else {
      showMessage(result.error, 'error');
    }
  });

  function showMessage(text, kind) {
    els.message.textContent = text;
    els.message.className = `pp-message ${kind}`;
  }

  function render() {
    const view = lastView;
    if (!view) return;

    els.name.textContent = view.displayName;
    const judged = getLevel(view.judgedLevel);
    els.level.textContent = judged
      ? `目前：${judged.level} 級 ${judged.name}${view.hasBed ? '（急救床）' : ''}`
      : '尚未判級';
    els.level.style.color = judged ? judged.hex : '';
    els.complaint.textContent = view.chiefComplaint ? `主訴：${view.chiefComplaint}` : '';
    root.querySelector('.patient-page').classList.toggle('dead', !view.alive);

    // 狀態橫幅
    let banner = '';
    let urgent = false;
    if (!view.alive) banner = `病人已於 ${formatMin(view.diedAtMin)} 死亡，無法再作答`;
    else if (view.left) banner = `病人已於 ${formatMin(view.left.atMin)} 離開急診（${view.left.choiceName}）`;
    else if (!view.arrived) banner = '病人尚未到院';
    else if (view.initialCountdownMs != null) {
      banner = `請在 ${formatMs(view.initialCountdownMs)} 內完成初次檢傷（第 10 分還沒判，系統暫定三級，該次 0 分）`;
      urgent = true;
    }
    else if (view.awaitingConfirm) {
      banner = view.lastRefreshHadNewEvents
        ? `⚠ 有新狀況！請在 ${formatMs(view.ignoreInMs ?? 0)} 內重新檢傷（維持原級數也要送出，超時扣分）`
        : '狀態已刷新，無新狀況。請確認級數（維持原級數也要送出）';
      if (view.lastRefreshHadNewEvents && view.ignoreInMs == null) banner = '⚠ 有新狀況！請重新檢傷（已超過回應時限，已扣分）';
      urgent = true;
    } else if (view.refreshInMs != null) banner = `下次刷新：${formatMs(view.refreshInMs)}`;
    if (view.alive && view.noBed) banner += '　｜　急救床已滿：此病人沒有病床';
    els.banner.textContent = banner;
    els.banner.classList.toggle('urgent', urgent);

    // 生命徵象：看不到的顯示 --
    for (const v of VITAL_LABELS) {
      vitalEls[v.key].textContent = v.key in view.vitals ? String(view.vitals[v.key]) : '--';
      vitalEls[v.key].classList.toggle('hidden-vital', !(v.key in view.vitals));
    }

    // 檢傷按鈕
    for (const [level, btn] of levelButtons) {
      btn.disabled = !view.canTriage;
      btn.classList.toggle('selected', level === selectedLevel);
      btn.classList.toggle('current', level === view.judgedLevel);
    }
    if (!view.canTriage) {
      selectedLevel = null;
      els.submit.disabled = true;
      els.submit.textContent = view.triageBlockedReason ?? '目前不能判級';
    } else if (selectedLevel == null) {
      els.submit.disabled = true;
      els.submit.textContent = view.triageMode === 'refresh' ? '請選擇級數（維持原級數也要選）' : '請先選擇級數';
    } else {
      const lv = getLevel(selectedLevel);
      const keep = view.triageMode === 'refresh' && selectedLevel === view.judgedLevel;
      els.submit.disabled = false;
      els.submit.textContent = `${keep ? '確認維持' : '送出'} ${lv.level} 級 ${lv.name}（送出後無法修改）`;
      els.submit.style.setProperty('--level-color', lv.hex);
    }

    // 去向面板
    const dispo = view.disposition;
    const dispoKey = JSON.stringify([dispo.canChoose, dispo.options.map((o) => o.id), selectedDispo]);
    if (els.dispoButtons.dataset.key !== dispoKey) {
      els.dispoButtons.dataset.key = dispoKey;
      els.dispoButtons.innerHTML = '';
      for (const o of dispo.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'reg-btn dispo-btn' + (o.id === selectedDispo ? ' selected' : '');
        b.textContent = o.name;
        b.disabled = !dispo.canChoose;
        b.addEventListener('click', () => {
          selectedDispo = o.id;
          render();
        });
        els.dispoButtons.appendChild(b);
      }
    }
    if (view.left) {
      els.dispoSubmit.disabled = true;
      els.dispoSubmit.textContent = `已離院：${view.left.choiceName}`;
    } else if (!dispo.canChoose) {
      selectedDispo = null;
      els.dispoSubmit.disabled = true;
      els.dispoSubmit.textContent = dispo.reason;
    } else if (!selectedDispo) {
      els.dispoSubmit.disabled = true;
      els.dispoSubmit.textContent = '請先選擇去向';
    } else {
      els.dispoSubmit.disabled = false;
      els.dispoSubmit.textContent = `確定：${dispo.options.find((o) => o.id === selectedDispo).name}（送出後無法修改）`;
    }

    // 治療面板
    const tx = view.treatment;
    els.txStatus.textContent = tx.canTreat ? `需要處理：${tx.eventDescription}` : tx.reason;
    els.txStatus.classList.toggle('urgent', tx.canTreat);
    els.drugButton.disabled = !tx.canTreat;
    const eqCool = tx.equipmentCooldownMs > 0;
    els.eqButton.disabled = !tx.canTreat || eqCool;
    els.eqButton.textContent = eqCool ? `冷卻 ${formatMs(tx.equipmentCooldownMs)}` : '使用器材';
    if (!tx.canTreat) {
      els.eqOptions.hidden = true;
      pendingSerial = null;
    }
    // 實作站按鈕（只在需要的時候能按）
    const stationKey = JSON.stringify(tx.stations);
    if (els.stations.dataset.key !== stationKey) {
      els.stations.dataset.key = stationKey;
      els.stations.innerHTML = '';
      for (const st of tx.stations) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'reg-btn tx-station';
        b.textContent = `前往實作站：${st.name}`;
        b.disabled = !st.available;
        b.title = st.reason ?? '';
        b.addEventListener('click', () => onOpenStation(currentId, st.id));
        els.stations.appendChild(b);
      }
      const reasons = tx.canTreat ? tx.stations.filter((st) => !st.available && st.reason?.includes('急救床')) : [];
      if (reasons.length) {
        const note = document.createElement('div');
        note.className = 'tx-station-note';
        note.textContent = reasons[0].reason;
        els.stations.appendChild(note);
      }
    }

    const acceptedKey = tx.accepted.join('|');
    if (els.txAccepted.dataset.key !== acceptedKey) {
      els.txAccepted.dataset.key = acceptedKey;
      els.txAccepted.innerHTML = '';
      for (const text of tx.accepted) {
        const li = document.createElement('li');
        li.textContent = `✔ ${text}`;
        els.txAccepted.appendChild(li);
      }
    }

    // 病歷：掛號後才解鎖
    const recordKey = view.medicalRecord ? 'unlocked' : view.registration;
    if (recordKey !== lastRecordKey) {
      lastRecordKey = recordKey;
      els.record.innerHTML = '';
      if (view.medicalRecord) {
        renderMedicalRecord(els.record, view.medicalRecord);
        els.record.appendChild(identityForm.el);
      } else {
        els.record.innerHTML = '<p class="muted"></p>';
        els.record.querySelector('p').textContent =
          view.registration === 'windowOpen'
            ? '🔒 視窗已解鎖，請到掛號櫃台輸入號碼解鎖歷史病例'
            : '🔒 掛號後才能查看病歷（請到掛號櫃台選這位病人，解鎖視窗）';
      }
    }

    if (view.medicalRecord) identityForm.update(view.identity);

    // 事件與判級紀錄（有變動才重畫）
    if (view.events.length !== lastEventsLength) {
      lastEventsLength = view.events.length;
      els.events.innerHTML = '';
      if (view.events.length === 0) els.events.innerHTML = '<li class="muted">目前沒有新狀況</li>';
      for (const ev of view.events) {
        const li = document.createElement('li');
        li.textContent = `[${formatMin(ev.seenAtMin)} 刷新] ${ev.description}`;
        els.events.appendChild(li);
      }
    }
    if (view.triageHistory.length !== lastHistoryLength) {
      lastHistoryLength = view.triageHistory.length;
      els.history.innerHTML = '';
      if (view.triageHistory.length === 0) els.history.innerHTML = '<li class="muted">尚未判級</li>';
      for (const r of view.triageHistory) {
        const lv = getLevel(r.level);
        const li = document.createElement('li');
        li.innerHTML = '<span class="dot"></span><span class="txt"></span>';
        li.querySelector('.dot').style.background = lv.hex;
        li.querySelector('.txt').textContent = `${formatMin(r.atMin)}　${KIND_LABELS[r.kind]}：${lv.level} 級 ${lv.name}`;
        els.history.appendChild(li);
      }
    }
  }

  return {
    /** 打開某位病人 */
    open(patientId) {
      if (patientId !== currentId) {
        currentId = patientId;
        selectedLevel = null;
        lastHistoryLength = -1;
        lastEventsLength = -1;
        lastRecordKey = null;
        identityForm.reset();
        showMessage('', '');
        setTxMessage('', '');
        setDispoMessage('', '');
        selectedDispo = null;
        els.dispoButtons.dataset.key = '';
        pendingSerial = null;
        els.eqOptions.hidden = true;
        els.txAccepted.dataset.key = '';
      }
      root.hidden = false;
    },
    close() {
      root.hidden = true;
      currentId = null;
    },
    get currentId() {
      return root.hidden ? null : currentId;
    },
    /** 用最新資料更新畫面 */
    update(view) {
      lastView = view;
      render();
    },
  };
}

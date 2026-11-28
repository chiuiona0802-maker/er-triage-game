/**
 * 掛號櫃台（只在筆電的操作視窗出現）
 *
 * 流程：
 * 1. 先選要幫哪位病人掛號
 * 2. 解鎖視窗：輸入考題解出的密碼
 * 3. 解鎖歷史病例：輸入 5 位數號碼（可以用「幾 A 幾 B」提示，全隊共用）
 *
 * 只顯示 buildRegistrationView() 的資料（不含任何答案）。
 * 輸入框只建立一次，畫面更新時不會清掉參賽者正在打的字。
 */

import { formatMs } from '../core/dashboardView.js';
import { renderMedicalRecord } from './medicalRecord.js';
import { createIdentityForm } from './identityForm.js';
import { runPython, formatTerminal } from '../core/miniPython.js';

const REG_LABELS = { none: '未掛號', windowOpen: '視窗已解鎖', registered: '已掛號', forced: '強制掛號' };

/**
 * @param {HTMLElement} root
 * @param {object} handlers
 * @param {(patientId: string, input: string) => object} handlers.onSubmitA 解鎖視窗
 * @param {(patientId: string, input: string) => object} handlers.onSubmitB 解鎖歷史病例
 * @param {(patientId: string, input: string) => object} handlers.onHint
 * @param {() => void} handlers.onClose
 */
export function createRegistrationPage(root, { onSubmitA, onSubmitB, onHint, onGuessIdentity = () => ({ ok: false }), onClose }) {
  root.innerHTML = `
    <div class="reg-page">
      <header class="pp-head">
        <button class="pp-back" data-ref="back">← 返回儀表板</button>
        <h1 class="pp-name">掛號櫃台</h1>
        <div class="reg-info" data-ref="info"></div>
      </header>

      <section class="pp-panel">
        <h2>1. 選擇要掛號的病人</h2>
        <div class="reg-patients" data-ref="patients"></div>
      </section>

      <section class="pp-panel" data-ref="stepA">
        <h2 data-ref="stepATitle">2. 解鎖視窗</h2>
        <div class="reg-puzzle" data-ref="puzzle"></div>
        <form class="reg-row" data-ref="aForm">
          <input class="reg-input" data-ref="aInput" autocomplete="off" placeholder="輸入解鎖視窗的密碼" />
          <button class="reg-btn" data-ref="aButton">解鎖視窗</button>
        </form>
        <div class="pp-message" data-ref="aMessage"></div>
      </section>

      <section class="pp-panel reg-window" data-ref="stepB">
        <h2 data-ref="stepBTitle">3. 解鎖歷史病例</h2>
        <form class="reg-row" data-ref="bForm">
          <input class="reg-input" data-ref="bInput" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="輸入 5 位數號碼" />
          <button class="reg-btn" data-ref="bButton">解鎖歷史病例</button>
        </form>
        <div class="pp-message" data-ref="bMessage"></div>
        <form class="reg-row reg-hint-row" data-ref="hForm">
          <input class="reg-input" data-ref="hInput" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="猜 5 碼" />
          <button class="reg-btn reg-btn-hint" data-ref="hButton">幾 A 幾 B 提示</button>
        </form>
        <div class="pp-message" data-ref="hMessage"></div>
      </section>

      <div class="pp-message" data-ref="done"></div>

      <section class="pp-panel reg-record" data-ref="recordPanel" hidden>
        <h2 data-ref="recordTitle">歷史病歷</h2>
        <div data-ref="record"></div>
      </section>
    </div>
  `;
  const ref = (name) => root.querySelector(`[data-ref="${name}"]`);
  const els = Object.fromEntries(
    ['back', 'info', 'patients', 'puzzle', 'stepA', 'stepATitle', 'aForm', 'aInput', 'aButton', 'aMessage', 'stepB', 'stepBTitle',
      'bForm', 'bInput', 'bButton', 'bMessage', 'hForm', 'hInput', 'hButton', 'hMessage', 'done',
      'recordPanel', 'recordTitle', 'record'].map((n) => [n, ref(n)]),
  );
  let lastView = null;
  let selectedId = null;
  /** 參賽者改過的程式碼（換病人再回來還在；按「重置程式碼」才會恢復原狀） */
  const codeDrafts = new Map();
  const identityForm = createIdentityForm((input) => onGuessIdentity(selectedId, input));

  function setMessage(el, text, kind = '') {
    el.textContent = text;
    el.className = `pp-message ${kind}`;
  }
  function clearMessages() {
    for (const el of [els.aMessage, els.bMessage, els.hMessage, els.done]) setMessage(el, '');
  }
  const selected = () => lastView?.patients.find((p) => p.id === selectedId) ?? null;

  els.back.addEventListener('click', () => onClose());

  els.aForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!selectedId) return;
    const result = onSubmitA(selectedId, els.aInput.value);
    els.aInput.value = '';
    if (result.ok) {
      setMessage(els.aMessage, '✔ 視窗已解鎖，請輸入號碼解鎖歷史病例', 'ok');
      setTimeout(() => els.bInput.focus(), 0);
    } else {
      setMessage(els.aMessage, result.error + (result.cooldown ? '（冷卻 10 秒）' : ''), 'error');
    }
  });
  els.bForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!selectedId) return;
    const result = onSubmitB(selectedId, els.bInput.value);
    els.bInput.value = '';
    if (result.ok) setMessage(els.done, `✔ ${selected()?.displayName ?? ''} 掛號成功！歷史病例已解鎖（可到病人頁查看）`, 'ok');
    else setMessage(els.bMessage, result.error + (result.cooldown ? '（冷卻 10 秒）' : ''), 'error');
  });
  els.hForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!selectedId) return;
    const guess = els.hInput.value;
    const result = onHint(selectedId, guess);
    if (result.ok) {
      els.hInput.value = '';
      setMessage(els.hMessage, `${guess.trim()} → ${result.a}A${result.b}B（提示剩 ${result.hintsLeft} 次）`, 'ok');
    } else {
      setMessage(els.hMessage, result.error, 'error');
    }
  });

  /** 文字題目：故事、任務、程式碼（有行號）、終端機輸出、備註。全部用 textContent，不會被當成網頁語法 */
  function renderTextPuzzle(container, puzzle) {
    const add = (tag, className, text) => {
      const el = document.createElement(tag);
      el.className = className;
      if (text != null) el.textContent = text;
      container.appendChild(el);
      return el;
    };
    if (puzzle.intro) add('div', 'puzzle-intro', puzzle.intro);
    if (puzzle.task) add('div', 'puzzle-task', `任務：${puzzle.task}`);
    if (puzzle.answerFormat) add('div', 'puzzle-answer-format', puzzle.answerFormat);
    if (puzzle.questions.length) {
      const ol = add('ol', 'puzzle-questions');
      for (const q of puzzle.questions) {
        const li = document.createElement('li');
        li.textContent = q;
        ol.appendChild(li);
      }
    }
    if (puzzle.code.length && puzzle.runnable) {
      renderCodeEditor(container, puzzle, add);
      return;
    }
    if (puzzle.code.length) {
      const pre = add('div', 'puzzle-code');
      puzzle.code.forEach((line, i) => {
        const row = document.createElement('div');
        row.className = 'puzzle-code-line';
        const no = document.createElement('span');
        no.className = 'puzzle-code-no';
        no.textContent = String(i + 1);
        const text = document.createElement('span');
        text.className = 'puzzle-code-text';
        text.textContent = line || ' ';
        row.append(no, text);
        pre.appendChild(row);
      });
    }
    if (puzzle.output.length) {
      add('div', 'puzzle-task', puzzle.outputTitle);
      add('pre', 'puzzle-terminal', puzzle.output.join('\n'));
    }
    if (puzzle.expected.length) {
      add('div', 'puzzle-task expected-title', puzzle.expectedTitle);
      add('pre', 'puzzle-terminal expected', puzzle.expected.join('\n'));
    }
    if (puzzle.note) add('div', 'puzzle-note', puzzle.note);
  }

  /**
   * 可以修改、執行的程式碼題目：左邊行號、右邊可編輯的程式碼，
   * 「執行」用內建的迷你 Python 跑一次，結果顯示在下方終端機；「重置程式碼」恢復題目原本的程式。
   */
  function renderCodeEditor(container, puzzle, add) {
    const original = puzzle.code.join('\n');
    const draftKey = selectedId;
    const editor = add('div', 'code-editor');
    const gutter = document.createElement('pre');
    gutter.className = 'code-gutter';
    gutter.setAttribute('aria-hidden', 'true');
    const input = document.createElement('textarea');
    input.className = 'code-input';
    input.id = `code-${draftKey}`;
    input.spellcheck = false;
    input.wrap = 'off';
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-label', `${puzzle.fileName} 程式碼`);
    input.value = codeDrafts.get(draftKey) ?? original;
    editor.append(gutter, input);

    const actions = add('div', 'code-actions');
    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'reg-btn';
    runBtn.textContent = '▶ 執行程式';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'reg-btn tx-cancel';
    resetBtn.textContent = '重置程式碼';
    const status = document.createElement('span');
    status.className = 'code-status';
    actions.append(runBtn, resetBtn, status);

    // 左邊：實際執行的輸出；右邊：正確輸出，方便對照
    const compare = add('div', 'terminal-compare');
    const actualBox = document.createElement('div');
    const actualTitle = document.createElement('div');
    actualTitle.className = 'puzzle-task';
    actualTitle.textContent = puzzle.outputTitle;
    const terminal = document.createElement('pre');
    terminal.className = 'puzzle-terminal';
    terminal.textContent = puzzle.output.join('\n');
    actualBox.append(actualTitle, terminal);
    compare.appendChild(actualBox);
    if (puzzle.expected.length) {
      const expectedBox = document.createElement('div');
      const expectedTitle = document.createElement('div');
      expectedTitle.className = 'puzzle-task expected-title';
      expectedTitle.textContent = puzzle.expectedTitle;
      const expected = document.createElement('pre');
      expected.className = 'puzzle-terminal expected';
      expected.textContent = puzzle.expected.join('\n');
      expectedBox.append(expectedTitle, expected);
      compare.appendChild(expectedBox);
    }

    const refresh = () => {
      const count = input.value.split('\n').length;
      gutter.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
      const changed = input.value !== original;
      status.textContent = changed ? '（已修改）' : '';
    };
    input.addEventListener('input', () => {
      codeDrafts.set(draftKey, input.value);
      resetArmed = false;
      resetBtn.textContent = '重置程式碼';
      refresh();
    });
    // Tab 插入 4 個空格；Enter 自動保留縮排（冒號結尾再多縮 4 格）
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        input.setRangeText('    ', input.selectionStart, input.selectionEnd, 'end');
        input.dispatchEvent(new Event('input'));
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const before = input.value.slice(0, input.selectionStart);
        const lineText = before.slice(before.lastIndexOf('\n') + 1);
        let indent = /^ */.exec(lineText)[0];
        if (/:\s*(#.*)?$/.test(lineText)) indent += '    ';
        input.setRangeText(`\n${indent}`, input.selectionStart, input.selectionEnd, 'end');
        input.dispatchEvent(new Event('input'));
      }
    });

    runBtn.addEventListener('click', () => {
      const code = input.value;
      const result = runPython(code);
      terminal.textContent = formatTerminal(puzzle.fileName, result, code.split('\n'));
      terminal.classList.toggle('has-error', Boolean(result.error));
    });

    // 重置要按兩次，避免不小心把改好的程式碼清掉
    let resetArmed = false;
    resetBtn.addEventListener('click', () => {
      if (!resetArmed) {
        resetArmed = true;
        resetBtn.textContent = '再按一次確定重置';
        return;
      }
      resetArmed = false;
      resetBtn.textContent = '重置程式碼';
      input.value = original;
      codeDrafts.delete(draftKey);
      terminal.textContent = puzzle.output.join('\n');
      terminal.classList.remove('has-error');
      refresh();
    });

    if (puzzle.note) add('div', 'puzzle-note', puzzle.note);
    // 等元素放進畫面後再算高度
    requestAnimationFrame(refresh);
    refresh();
  }

  function select(id) {
    if (id === selectedId) return;
    selectedId = id;
    clearMessages();
    render();
    if (selected()?.registration === 'none') els.aInput.focus();
    else if (selected()?.registration === 'windowOpen') els.bInput.focus();
  }

  function render() {
    const view = lastView;
    if (!view) return;
    els.info.textContent =
      `幾 A 幾 B 提示剩 ${view.abHintsLeft} 次　｜　` +
      (view.forced ? '已強制掛號' : `第 ${view.forceAtMin} 分強制掛號（不給掛號分數）`);

    // 病人按鈕（狀態改變才重畫）
    const key = JSON.stringify([selectedId, view.patients.map((p) => [p.registration, p.alive])]);
    if (els.patients.dataset.key !== key) {
      els.patients.dataset.key = key;
      els.patients.innerHTML = '';
      for (const p of view.patients) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `reg-patient reg-${p.registration}` + (p.id === selectedId ? ' selected' : '') + (p.alive ? '' : ' dead');
        b.innerHTML = '<span class="n"></span><span class="s"></span>';
        b.querySelector('.n').textContent = p.displayName;
        b.querySelector('.s').textContent = p.alive ? REG_LABELS[p.registration] : `${REG_LABELS[p.registration]}（已死亡）`;
        b.addEventListener('click', () => select(p.id));
        els.patients.appendChild(b);
      }
    }

    const p = selected();
    const step = !p ? 'pick' : !p.alive ? 'dead' : p.registration === 'none' ? 'a' : p.registration === 'windowOpen' ? 'b' : 'done';
    els.stepA.hidden = step !== 'a';
    els.stepB.hidden = step !== 'b';
    // 題目：換病人時才重畫（圖片很大，不要每 0.25 秒重載）
    const puzzleKey = step === 'a' ? p.id : '';
    if (els.puzzle.dataset.key !== puzzleKey) {
      els.puzzle.dataset.key = puzzleKey;
      els.puzzle.innerHTML = '';
      if (step === 'a' && p.puzzle) {
        const title = document.createElement('div');
        title.className = 'reg-puzzle-title';
        title.textContent = `題目：${p.puzzle.title}` + (p.puzzle.hint ? `　｜　${p.puzzle.hint}` : '');
        els.puzzle.appendChild(title);
        renderTextPuzzle(els.puzzle, p.puzzle);
        const gallery = document.createElement('div');
        gallery.className = `reg-puzzle-images layout-${p.puzzle.layout}`;
        els.puzzle.appendChild(gallery);
        for (const src of p.puzzle.images) {
          const a = document.createElement('a');
          a.href = src;
          a.target = '_blank';
          a.title = '點圖片可以開新分頁放大看';
          const img = document.createElement('img');
          img.src = src;
          img.alt = p.puzzle.title;
          a.appendChild(img);
          gallery.appendChild(a);
        }
      } else if (step === 'a') {
        els.puzzle.innerHTML = '<div class="reg-puzzle-title">這位病人的題目在實體場佈上</div>';
      }
    }

    if (p) {
      els.stepATitle.textContent = `2. 解鎖視窗：${p.displayName}`;
      els.stepBTitle.textContent = `3. 解鎖歷史病例：${p.displayName}`;
    }
    if (step === 'pick') setMessage(els.done, '請先選擇要幫哪位病人掛號');
    else if (step === 'dead') setMessage(els.done, `${p.displayName} 已死亡，無法掛號`, 'error');
    else if (step === 'done' && !els.done.textContent.startsWith('✔')) {
      setMessage(els.done, `${p.displayName}：${REG_LABELS[p.registration]}，歷史病例已解鎖`, 'ok');
    } else if (step === 'a' || step === 'b') {
      if (!els.done.textContent.startsWith('✔')) setMessage(els.done, '');
    }

    // 已解鎖歷史病例：下方顯示可捲動的病歷視窗（換病人或剛解鎖時才重畫，避免捲動位置被重設）
    const recordKey = step === 'done' && p.medicalRecord ? p.id : '';
    if (els.recordPanel.dataset.key !== recordKey) {
      els.recordPanel.dataset.key = recordKey;
      els.recordPanel.hidden = !recordKey;
      if (recordKey) {
        els.recordTitle.textContent = `${p.displayName}｜歷史病歷`;
        renderMedicalRecord(els.record, p.medicalRecord);
        identityForm.reset();
        els.record.appendChild(identityForm.el);
      }
    }
    if (recordKey) identityForm.update(p.identity);

    const coolA = view.cooldownAMs > 0;
    els.aButton.disabled = coolA;
    els.aButton.textContent = coolA ? `冷卻 ${formatMs(view.cooldownAMs)}` : '解鎖視窗';
    const coolB = view.cooldownBMs > 0;
    els.bButton.disabled = coolB;
    els.bButton.textContent = coolB ? `冷卻 ${formatMs(view.cooldownBMs)}` : '解鎖歷史病例';
    els.hButton.disabled = view.abHintsLeft <= 0;
    els.hButton.textContent = view.abHintsLeft > 0 ? `幾 A 幾 B 提示（剩 ${view.abHintsLeft} 次）` : '提示已用完';
  }

  return {
    open() {
      root.hidden = false;
    },
    close() {
      root.hidden = true;
    },
    get isOpen() {
      return !root.hidden;
    },
    update(view) {
      lastView = view;
      render();
    },
  };
}

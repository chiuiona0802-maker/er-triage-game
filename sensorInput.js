/**
 * 感測器輸入抽象層（SensorInput）
 *
 * 遊戲邏輯只認得「統一格式的感測器事件」，不管事件是鍵盤、滑鼠還是 Arduino 送來的：
 *
 *   { station: 'cpr',        type: 'compression',               timestamp }  // 按壓一次
 *   { station: 'aed',        type: 'pad_placed', position,      timestamp }  // 貼上（或撕掉）一片貼片
 *   { station: 'aed',        type: 'touch',                     timestamp }  // 有人碰到病人
 *   { station: 'ultrasound', type: 'scan',       position,      timestamp }  // 掃描某個位置（之後是 NFC）
 *
 * timestamp 是毫秒（performance.now()，只用來算間隔）。
 *
 * 目前的來源：
 * - KeyboardSource：空白鍵＝按壓；任何鍵＝碰觸病人
 * - 畫面上的點擊（AED 貼片、超音波位置）直接呼叫 sensorInput.emit()
 * - 之後接 Arduino：見 webSerialSource.js，送出同樣格式的事件，遊戲邏輯完全不用改。
 */

export class SensorInput {
  constructor() {
    this.listeners = new Set();
  }

  /** 訂閱感測器事件；回傳取消訂閱的函式 */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 送出一個感測器事件（沒帶 timestamp 會自動補上） */
  emit(event) {
    const full = { timestamp: now(), ...event };
    for (const listener of this.listeners) listener(full);
  }
}

export function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * 鍵盤模擬：
 * - 空白鍵 → { station: 'cpr', type: 'compression' }
 * - 任何鍵（包含空白鍵）→ { station: 'aed', type: 'touch' }
 * 長按不會連發（忽略 repeat）。只有 isActive() 回傳 true 時才會送出事件。
 */
export class KeyboardSource {
  constructor(sensorInput, { isActive = () => true } = {}) {
    this.sensorInput = sensorInput;
    this.isActive = isActive;
    this.onKeyDown = (e) => {
      if (!this.isActive() || e.repeat) return;
      // 打字輸入框裡的按鍵不算
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault(); // 避免空白鍵捲動畫面或按到按鈕
        this.sensorInput.emit({ station: 'cpr', type: 'compression' });
      }
      this.sensorInput.emit({ station: 'aed', type: 'touch', key: e.code });
    };
  }

  start() {
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  stop() {
    window.removeEventListener('keydown', this.onKeyDown, true);
  }
}

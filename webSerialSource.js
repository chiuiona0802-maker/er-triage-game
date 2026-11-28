/**
 * Web Serial 來源（接 Arduino 用的範例，目前沒有真的接硬體）
 *
 * Chrome 內建 Web Serial API，可以直接讀 Arduino 從 USB 送來的文字，不需要網路、不需要安裝套件。
 * 只能在 localhost 或 https 頁面使用，而且第一次要由使用者點按鈕選擇序列埠。
 *
 * 約定 Arduino 每個事件送一行文字（Serial.println）：
 *   C                    → 按壓一次          { station: 'cpr', type: 'compression' }
 *   P:right_upper_chest  → 貼片接點接通      { station: 'aed', type: 'pad_placed', position: 'right_upper_chest' }
 *   T                    → 有人碰到病人      { station: 'aed', type: 'touch' }
 *   N:left_upper         → NFC 掃到某位置    { station: 'ultrasound', type: 'scan', position: 'left_upper' }
 *
 * Arduino 範例（壓力感測器接 A0，超過門檻算一次按壓）：
 *
 *   const int THRESHOLD = 600;
 *   bool pressed = false;
 *   void setup() { Serial.begin(9600); }
 *   void loop() {
 *     int v = analogRead(A0);
 *     if (!pressed && v > THRESHOLD) { pressed = true; Serial.println("C"); }
 *     if (pressed && v < THRESHOLD - 100) { pressed = false; }
 *     delay(5);
 *   }
 */

/** 把一行文字轉成感測器事件；看不懂的回傳 null */
export function parseSerialLine(line) {
  const text = line.trim();
  if (text === 'C') return { station: 'cpr', type: 'compression' };
  if (text === 'T') return { station: 'aed', type: 'touch' };
  if (text.startsWith('P:')) return { station: 'aed', type: 'pad_placed', position: text.slice(2) };
  if (text.startsWith('N:')) return { station: 'ultrasound', type: 'scan', position: text.slice(2) };
  return null;
}

export class WebSerialSource {
  constructor(sensorInput, { baudRate = 9600 } = {}) {
    this.sensorInput = sensorInput;
    this.baudRate = baudRate;
    this.port = null;
    this.reading = false;
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  /** 要在按鈕的 click 事件裡呼叫（瀏覽器規定要使用者操作才能選序列埠） */
  async connect() {
    if (!WebSerialSource.isSupported()) throw new Error('這個瀏覽器不支援 Web Serial，請用電腦版 Chrome');
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: this.baudRate });
    this.reading = true;
    this.readLoop(); // 不等待，背景持續讀取
  }

  async readLoop() {
    const decoder = new TextDecoderStream();
    this.port.readable.pipeTo(decoder.writable).catch(() => {});
    const reader = decoder.readable.getReader();
    let buffer = '';
    try {
      while (this.reading) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const event = parseSerialLine(line);
          if (event) this.sensorInput.emit(event);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  async disconnect() {
    this.reading = false;
    await this.port?.close().catch(() => {});
    this.port = null;
  }
}

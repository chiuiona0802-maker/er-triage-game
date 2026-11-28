/**
 * 遊戲時鐘
 *
 * 所有「遊戲經過了多久」都要從這裡取得。
 * 計算方式：用真實時間（Date.now()）相減，不是累加 setInterval 的次數，
 * 所以就算瀏覽器卡住、分頁被切到背景，時間也不會跑掉。
 *
 * 支援：
 * - 暫停／繼續（管理員用）
 * - 倍速、快轉（測試模式用，例如 10 倍速）
 * - 存檔／讀檔（toJSON / fromJSON），瀏覽器當機重開後可以接續
 *
 * 這個模組不碰畫面，可以直接用 node --test 測試。
 */

/** 時鐘狀態 */
export const ClockStatus = Object.freeze({
  IDLE: 'idle', // 還沒開始
  RUNNING: 'running', // 計時中
  PAUSED: 'paused', // 暫停中
});

export class GameClock {
  /**
   * @param {object} [options]
   * @param {() => number} [options.now] 取得真實時間（毫秒）的函式。測試時可以換成假的時間。
   */
  constructor({ now = () => Date.now() } = {}) {
    this._now = now;
    this.status = ClockStatus.IDLE;
    this.speed = 1;
    /** 已經累積的遊戲時間（毫秒），不包含目前正在跑的這一段 */
    this.accumulatedMs = 0;
    /** 目前這一段開始時的真實時間；暫停或還沒開始時是 null */
    this.segmentStartReal = null;
  }

  /** 開始計時（只能從「還沒開始」的狀態開始） */
  start() {
    if (this.status !== ClockStatus.IDLE) {
      throw new Error('時鐘已經開始過了，要重新開始請先 reset()');
    }
    this.status = ClockStatus.RUNNING;
    this.segmentStartReal = this._now();
  }

  /** 暫停 */
  pause() {
    if (this.status !== ClockStatus.RUNNING) return;
    this._foldSegment();
    this.segmentStartReal = null;
    this.status = ClockStatus.PAUSED;
  }

  /** 從暫停繼續 */
  resume() {
    if (this.status !== ClockStatus.PAUSED) return;
    this.segmentStartReal = this._now();
    this.status = ClockStatus.RUNNING;
  }

  /**
   * 設定倍速。改倍速之前已經經過的時間不受影響。
   * @param {number} speed 必須大於 0
   */
  setSpeed(speed) {
    if (!(typeof speed === 'number' && speed > 0 && Number.isFinite(speed))) {
      throw new Error(`倍速必須是大於 0 的數字，收到：${speed}`);
    }
    if (this.status === ClockStatus.RUNNING) {
      this._foldSegment();
    }
    this.speed = speed;
  }

  /**
   * 快轉（測試模式用）：直接把遊戲時間往後推 ms 毫秒。只能往前，不能倒退。
   * 遊戲引擎會依確切時間點補算這段期間發生的事，所以結果和正常跑完一樣。
   */
  advance(ms) {
    if (!(ms > 0)) return;
    if (this.status === ClockStatus.IDLE) throw new Error('遊戲還沒開始，不能快轉');
    this.accumulatedMs += ms;
  }

  /** 回到還沒開始的狀態（倍速保留） */
  reset() {
    this.status = ClockStatus.IDLE;
    this.accumulatedMs = 0;
    this.segmentStartReal = null;
  }

  /** 遊戲開始後經過的時間（毫秒，已套用倍速） */
  elapsedMs() {
    if (this.status !== ClockStatus.RUNNING) return this.accumulatedMs;
    return this.accumulatedMs + this._segmentGameMs();
  }

  /** 遊戲開始後經過的時間（分鐘，可能有小數） */
  elapsedMinutes() {
    return this.elapsedMs() / 60000;
  }

  isRunning() {
    return this.status === ClockStatus.RUNNING;
  }

  /** 轉成可以存進 localStorage 的資料 */
  toJSON() {
    return {
      status: this.status,
      speed: this.speed,
      accumulatedMs: this.accumulatedMs,
      segmentStartReal: this.segmentStartReal,
    };
  }

  /**
   * 從存檔還原。
   * 注意：計時中的存檔會用「真實時間」接續，也就是當機的那段時間也會算進遊戲裡
   * （比賽時間不會因為電腦當機而停下來）。
   */
  static fromJSON(data, options = {}) {
    const clock = new GameClock(options);
    clock.status = data.status;
    clock.speed = data.speed;
    clock.accumulatedMs = data.accumulatedMs;
    clock.segmentStartReal = data.segmentStartReal;
    return clock;
  }

  /** 目前這一段的遊戲時間（真實經過時間 × 倍速） */
  _segmentGameMs() {
    // 若電腦時間被往回調，不讓遊戲時間倒退
    const realDelta = Math.max(0, this._now() - this.segmentStartReal);
    return realDelta * this.speed;
  }

  /** 把目前這一段併入累積時間，並從現在重新開始一段 */
  _foldSegment() {
    this.accumulatedMs += this._segmentGameMs();
    this.segmentStartReal = this._now();
  }
}

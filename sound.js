/**
 * 提示音：用瀏覽器內建的 Web Audio API 產生，不需要音效檔，完全離線。
 * 注意：瀏覽器規定要先有一次點擊才會發出聲音（按「開始」就算）。
 */

let ctx = null;

function getContext() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** 響一串嗶聲。tones: [[頻率Hz, 秒數], ...] */
export function playTones(tones, volume = 0.2) {
  try {
    const ac = getContext();
    let t = ac.currentTime;
    for (const [freq, dur] of tones) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain).connect(ac.destination);
      osc.start(t);
      osc.stop(t + dur);
      t += dur + 0.05;
    }
  } catch {
    // 沒有音效裝置也不影響遊戲
  }
}

export const sounds = {
  /** 狀態刷新 */
  refresh: () => playTones([[880, 0.15], [880, 0.15]]),
  /** 輪到某位病人初次檢傷 */
  initialStart: () => playTones([[660, 0.2]]),
  /** 狀況處理完成 */
  handled: () => playTones([[660, 0.12], [880, 0.12], [1100, 0.2]]),
  /** 病人死亡 */
  death: () => playTones([[440, 0.3], [330, 0.3], [220, 0.8]], 0.25),
  /** 未理會扣分 */
  ignorePenalty: () => playTones([[200, 0.25], [200, 0.25]]),
  /** 時間到 */
  gameEnd: () => playTones([[523, 0.3], [392, 0.3], [262, 0.9]], 0.25),
  /** 初次檢傷超時 */
  timeout: () => playTones([[300, 0.4]]),
};

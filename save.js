/**
 * 自動存檔與恢復（純邏輯；真正寫入 localStorage 在 js/main.js）
 *
 * 存檔內容：時鐘（toJSON）＋遊戲狀態＋設定檔指紋。
 * 恢復時時鐘用真實時間接續：瀏覽器當機的那段時間也算在遊戲裡（比賽時間不會停）。
 * 如果設定檔在存檔之後被改過（指紋不同），就不自動恢復，避免狀態和設定對不上。
 */

export const SAVE_VERSION = 1;
export const SAVE_KEY = 'ed-triage-save';

/** 設定檔指紋（簡單的字串雜湊，只用來判斷有沒有改過） */
export function configHash(config) {
  const text = JSON.stringify(config);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

export function createSave(config, clockJson, state, savedAtMs) {
  return { version: SAVE_VERSION, savedAt: savedAtMs, configHash: configHash(config), clock: clockJson, state };
}

/**
 * 檢查存檔能不能用。
 * @returns {{ ok: boolean, reason?: string, save?: object }}
 */
export function parseSave(config, text) {
  if (!text) return { ok: false, reason: '沒有存檔' };
  let save;
  try {
    save = JSON.parse(text);
  } catch {
    return { ok: false, reason: '存檔損壞' };
  }
  if (save?.version !== SAVE_VERSION || !save.clock || !save.state) return { ok: false, reason: '存檔格式不符' };
  if (save.configHash !== configHash(config)) {
    return { ok: false, reason: '設定檔在存檔之後被修改過', save };
  }
  if (save.clock.status === 'idle') return { ok: false, reason: '遊戲還沒開始', save };
  return { ok: true, save };
}

/**
 * 遠端控制（只在線上分享版有作用）
 *
 * 讓管理員在自己的電腦按「開始／暫停／重置」，所有朋友的畫面同步開始。
 * 做法：線上版有一個共用的小資料庫，裡面只放一筆「遊戲控制」紀錄：
 *   control/game = { clock: 時鐘狀態, gameId: 這一場的代號 }
 * - 知道管理員密碼、而且分享權限是 Contributor（或更高）的人可以寫入；只有 Viewer 權限的人只能讀。
 * - 每個人的頁面即時監聽這筆紀錄，收到就把自己的時鐘換成同一個狀態。
 * - 每位玩家的作答還是存在自己的瀏覽器，不會互相影響。
 *
 * 在筆電本機執行（python3 serve.py）時沒有這個資料庫，回傳 null，遊戲照原本方式運作。
 */

const CONTROL_PATH = 'control/game';

/**
 * @param {(control: object | null) => void} onControl 收到最新的控制紀錄時呼叫（還沒有紀錄時是 null）
 * @returns {Promise<null | { publish(control: object): Promise<boolean> }>}
 */
export async function connectRemoteControl(onControl) {
  if (!window.claude?.use) return null; // 本機執行
  let db = null;
  try {
    db = await window.claude.use('db');
  } catch {
    db = null;
  }
  if (!db) return null;

  const ref = db.doc(CONTROL_PATH);
  ref.onSnapshot(
    (snap) => onControl(snap.exists ? snap.data() : null),
    (err) => console.warn('遠端控制連線中斷', err?.code, err?.message),
  );

  let writing = Promise.resolve();
  return {
    /** 寫入控制紀錄（只有擁有者會成功）；一次只寫一筆 */
    publish(control) {
      writing = writing.then(async () => {
        try {
          await ref.set(control);
          return true;
        } catch (err) {
          console.warn('無法寫入遠端控制', err?.code, err?.message);
          return false;
        }
      });
      return writing;
    },
  };
}

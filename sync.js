/**
 * 操作視窗 ↔ 投影幕視窗 同步
 *
 * 用瀏覽器內建的 BroadcastChannel（同一台電腦、同一個瀏覽器的分頁之間傳訊息，不需要網路）。
 * 只傳 buildDashboardView() 的結果，所以投影幕視窗永遠拿不到故事線或答案。
 */

const CHANNEL_NAME = 'ed-triage-display';

/** 操作視窗用：送出最新畫面資料，並回應投影幕視窗的「我剛打開」 */
export function createDisplaySender(getLatestView) {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (e) => {
    if (e.data?.type === 'hello') channel.postMessage({ type: 'view', view: getLatestView() });
  };
  return {
    send(view) {
      channel.postMessage({ type: 'view', view });
    },
  };
}

/** 投影幕視窗用：收到畫面資料就呼叫 onView */
export function createDisplayReceiver(onView) {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (e) => {
    if (e.data?.type === 'view' && e.data.view) onView(e.data.view);
  };
  channel.postMessage({ type: 'hello' });
}

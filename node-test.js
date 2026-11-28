/**
 * 在瀏覽器裡模擬 node:test 的 test()（只支援同步／async 的單一測試函式）。
 * 沒有安裝 Node 時，用 tests/run-in-browser.html 跑同一份測試。
 */
export const results = [];
const queue = [];

export function test(name, fn) {
  queue.push({ name, fn });
}

export async function runAll(fileLabel) {
  while (queue.length) {
    const { name, fn } = queue.shift();
    try {
      await fn();
      results.push({ file: fileLabel, name, ok: true });
    } catch (err) {
      results.push({ file: fileLabel, name, ok: false, error: String(err?.message ?? err) });
    }
  }
}

/**
 * 在瀏覽器裡模擬 node:assert/strict 常用的幾個函式。
 */
function fail(message, fallback) {
  throw new Error(message ?? fallback);
}

function deepEqualValue(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqualValue(a[k], b[k]));
}

const assert = {
  equal(actual, expected, message) {
    if (!Object.is(actual, expected)) fail(message, `預期 ${JSON.stringify(expected)}，實際 ${JSON.stringify(actual)}`);
  },
  notEqual(actual, expected, message) {
    if (Object.is(actual, expected)) fail(message, `不應該等於 ${JSON.stringify(expected)}`);
  },
  deepEqual(actual, expected, message) {
    if (!deepEqualValue(actual, expected)) {
      fail(message, `預期 ${JSON.stringify(expected)}，實際 ${JSON.stringify(actual)}`);
    }
  },
  ok(value, message) {
    if (!value) fail(message, `預期為真，實際 ${JSON.stringify(value)}`);
  },
  match(string, regexp, message) {
    if (!regexp.test(string)) fail(message, `「${string}」不符合 ${regexp}`);
  },
  throws(fn, message) {
    try {
      fn();
    } catch {
      return;
    }
    fail(message, '預期會丟出錯誤，但沒有');
  },
};

export default assert;

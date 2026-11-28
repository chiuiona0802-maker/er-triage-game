import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameClock } from '../js/core/clock.js';

/** 假的真實時間，可以手動往前推 */
function fakeNow(start = 1_000_000) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  now.set = (ms) => { t = ms; };
  return now;
}

test('還沒開始時經過時間是 0', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  now.advance(5000);
  assert.equal(clock.elapsedMs(), 0);
  assert.equal(clock.status, 'idle');
});

test('開始後以真實時間計算', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(90_000);
  assert.equal(clock.elapsedMs(), 90_000);
  assert.equal(clock.elapsedMinutes(), 1.5);
});

test('暫停期間時間不前進，繼續後接著算', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(10_000);
  clock.pause();
  now.advance(60_000);
  assert.equal(clock.elapsedMs(), 10_000);
  clock.resume();
  now.advance(5_000);
  assert.equal(clock.elapsedMs(), 15_000);
});

test('倍速只影響改倍速之後的時間', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(10_000); // 1 倍速 10 秒
  clock.setSpeed(10);
  now.advance(6_000); // 10 倍速 6 秒 = 60 秒
  assert.equal(clock.elapsedMs(), 70_000);
});

test('暫停中改倍速，繼續後套用新倍速', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(1_000);
  clock.pause();
  clock.setSpeed(5);
  now.advance(100_000);
  clock.resume();
  now.advance(2_000);
  assert.equal(clock.elapsedMs(), 1_000 + 10_000);
});

test('倍速必須大於 0', () => {
  const clock = new GameClock({ now: fakeNow() });
  assert.throws(() => clock.setSpeed(0));
  assert.throws(() => clock.setSpeed(-1));
  assert.throws(() => clock.setSpeed(NaN));
});

test('不能重複 start', () => {
  const clock = new GameClock({ now: fakeNow() });
  clock.start();
  assert.throws(() => clock.start());
});

test('電腦時間被往回調時，遊戲時間不倒退', () => {
  const now = fakeNow(1_000_000);
  const clock = new GameClock({ now });
  clock.start();
  now.set(500_000);
  assert.equal(clock.elapsedMs(), 0);
});

test('存檔還原後，以真實時間接續（當機的時間也算進去）', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  clock.setSpeed(2);
  now.advance(10_000);
  const saved = JSON.parse(JSON.stringify(clock));

  now.advance(30_000); // 當機 30 秒
  const restored = GameClock.fromJSON(saved, { now });
  assert.equal(restored.elapsedMs(), 2 * 40_000);
  assert.equal(restored.speed, 2);
});

test('暫停中的存檔還原後維持暫停', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(7_000);
  clock.pause();
  const restored = GameClock.fromJSON(clock.toJSON(), { now });
  now.advance(50_000);
  assert.equal(restored.elapsedMs(), 7_000);
  assert.equal(restored.status, 'paused');
});

test('reset 回到尚未開始', () => {
  const now = fakeNow();
  const clock = new GameClock({ now });
  clock.start();
  now.advance(5_000);
  clock.reset();
  assert.equal(clock.elapsedMs(), 0);
  assert.equal(clock.status, 'idle');
  clock.start();
});

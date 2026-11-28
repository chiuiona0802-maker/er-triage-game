/**
 * TTAS 五級檢傷的名稱與顏色（固定不變，所以不放在設定檔）
 */
export const LEVELS = Object.freeze([
  { level: 1, name: '復甦急救', colorName: '紅', hex: '#ff3b3b' },
  { level: 2, name: '危急', colorName: '橘', hex: '#ff8c1a' },
  { level: 3, name: '緊急', colorName: '黃', hex: '#ffd60a' },
  { level: 4, name: '次緊急', colorName: '綠', hex: '#2ee06b' },
  { level: 5, name: '非緊急', colorName: '藍', hex: '#3d9bff' },
]);

/** 依級數取得資訊；找不到回傳 null */
export function getLevel(level) {
  return LEVELS.find((l) => l.level === level) ?? null;
}

export function isValidLevel(level) {
  return Number.isInteger(level) && level >= 1 && level <= 5;
}

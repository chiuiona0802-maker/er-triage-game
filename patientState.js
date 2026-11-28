/**
 * 病人狀態的小工具（不依賴其他模組，避免互相引用）
 */

/** 病人還在急診裡（活著、而且還沒離院） */
export function inEd(patientState) {
  return patientState.alive && !patientState.left;
}

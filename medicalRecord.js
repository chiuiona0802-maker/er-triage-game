/**
 * 病歷畫面（病人頁與掛號櫃台共用）：可以上下捲動的病歷視窗。
 * items 是 medicalRecordItems() 的結果：[{ title, text }] 或 [{ title, list }]
 */
export function renderMedicalRecord(container, items) {
  container.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'record-scroll';
  for (const item of items) {
    const section = document.createElement('section');
    section.className = 'record-section';
    const h = document.createElement('h3');
    h.textContent = item.title;
    section.appendChild(h);
    if (item.list) {
      const ul = document.createElement('ul');
      for (const line of item.list) {
        const li = document.createElement('li');
        li.textContent = line;
        ul.appendChild(li);
      }
      section.appendChild(ul);
    } else {
      const p = document.createElement('p');
      p.textContent = item.text;
      section.appendChild(p);
    }
    box.appendChild(section);
  }
  container.appendChild(box);
}

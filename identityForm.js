/**
 * 「這位病人是誰？」作答區（病人頁、掛號櫃台的病歷下方共用）
 *
 * 只能送出一次：按第一次會請參賽者再按一次確認，避免手滑。
 * 送出後只顯示「已送出」，對錯等成績頁才公布。
 */

/**
 * @param {(input: string) => { ok: boolean, error?: string }} onSubmit
 */
export function createIdentityForm(onSubmit) {
  const box = document.createElement('div');
  box.className = 'identity-box';
  box.innerHTML = `
    <h3>這位病人是誰？</h3>
    <p class="identity-note">根據病歷裡的線索，輸入這位病人的真實身分。只能作答一次，答對加分，對錯在成績頁公布。</p>
    <form class="reg-row identity-form">
      <input class="reg-input identity-input" autocomplete="off" placeholder="輸入病患名稱" maxlength="40" />
      <button class="reg-btn identity-btn">送出</button>
    </form>
    <div class="pp-message identity-message"></div>
  `;
  const form = box.querySelector('form');
  const input = box.querySelector('input');
  const button = box.querySelector('button');
  const message = box.querySelector('.identity-message');
  let armed = false;
  let lastView = null;

  const disarm = () => {
    armed = false;
    button.textContent = '送出';
  };
  input.addEventListener('input', disarm);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!lastView?.canGuess) return;
    const text = input.value.trim();
    if (!text) {
      message.textContent = '請輸入病患名稱';
      message.className = 'pp-message identity-message error';
      return;
    }
    if (!armed) {
      armed = true;
      button.textContent = `確定送出「${text}」（不能修改）`;
      return;
    }
    disarm();
    const result = onSubmit(text);
    if (result.ok) {
      input.value = '';
      message.textContent = `已送出：${text}（已鎖定，對錯在成績頁公布）`;
      message.className = 'pp-message identity-message ok';
    } else {
      message.textContent = result.error;
      message.className = 'pp-message identity-message error';
    }
  });

  return {
    el: box,
    /** 換病人時清掉輸入與訊息 */
    reset() {
      input.value = '';
      message.textContent = '';
      disarm();
    },
    /** view：identityView() 的結果 */
    update(view) {
      lastView = view;
      const locked = !view.canGuess;
      input.disabled = locked;
      button.disabled = locked;
      if (view.submitted) {
        input.value = view.submitted;
        button.textContent = '已送出';
        if (!message.textContent) {
          message.textContent = `已送出：${view.submitted}（已鎖定，對錯在成績頁公布）`;
          message.className = 'pp-message identity-message ok';
        }
      } else if (locked) {
        button.textContent = view.reason ?? '不能作答';
      } else if (!armed) {
        button.textContent = '送出';
      }
    },
  };
}

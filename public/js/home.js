(function () {
  'use strict';
  const { identity } = window.SJ;
  const createBtn = document.getElementById('createBtn');
  const createError = document.getElementById('createError');
  const joinForm = document.getElementById('joinForm');
  const codeInput = document.getElementById('codeInput');
  const joinError = document.getElementById('joinError');

  createBtn.addEventListener('click', async () => {
    createBtn.disabled = true;
    createError.textContent = '';
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: identity.token }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'تعذّر إنشاء الغرفة');
      location.href = '/room/' + data.code;
    } catch (err) {
      createError.textContent = err.message || 'تعذّر الاتصال بالخادم';
      createBtn.disabled = false;
    }
  });

  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    joinError.textContent = '';
  });

  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = codeInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      joinError.textContent = 'رمز الغرفة يتكون من 4 أحرف';
      codeInput.focus();
      return;
    }
    try {
      const res = await fetch('/api/rooms/' + encodeURIComponent(code));
      const data = await res.json();
      if (!data.exists) {
        joinError.textContent = 'ما لقيناش هذه الغرفة. تأكد من الرمز.';
        return;
      }
      location.href = '/room/' + code;
    } catch (err) {
      joinError.textContent = 'تعذّر الاتصال بالخادم';
    }
  });
})();

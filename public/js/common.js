/* Shared helpers for the home and room pages. */
(function () {
  'use strict';

  function randomHex(bytes) {
    const a = new Uint8Array(bytes);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function safeGet(storage, key) {
    try { return storage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(storage, key, value) {
    try { storage.setItem(key, value); } catch (e) { /* private mode */ }
  }

  /**
   * Identity: a secret token kept in localStorage so a refresh or a dropped
   * connection brings the player back to the same seat. If two tabs of the same
   * browser are open in one room, the second tab gets its own token in
   * sessionStorage (which also survives a refresh of that tab).
   */
  const identity = {
    get token() {
      let t = safeGet(sessionStorage, 'sj_token') || safeGet(localStorage, 'sj_token');
      if (!t) {
        t = randomHex(16);
        safeSet(localStorage, 'sj_token', t);
      }
      return t;
    },
    newTabToken() {
      const t = randomHex(16);
      safeSet(sessionStorage, 'sj_token', t);
      return t;
    },
    get tabId() {
      let id = safeGet(sessionStorage, 'sj_tab');
      if (!id) {
        id = randomHex(8);
        safeSet(sessionStorage, 'sj_tab', id);
      }
      return id;
    },
    get name() { return safeGet(localStorage, 'sj_name') || ''; },
    set name(v) { safeSet(localStorage, 'sj_name', v); },
  };

  /** Tiny element builder: h('div', { class: 'x', onclick }, 'text', child). Text is always escaped. */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function toast(message, type) {
    let box = document.querySelector('.toasts');
    if (!box) {
      box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
      document.body.append(box);
    }
    const t = h('div', { class: 'toast ' + (type || '') }, message);
    box.append(t);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  window.SJ = { identity, h, toast, copyText, randomHex };
})();

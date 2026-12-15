/* Room page: lobby, game board, question screen and winner screen.
 * The server is the single source of truth: this file only renders the
 * `state` it receives and sends player intents back. */
(function () {
  'use strict';
  const { identity, h, toast, copyText } = window.SJ;

  const code = (location.pathname.split('/')[2] || '').toUpperCase();
  const app = document.getElementById('app');
  const overlay = document.getElementById('overlay');
  const connDot = document.getElementById('connDot');
  const leaveBtn = document.getElementById('leaveBtn');
  document.getElementById('roomCode').textContent = code;

  const LIFELINES = {
    call: { ico: '📞', name: 'اتصال بصديق', hint: '+30 ثانية' },
    swap: { ico: '🔄', name: 'تغيير السؤال', hint: 'سؤال آخر' },
    double: { ico: '⚡', name: 'نقاط مضاعفة', hint: '×2 إذا جاوبتو صح' },
  };

  let state = null;
  let clockOffset = 0;
  let joined = false;
  let lastEventId = null;
  let lastOverlayKey = null;
  let lastFocusedForm = null;
  let lastPhase = null;
  let lastTurnMine = false;

  const socket = io();

  // ---------- networking ----------

  function emit(event, data) {
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, data || {}, (err, res) => {
        if (err) resolve({ ok: false, error: 'انقطع الاتصال، حاول مرة أخرى' });
        else resolve(res || { ok: false });
      });
    });
  }

  async function act(event, data) {
    const res = await emit(event, data);
    if (!res.ok) toast(res.error || 'حدث خطأ', 'error');
    return res.ok;
  }

  socket.on('connect', () => {
    connDot.classList.remove('off');
    tryJoin();
  });
  socket.on('disconnect', () => {
    connDot.classList.add('off');
    if (joined) toast('انقطع الاتصال… نحاول نرجعو', 'error');
  });
  socket.on('state', (s) => {
    state = s;
    clockOffset = s.serverNow - Date.now();
    render();
  });
  socket.on('kicked', () => {
    joined = false;
    state = null;
    leaveBtn.classList.add('hidden');
    closeOverlay();
    showMessage('🚪', 'تم إخراجك من الغرفة', 'المضيف أخرجك من هذه الغرفة.');
  });

  async function tryJoin(name) {
    const res = await emit('join', { code, token: identity.token, tabId: identity.tabId, name });
    if (res.ok) {
      joined = true;
      leaveBtn.classList.remove('hidden');
      return;
    }
    switch (res.error) {
      case 'need_name': showNameForm(); break;
      case 'token_in_use': identity.newTabToken(); tryJoin(); break;
      case 'not_found': showMessage('🔍', 'الغرفة غير موجودة', 'ربما انتهت صلاحيتها أو الرمز خاطئ.'); break;
      case 'banned': showMessage('🚪', 'لا يمكنك الدخول', 'تم إخراجك من هذه الغرفة.'); break;
      case 'full': showMessage('😅', 'الغرفة ممتلئة', 'لا يوجد مكان لاعبين إضافيين.'); break;
      default: showMessage('⚠️', 'تعذّر الدخول', res.error || 'حاول مرة أخرى.');
    }
  }

  leaveBtn.addEventListener('click', async () => {
    if (!confirm('تحب تخرج من الغرفة؟')) return;
    await emit('leave');
    location.href = '/';
  });

  // ---------- simple screens ----------

  function showMessage(emoji, title, text) {
    closeOverlay();
    app.replaceChildren(
      h('div', { class: 'center-screen' },
        h('div', { class: 'big-emoji' }, emoji),
        h('h2', null, title),
        h('p', { class: 'muted' }, text),
        h('a', { class: 'btn btn-primary', href: '/' }, 'الصفحة الرئيسية'))
    );
  }

  function showNameForm() {
    const input = h('input', {
      class: 'input', id: 'nameInput', maxlength: '20', placeholder: 'مثلاً: أمين', autocomplete: 'nickname',
      'aria-label': 'الاسم المستعار',
    });
    input.value = identity.name;
    const btn = h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, 'دخول للغرفة');
    const err = h('p', { class: 'error', role: 'alert' });
    const form = h('form', {
      class: 'card',
      onsubmit: async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) { err.textContent = 'اكتب اسمك باش تدخل'; input.focus(); return; }
        btn.disabled = true;
        identity.name = name;
        await tryJoin(name);
        btn.disabled = false;
      },
    },
    h('h2', { class: 'card-title' }, 'واش سميتك؟'),
    input, h('div', { style: { height: '12px' } }), btn, err);

    app.replaceChildren(
      h('div', { class: 'center-screen' },
        h('div', { class: 'logo' }, h('span', { class: 'seen' }, 'سين'), h('span', { class: 'star' }, '★'), h('span', { class: 'jeem' }, 'جيم')),
        h('p', { class: 'muted' }, 'راك داخل للغرفة ', h('b', { class: 'ltr' }, code)),
        form)
    );
    input.focus();
  }

  // ---------- helpers ----------

  const me = () => state.you;
  const teamName = (i) => state.teams[i].name;
  const playersOf = (team) => state.players.filter((p) => p.team === team);
  const hostName = () => (state.players.find((p) => p.isHost) || {}).name || '';
  const shareUrl = () => location.origin + '/room/' + code;
  const initial = (name) => Array.from(name.trim())[0] || '?';

  /** Re-rendering replaces the DOM; keep focus and text in inputs the user is typing in. */
  function preserveFocus(fn) {
    const active = document.activeElement;
    const key = active && active.dataset && active.dataset.key;
    const value = key ? active.value : null;
    const sel = key ? [active.selectionStart, active.selectionEnd] : null;
    fn();
    if (key) {
      const el = document.querySelector(`[data-key="${key}"]`);
      if (el) {
        el.value = value;
        el.focus();
        try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignore */ }
      }
    }
  }

  function render() {
    if (!state) return;
    document.title = `غرفة ${code} — سين جيم`;
    handleEvent();
    if (state.phase !== 'over') window.Confetti.stop();

    if (state.phase === 'lobby') {
      closeOverlay();
      preserveFocus(renderLobby);
    } else if (state.phase === 'game') {
      preserveFocus(() => {
        renderGame();
        renderOverlay();
      });
    } else if (state.phase === 'over') {
      closeOverlay();
      renderOver();
      if (lastPhase !== 'over') window.Confetti.start(7000);
    }
    lastPhase = state.phase;
  }

  function handleEvent() {
    const ev = state.game && state.game.event;
    if (!ev) return;
    if (lastEventId === null || ev.id < lastEventId) { lastEventId = ev.id; return; } // first state after (re)join: no toast
    if (ev.id === lastEventId) return;
    lastEventId = ev.id;
    if (ev.type === 'start') toast(`🎲 القرعة: يبدأ ${teamName(ev.team)}`, 'success');
    if (ev.type === 'wrong') toast(`❌ «${ev.text}» غلط! الفرصة لـ ${teamName(ev.next)}`, 'error');
    if (ev.type === 'timeout') toast(`⏰ الوقت كمل! الفرصة لـ ${teamName(ev.next)}`, 'error');
    if (ev.type === 'lifeline') {
      const l = LIFELINES[ev.lifeline];
      toast(`${l.ico} ${teamName(ev.team)} استعمل «${l.name}»`, 'success');
    }
  }

  function playerRow(p, { kickable = true } = {}) {
    const isMe = p.id === me().id;
    return h('li', { class: 'player' + (p.connected ? '' : ' off') + (isMe ? ' me' : '') },
      h('span', { class: 'avatar' }, initial(p.name)),
      h('span', { class: 'pname' }, p.name),
      p.isHost && h('span', { class: 'badge' }, '👑 المضيف'),
      isMe && h('span', { class: 'badge me' }, 'أنت'),
      !p.connected && h('span', { class: 'badge off' }, 'غير متصل'),
      kickable && me().isHost && !isMe && h('button', {
        class: 'kick', type: 'button', title: 'طرد', 'aria-label': `طرد ${p.name}`,
        onclick: (e) => {
          e.stopPropagation();
          if (confirm(`تطرد ${p.name} من الغرفة؟`)) act('player:kick', { playerId: p.id });
        },
      }, '✕'));
  }

  // ---------- lobby ----------

  function renderLobby() {
    const you = me();
    const shareBtns = [
      h('button', {
        class: 'btn btn-primary', type: 'button',
        onclick: async () => toast((await copyText(shareUrl())) ? '✅ تم نسخ الرابط' : 'تعذّر النسخ', 'success'),
      }, '📋 نسخ الرابط'),
    ];
    if (navigator.share) {
      shareBtns.push(h('button', {
        class: 'btn btn-ghost', type: 'button',
        onclick: () => navigator.share({ title: 'سين جيم', text: `أدخل لغرفتي في سين جيم! الرمز: ${code}`, url: shareUrl() }).catch(() => {}),
      }, '📤 مشاركة'));
    }

    const share = h('section', { class: 'card share-card' },
      h('div', { class: 'share-code' },
        h('div', null, h('div', { class: 'label' }, 'رمز الغرفة'), h('div', { class: 'code' }, code)),
        h('div', { class: 'muted', style: { fontSize: '0.85rem', textAlign: 'start' } }, `${state.players.length} لاعب في الغرفة`)),
      h('div', { class: 'share-link' }, shareUrl()),
      h('div', { class: 'share-actions' }, shareBtns));

    const teams = h('section', { class: 'teams' }, [0, 1].map((i) => teamCard(i)));

    const unassigned = playersOf(null);
    const unassignedSection = h('section', null,
      h('h3', { class: 'section-title' }, '👀 بدون فريق ', h('span', { class: 'muted' }, `(${unassigned.length})`)),
      unassigned.length
        ? h('ul', { class: 'players unassigned' }, unassigned.map((p) => playerRow(p)))
        : h('p', { class: 'empty-note' }, 'الكل اختار فريقه 👌'),
      you.team !== null && h('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', style: { marginTop: '10px' },
        onclick: () => act('team:join', { team: null }),
      }, 'مغادرة الفريق'));

    const hostNote = you.isHost && h('p', { class: 'host-note' },
      h('b', null, '👑 أنت المضيف. '),
      'تقدر تلعب في فريق كيما الآخرين. أنت لي تبدا اللعبة، تبدّل أسماء الفرق (اضغط على الاسم) وتطرد لاعب إذا لزم. الأجوبة يصححها الموقع وحدو.');

    const bottom = h('div', { class: 'bottom-bar' }, h('div', { class: 'bottom-bar-inner' },
      you.isHost
        ? [
          h('button', {
            class: 'btn btn-primary btn-lg', type: 'button', disabled: !state.canStart,
            onclick: () => act('game:start'),
          }, '🚀 ابدأ اللعبة'),
          !state.canStart && h('div', { class: 'hint' }, 'يلزم لاعب واحد على الأقل في كل فريق'),
        ]
        : h('div', { class: 'hint' }, `⏳ في انتظار المضيف (${hostName()}) باش يبدا اللعبة`)));

    app.replaceChildren(share, teams, unassignedSection, hostNote || '', bottom);
  }

  function teamCard(i) {
    const you = me();
    const members = playersOf(i);
    const mine = you.team === i;
    const nameEl = you.isHost
      ? h('input', {
        class: 'team-name-input', maxlength: '24', 'aria-label': 'اسم الفريق', dataset: { key: 'team-name-' + i },
        value: teamName(i),
        onclick: (e) => e.stopPropagation(),
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => {
          const v = e.target.value.trim();
          if (v && v !== teamName(i)) act('team:rename', { team: i, name: v });
          else e.target.value = teamName(i);
        },
      })
      : h('h3', { class: 'team-name' }, teamName(i));

    return h('div', {
      class: `team t${i}` + (mine ? ' mine' : ''), role: 'button', tabindex: '0',
      'aria-label': `انضم إلى ${teamName(i)}`,
      onclick: () => { if (!mine) act('team:join', { team: i }); },
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && !mine) { e.preventDefault(); act('team:join', { team: i }); } },
    },
    h('div', { class: 'team-head' }, nameEl, h('span', { class: 'team-count' }, `${members.length} لاعب`)),
    members.length
      ? h('ul', { class: 'players' }, members.map((p) => playerRow(p)))
      : h('p', { class: 'empty-note' }, 'ما كان حتى واحد بعد…'),
    h('div', { class: 'team-cta' }, mine ? h('b', null, '✔ راك في هذا الفريق') : 'اضغط هنا باش تنضم'));
  }

  // ---------- game ----------

  function activeTeam() {
    const g = state.game;
    if (g.phase === 'question') return g.current.answering;
    if (g.phase === 'reveal') return null;
    return g.turn;
  }

  function scoreboard(compact) {
    const active = state.phase === 'game' ? activeTeam() : null;
    const g = state.game;
    return h('section', { class: 'scoreboard' + (compact ? ' compact' : '') }, [0, 1].map((i) => {
      const t = state.teams[i];
      const isActive = active === i;
      const tag = isActive ? (g && g.phase === 'question' ? 'يجاوب' : 'الدور') : null;
      return h('div', { class: `score t${i}` + (isActive ? ' turn' : '') },
        tag && h('span', { class: 'turn-tag' }, tag),
        h('div', { class: 'sname' }, t.name),
        h('div', { class: 'spts' }, t.score),
        h('div', { class: 'lifelines-mini', title: 'وسائل المساعدة' },
          Object.entries(LIFELINES).map(([k, l]) => h('span', { class: t.lifelines[k] ? '' : 'used', title: l.name }, l.ico))),
        me().team === i && h('div', { class: 'my-team-tag' }, 'فريقك'));
    }));
  }

  function renderGame() {
    const g = state.game;
    const you = me();
    const myTurn = g.phase === 'board' && you.team === g.turn;
    const turnTeamOnline = state.players.some((p) => p.team === g.turn && p.connected);
    const canPick = g.phase === 'board' && (myTurn || (you.isHost && !turnTeamOnline));

    if (myTurn && !lastTurnMine && navigator.vibrate) navigator.vibrate(80);
    lastTurnMine = myTurn;

    let bannerText;
    if (g.phase !== 'board') bannerText = '…';
    else if (myTurn) bannerText = '🔥 دوركم! اختاروا سؤال من اللوحة';
    else if (canPick) bannerText = `حتى واحد من ${teamName(g.turn)} ماراهوش متصل — اختار في بلاصتهم`;
    else bannerText = `⏳ دور ${teamName(g.turn)} باش يختار`;
    const banner = h('div', { class: `turn-banner t${g.turn}` + (myTurn ? ' mine' : '') }, bannerText);

    const board = h('section', { class: 'board' + (canPick ? '' : ' locked') },
      g.board.map((cat, ci) => h('div', { class: 'cat' },
        h('div', { class: 'cat-name' }, cat.name),
        cat.cells.map((cell, ri) => h('button', {
          class: 'cell' + (cell.used ? ' used' : '') + (cell.wonBy !== null ? ' won' + cell.wonBy : ''),
          type: 'button',
          disabled: cell.used || !canPick,
          'aria-label': `${cat.name} ${cell.points}`,
          onclick: () => act('game:pick', { cat: ci, row: ri }),
        }, cell.used ? (cell.wonBy !== null ? '✔' : '—') : cell.points)))));

    const spectator = you.team === null && !you.isHost && h('div', { class: 'card', style: { marginTop: '16px', textAlign: 'center' } },
      h('p', { style: { marginTop: 0 } }, '👀 راك تتفرج. تحب تنضم لفريق؟'),
      h('div', { class: 'share-actions' }, [0, 1].map((i) => h('button', {
        class: 'btn ' + (i === 0 ? 'btn-primary' : 'btn-danger'), type: 'button',
        onclick: () => act('team:join', { team: i }),
      }, teamName(i)))));

    app.replaceChildren(scoreboard(), banner, board, spectator || '');
  }

  function closeOverlay() {
    overlay.classList.add('hidden');
    overlay.replaceChildren();
    lastOverlayKey = null;
  }

  function renderOverlay() {
    const g = state.game;
    if (g.phase !== 'question' && g.phase !== 'reveal') { closeOverlay(); return; }
    const key = g.phase === 'question'
      ? `q-${g.current.cat}-${g.current.row}`
      : `r-${g.reveal.catName}-${g.reveal.cellPoints}`;
    const card = g.phase === 'question' ? questionCard(g.current) : revealCard(g.reveal);
    if (key === lastOverlayKey) card.style.animation = 'none';
    const wasHidden = overlay.classList.contains('hidden');
    overlay.replaceChildren(scoreboard(true), card);
    overlay.classList.remove('hidden');
    if (wasHidden) overlay.scrollTop = 0;
    lastOverlayKey = key;
    // Put the cursor in the answer box as soon as it's our team's turn to answer.
    const input = overlay.querySelector('.answer-input');
    if (input && input.dataset.key !== lastFocusedForm) {
      lastFocusedForm = input.dataset.key;
      setTimeout(() => input.focus(), 0);
    }
    updateTimer();
  }

  function guessLine(gs) {
    if (gs.verdict === 'timeout') return h('div', { class: `guess t${gs.team}` }, `⏰ ${teamName(gs.team)}: ما جاوبوش في الوقت`);
    const ok = gs.verdict !== 'wrong';
    return h('div', { class: `guess t${gs.team}` },
      ok ? '✅ ' : '❌ ', `${teamName(gs.team)}`, gs.by ? h('span', { class: 'muted' }, ` (${gs.by})`) : '', ': ',
      h('b', null, `«${gs.text}»`));
  }

  function answerForm(c) {
    const formKey = `answer-${c.cat}-${c.row}-${c.attempt}`;
    const input = h('input', {
      class: 'input answer-input', maxlength: '80', placeholder: 'اكتب الجواب هنا…', autocomplete: 'off',
      'aria-label': 'الجواب', dataset: { key: formKey }, enterkeyhint: 'send',
    });
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'أرسل ✓');
    return h('form', {
      class: 'answer-form',
      onsubmit: async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        btn.disabled = true;
        input.disabled = true;
        const ok = await act('game:answer', { text });
        if (!ok) { btn.disabled = false; input.disabled = false; input.focus(); }
      },
    }, input, btn);
  }

  function questionCard(c) {
    const you = me();
    const doubled = c.doubleBy !== null && c.doubleBy === c.answering;
    const myTeamAnswering = you.team === c.answering;
    const lifelines = state.teams[c.answering].lifelines;

    const answeringText = c.attempt === 1
      ? (myTeamAnswering ? '🎯 دوركم! تشاورو واكتبو الجواب' : `✍️ ${teamName(c.answering)} يكتبو الجواب…`)
      : (myTeamAnswering ? '⚡ الفريق الآخر غلط! الفرصة ليكم' : `⚡ فرصة لـ ${teamName(c.answering)}…`);

    const lifelineBtns = myTeamAnswering && h('div', null,
      h('div', { class: 'muted', style: { fontSize: '0.85rem', marginBottom: '6px', textAlign: 'center' } }, 'وسائل المساعدة (مرة وحدة في اللعبة)'),
      h('div', { class: 'lifelines' }, Object.entries(LIFELINES).map(([k, l]) => {
        const used = !lifelines[k];
        const blocked = (k === 'swap' && !c.canSwap) || (k === 'double' && c.doubleBy !== null);
        return h('button', {
          class: 'lifeline' + (used ? ' used' : ''), type: 'button', disabled: used || blocked,
          onclick: () => { if (confirm(`تستعملو «${l.name}»؟ (مرة وحدة برك)`)) act('game:lifeline', { type: k }); },
        }, h('span', { class: 'ico' }, l.ico), h('span', null, l.name), h('span', { class: 'muted', style: { fontSize: '0.72rem' } }, l.hint));
      })));

    return h('div', { class: 'qcard' },
      h('div', { class: 'qmeta' },
        h('span', { class: 'qcat' }, c.catName),
        h('span', { class: 'qpts' }, String(c.points), doubled && h('span', { class: 'x2' }, '×2'))),
      h('div', { class: `answering t${c.answering}` }, answeringText),
      h('div', { class: 'qtext' }, c.question),
      c.image && h('img', { class: 'qimg', src: c.image, alt: '' }),
      c.guesses.length > 0 && h('div', { class: 'guesses' }, c.guesses.map(guessLine)),
      h('div', null,
        h('div', { class: 'timer-num', id: 'timerNum' }, ''),
        h('div', { class: 'timer' }, h('div', { class: 'timer-fill', id: 'timerFill' }))),
      myTeamAnswering
        ? answerForm(c)
        : h('div', { class: 'wait-host' }, you.team === null ? '👀 راك تتفرج' : '⏳ استناو، إذا غلطو الفرصة تجيكم'),
      lifelineBtns);
  }

  function revealCard(r) {
    let result;
    if (r.result === 'correct') {
      result = h('div', { class: `result t${r.team}` },
        r.verdict === 'close' ? '✅ قريب بزاف، تتحسب صح! ' : '✅ صح! ',
        `${teamName(r.team)} +${r.points}`, r.doubled ? ' (مضاعفة ×2)' : '');
    } else {
      result = h('div', { class: 'result none' }, '😅 حتى واحد ما جاوب صح');
    }
    return h('div', { class: 'qcard' },
      h('div', { class: 'qmeta' }, h('span', { class: 'qcat' }, r.catName), h('span', { class: 'qpts' }, String(r.cellPoints))),
      h('div', { class: 'qtext', style: { fontSize: '1.15rem' } }, r.question),
      r.image && h('img', { class: 'qimg', src: r.image, alt: '' }),
      h('div', { class: 'muted', style: { textAlign: 'center' } }, 'الجواب الصحيح'),
      h('div', { class: 'reveal-answer' }, r.answer),
      result,
      r.guesses && r.guesses.length > 0 && h('div', { class: 'guesses' }, r.guesses.map(guessLine)),
      h('button', { class: 'btn btn-gold btn-lg', type: 'button', onclick: () => act('game:next') },
        'متابعة ← ', h('span', { id: 'autoNext', class: 'auto-next' }, '')));
  }

  function updateTimer() {
    const r = state && state.phase === 'game' && state.game && state.game.phase === 'reveal' && state.game.reveal;
    const auto = r && document.getElementById('autoNext');
    if (auto) auto.textContent = `(${Math.max(0, Math.ceil((r.autoNextAt - (Date.now() + clockOffset)) / 1000))})`;
    const c = state && state.phase === 'game' && state.game && state.game.phase === 'question' && state.game.current;
    if (!c) return;
    const num = document.getElementById('timerNum');
    const fill = document.getElementById('timerFill');
    if (!num || !fill) return;
    const remaining = Math.max(0, c.endsAt - (Date.now() + clockOffset));
    const secs = Math.ceil(remaining / 1000);
    num.textContent = secs;
    const pct = c.durationMs ? Math.min(100, (remaining / c.durationMs) * 100) : 0;
    fill.style.width = pct + '%';
    fill.classList.toggle('warn', secs <= 10 && secs > 5);
    fill.classList.toggle('danger', secs <= 5);
    num.classList.toggle('danger', secs <= 5);
  }
  setInterval(updateTimer, 200);

  // ---------- winner ----------

  function renderOver() {
    const g = state.game;
    const you = me();
    const tie = g.winner === -1;
    app.replaceChildren(
      h('section', { class: 'winner' },
        h('div', { class: 'trophy' }, tie ? '🤝' : '🏆'),
        h('h1', { class: tie ? '' : `t${g.winner}` }, tie ? 'تعادل!' : `مبروك ${teamName(g.winner)}!`),
        h('p', { class: 'muted', style: { margin: 0 } }, tie ? 'نفس النقاط، لعبة قوية من الجهتين 👏' : (you.team === g.winner ? 'ربحتو! 🎉' : 'لعبة جميلة، المرة الجاية تربحو 💪')),
        h('div', { class: 'final-scores' }, scoreboard()),
        you.isHost
          ? h('button', { class: 'btn btn-primary btn-lg', type: 'button', style: { maxWidth: '420px' }, onclick: () => act('game:lobby') }, '🔁 العب مرة أخرى')
          : h('p', { class: 'wait-host' }, `⏳ في انتظار المضيف (${hostName()}) باش يرجعنا للغرفة`)));
  }
})();

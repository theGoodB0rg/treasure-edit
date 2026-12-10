'use strict';
// The overlay: a floating button, the panel with its tabs, the autopilot status
// pill, result cards and toasts.
const { h, replace, isolate, icon } = require('./dom');
const tabs = require('./tabs');
const settings = require('./settings');
const css = require('./styles.css');
const { hintView } = require('./hint-view');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TABS = [['quest', 'Quest', 'quest'], ['items', 'Items', 'bag'], ['saves', 'Saves', 'save'], ['tools', 'Tools', 'tools']];

function createApp(services, control) {
  const root = h('div', { id: 'np' });
  isolate(root);
  document.head.appendChild(h('style', {}, css));

  // ---------------------------------------------------------------- panel
  let current = 'quest', isOpen = false;
  const body = h('div', { class: 'body' });
  const tabButtons = TABS.map(([id, label, ic]) => h('button', { class: 'tab', 'data-tab': id, onclick: () => show(id) }, icon(ic), label));
  const panel = h('div', { class: 'panel glass', role: 'dialog', 'aria-label': 'Nadia+' },
    h('div', { class: 'head' }, h('div', { class: 'tabs' }, tabButtons),
      h('button', { class: 'icon-btn', onclick: () => close(), 'aria-label': 'Close' }, icon('close'))),
    body);
  let openedAt = 0;
  const scrim = h('div', { class: 'scrim', onclick: () => { if (performance.now() - openedAt > 400) close(); } });

  function render() {
    tabButtons.forEach((b) => b.classList.toggle('on', b.dataset.tab === current));
    let view;
    try { view = tabs[current](api); } catch (e) { view = h('div', { class: 'empty' }, 'Something went wrong: ' + e.message); services.log.scope('ui').error(`${current} tab failed to render`, e); }
    replace(body, view);
    body.scrollTop = 0;
  }
  function show(id) { current = id; render(); }
  function open(id) {
    if (id) current = id;
    render();
    isOpen = true;
    openedAt = performance.now();
    control.paused = true;
    pill.classList.remove('show');
    root.append(scrim, panel);
    requestAnimationFrame(() => { scrim.classList.add('open'); panel.classList.add('open'); });
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    control.paused = false;
    scrim.classList.remove('open');
    panel.classList.remove('open');
    if (services.autopilot.isActive()) showStatus(services.autopilot.state());
    setTimeout(() => { if (!isOpen) { scrim.remove(); panel.remove(); } }, 320);
  }
  // The shell turns the Back button into Escape; while open, it closes the panel.
  window.addEventListener('keydown', (e) => {
    if (isOpen && (e.keyCode === 27 || e.key === 'Escape')) { e.stopImmediatePropagation(); e.preventDefault(); close(); }
  }, true);

  // ---------------------------------------------------------------- floating button
  const fab = h('button', { class: 'fab glass', 'aria-label': 'Open Nadia+' }, icon('compass'));
  placeFab(settings.get('fab') || { x: 12, y: 0.5 });
  let drag = null, dragEndedAt = 0;
  fab.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: false }; fab.setPointerCapture(e.pointerId); });
  fab.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    drag.moved = true;
    fab.style.left = clamp(e.clientX - 20, 4, innerWidth - 44) + 'px';
    fab.style.top = clamp(e.clientY - 20, 4, innerHeight - 44) + 'px';
  });
  fab.addEventListener('pointerup', () => {
    if (drag && drag.moved) { settings.set('fab', { x: fab.offsetLeft, y: fab.offsetTop / innerHeight }); dragEndedAt = performance.now(); }
    drag = null;
  });
  // Open on click, not pointerup: the click that follows a tap would otherwise land
  // on the backdrop that just appeared and close the panel again.
  fab.addEventListener('click', () => {
    if (performance.now() - dragEndedAt < 300) return;   // end of a drag, not a tap
    if (isOpen) close(); else open();
  });
  function placeFab(p) {
    fab.style.left = clamp(p.x, 4, innerWidth - 44) + 'px';
    fab.style.top = clamp(p.y * innerHeight, 4, innerHeight - 44) + 'px';
  }
  window.addEventListener('resize', () => placeFab(settings.get('fab') || { x: 12, y: 0.5 }));

  // ---------------------------------------------------------------- autopilot pill
  const pillLabel = h('span', { class: 'label' });
  const pillSpin = h('i', { class: 'spin' });
  const pauseBtn = h('button', { class: 'icon-btn', 'aria-label': 'Pause', onclick: () => {
    control.paused = !control.paused;
    replace(pauseBtn, icon(control.paused ? 'play' : 'pause'));
    pillSpin.classList.toggle('still', control.paused);
  } }, icon('pause'));
  const pill = h('div', { class: 'pill glass', role: 'status' }, pillSpin, pillLabel, pauseBtn,
    h('button', { class: 'icon-btn', 'aria-label': 'Stop', onclick: () => services.autopilot.stop('stopped') }, icon('close')));

  function showStatus(state) {
    if (!state) { pill.classList.remove('show'); fab.classList.remove('live'); return; }
    if (!pill.isConnected) root.append(pill);
    pillLabel.textContent = state.status || 'Working…';
    replace(pauseBtn, icon(control.paused ? 'play' : 'pause'));
    requestAnimationFrame(() => pill.classList.add('show'));
    fab.classList.add('live');
  }

  // ---------------------------------------------------------------- result card
  const note = h('div', { class: 'note glass', role: 'alert' });
  let noteTimer = null;
  const TONE_ICONS = { ok: 'check', warn: 'alert', hint: 'bulb' };
  function card({ tone, title, text, body, actions }) {
    clearTimeout(noteTimer);
    replace(note,
      h('div', { class: 'head-line' }, h('span', { class: 'badge ' + tone }, icon(TONE_ICONS[tone] || 'alert')), title),
      text && h('p', {}, text),
      body,
      h('div', { class: 'row' }, actions.map(([label, cls, fn]) => h('button', { class: `btn ${cls}`, onclick: () => { hideCard(); if (fn) fn(); } }, label))));
    if (!note.isConnected) root.append(note);
    requestAnimationFrame(() => note.classList.add('show'));
    if (tone === 'ok') noteTimer = setTimeout(hideCard, 9000);
  }
  function hideCard() { note.classList.remove('show'); }

  function finished(r) {
    showStatus(null);
    control.paused = false;
    const again = (mode) => () => services.autopilot.start(mode, { allowShortcuts: settings.get('allowShortcuts'), travel: mode === 'play' ? settings.get('travel') : undefined });
    switch (r.reason) {
      case 'done': {
        const next = r.next && !r.next.done ? r.next.text : 'That was the last objective in this version.';
        services.host.vibrate(30);
        return card({ tone: 'ok', title: 'Objective complete', text: next,
          actions: r.next && !r.next.done ? [['Next one', 'primary', again(r.mode)], ['Done', 'secondary']] : [['Done', 'primary']] });
      }
      case 'arrived':
        return card({ tone: 'ok', title: 'You’re there', text: r.why, actions: [['Got it', 'primary'], ['Do it for me', 'secondary', again('play')]] });
      case 'stopped': case 'restart':
        return null;
      default:
        return card({ tone: 'warn', title: 'Couldn’t finish this one', text: r.why,
          actions: [['Skip it', 'primary', again('instant')], ['Undo', 'secondary', () => services.snapshots.restore(0)], ['Close', 'ghost']] });
    }
  }

  // ---------------------------------------------------------------- hints
  // A hint card, and the marker on the map that stays after the card is closed.
  function showHint(hint) {
    const { hints, log } = services;
    hints.show(hint);
    fab.classList.toggle('hinting', hints.isShown() && !!hint.target);
    const view = hintView(hint);
    log.scope('ui').info('hint card', { kind: hint.kind, title: view.title });
    const actions = [['Got it', 'primary']];
    if (hint.kind === 'objective' && hint.now) actions.push(['Show the way', 'secondary', () => services.autopilot.start('guide')]);
    if (hint.kind === 'event') actions.push(['What’s my next step?', 'secondary', () => showHint(hints.forObjective())]);
    if (hint.target) actions.push(['Hide arrow', 'ghost', hideHint]);
    card({ tone: 'hint', title: view.title, body: view.body, actions });
  }
  function hideHint() {
    services.hints.hide();
    fab.classList.remove('hinting');
  }

  // ---------------------------------------------------------------- toast
  // A short message; with an action it is a button for a little longer.
  const toastEl = h('div', { class: 'toast glass', role: 'status' });
  let toastTimer = null, toastAction = null;
  toastEl.addEventListener('click', () => {
    if (!toastAction) return;
    const fn = toastAction;
    toastAction = null;
    toastEl.classList.remove('show', 'action');
    fn();
  });
  function toast(text, action) {
    toastEl.textContent = text;
    toastAction = action || null;
    toastEl.classList.toggle('action', !!action);
    if (!toastEl.isConnected) root.append(toastEl);
    requestAnimationFrame(() => toastEl.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.classList.remove('show'); toastAction = null; }, action ? 7000 : 2600);
  }

  root.append(fab);
  document.body.appendChild(root);

  const api = { services, show, open, close, refresh: render, toast, showStatus, finished, showHint, hideHint };
  return api;
}

module.exports = { createApp };

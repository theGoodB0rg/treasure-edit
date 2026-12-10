'use strict';
// Panel tabs. Each renders from live game state every time the panel shows it.
const { h, replace, icon } = require('./dom');
const settings = require('./settings');
const { inGame, canLoad } = require('../runtime/scene');
const fmtMoney = (n) => '$' + Number(n).toLocaleString('en-US');
const fmtTime = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// A button that asks for a second tap before doing something hard to undo.
function confirmButton(cls, label, confirmLabel, action) {
  let armed = null;
  const btn = h('button', { class: cls, onclick: () => {
    if (armed) { clearTimeout(armed); armed = null; btn.lastChild.textContent = label; return action(); }
    btn.lastChild.textContent = confirmLabel;
    armed = setTimeout(() => { armed = null; btn.lastChild.textContent = label; }, 2500);
  } }, h('span', {}, label));
  return btn;
}

const iconTile = (index) => h('div', { class: 'ico', style: index > 0 ? {
  backgroundImage: 'url(img/system/IconSet.png)',
  backgroundPosition: `-${(index % 16) * 32}px -${Math.floor(index / 16) * 32}px`,
} : {} });

// ------------------------------------------------------------------ Quest
function quest(app) {
  const { quest: q, snapshots } = app.services;
  if (!inGame()) {
    return h('div', { class: 'empty' }, 'Load a save to see your objective.',
      h('div', { class: 'section' }, h('button', { class: 'btn secondary', onclick: () => app.show('saves') }, icon('save'), 'Go to saves')));
  }
  const obj = q.current();
  if (!obj || obj.done) {
    return h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'All done'),
      h('div', { class: 'title' }, obj && obj.text ? obj.text : 'You have finished everything in this version of the game.'));
  }
  const p = q.preview(obj);
  const pct = Math.round(((obj.step) / obj.steps) * 100);
  const start = (mode) => { app.close(); app.services.autopilot.start(mode, { allowShortcuts: settings.get('allowShortcuts'), travel: mode === 'play' ? settings.get('travel') : undefined }); };
  const last = snapshots.all()[0];
  return h('div', {},
    h('div', { class: 'eyebrow' }, `Objective ${obj.step + 1} of ${obj.steps}`),
    h('div', { class: 'progress' }, h('i', { style: { width: pct + '%' } })),
    h('div', { class: 'title' }, obj.text || 'Keep exploring.'),
    p && h('div', { class: 'meta' },
      p.place && [icon('pin'), h('span', {}, p.place)],
      p.steps > 1 && h('span', { class: 'chip' }, `${p.steps} steps`),
      p.skips > 0 && h('span', { class: 'chip warn' }, p.skips === 1 ? 'includes a skip' : `${p.skips} skips`)),
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary', onclick: () => start('play'), disabled: p && !p.possible }, icon('play'), 'Do it for me'),
      h('div', { class: 'row' },
        h('button', { class: 'btn secondary', onclick: () => start('guide') }, icon('route'), 'Show the way'),
        h('button', { class: 'btn secondary', onclick: () => start('instant') }, icon('bolt'), 'Skip it')),
      h('div', { class: 'row' },
        h('button', { class: 'btn secondary', onclick: () => { app.close(); app.showHint(app.services.hints.forObjective()); } }, icon('bulb'), 'Give me a hint'),
        app.services.hints.isShown() && h('button', { class: 'btn ghost', onclick: () => { app.hideHint(); app.refresh(); } }, icon('close'), 'Hide arrow'))),
    h('div', { class: 'hint' }, 'A hint tells you what to do and marks the spot. The autopilot buttons stop by themselves once the objective is done.'),
    last && h('div', { class: 'section' },
      h('button', { class: 'btn ghost', onclick: () => { snapshots.restore(0); app.close(); app.toast('Back to before the last autopilot run.'); } },
        icon('undo'), `Undo to ${last.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)));
}

// ------------------------------------------------------------------ Items
function items(app) {
  const { editor, presets, snapshots } = app.services;
  if (!inGame()) return h('div', { class: 'empty' }, 'Load a save to change items and money.');
  let query = '';
  const list = h('div', { class: 'list' });
  const render = () => {
    const rows = editor.items(query).slice(0, 80);
    replace(list, rows.length ? rows.map(row) : h('div', { class: 'empty' }, 'No items match.'));
  };
  const row = (it) => {
    const count = h('span', {}, it.count);
    const step = (d) => () => { editor.setItemCount(it.id, it.count + d); it.count = Math.max(0, Math.min(99, it.count + d)); count.textContent = it.count; el.classList.toggle('off', it.count === 0); };
    const el = h('div', { class: 'item' + (it.count ? '' : ' off') }, iconTile(it.icon),
      h('div', { class: 'grow' }, h('div', { class: 'name' }, it.name), it.description && h('div', { class: 'sub' }, it.description.replace(/\\[a-zA-Z]+\[\d+\]/g, ''))),
      h('div', { class: 'stepper' }, h('button', { onclick: step(-1), 'aria-label': 'Less' }, '−'), count, h('button', { onclick: step(1), 'aria-label': 'More' }, '+')));
    return el;
  };
  render();

  const amount = h('div', { class: 'amount' }, fmtMoney(editor.money()));
  const moneyInput = h('input', { class: 'num', type: 'number', inputmode: 'numeric', value: editor.money(), 'aria-label': 'Money' });
  const setMoney = () => { editor.setMoney(Number(moneyInput.value) || 0); amount.textContent = fmtMoney(editor.money()); app.toast('Money updated.'); };

  return h('div', {},
    h('div', { class: 'card money' }, amount, moneyInput, h('button', { class: 'btn primary small', onclick: setMoney }, 'Set')),
    h('div', { class: 'section' },
      h('div', { class: 'search-wrap' }, icon('search'),
        h('input', { class: 'search', placeholder: 'Find an item', oninput: (e) => { query = e.target.value; render(); } })),
      list),
    presets.length > 0 && h('div', { class: 'section' }, h('span', { class: 'eyebrow' }, 'Presets'),
      h('div', { class: 'stack' }, presets.map((p) => confirmButton('btn secondary', p.name, `Apply “${p.name}”?`, () => {
        snapshots.take(`Before preset “${p.name}”`);
        editor.applyPatch(p.patch);
        app.toast(`Applied “${p.name}”. Undo is in Saves.`);
        app.refresh();
      })))));
}

// ------------------------------------------------------------------ Saves
function saves(app) {
  const { saves: sv, snapshots, host } = app.services;
  const playing = inGame();

  const doExport = async () => {
    const name = `nadia-saves-${new Date().toISOString().slice(0, 10)}.json`;
    if (await host.saveFile(name, sv.exportText())) app.toast('Saves backed up.');
  };
  const doImport = async () => {
    const file = await host.openFile();
    if (!file) return;
    try {
      const files = sv.parseImport(file.content, 1);
      const ids = sv.importFiles(files);
      app.toast(ids.length ? `Restored slot${ids.length > 1 ? 's' : ''} ${ids.join(', ')}.` : 'Restored.');
      app.refresh();
    } catch (e) {
      app.toast(e.message);
    }
  };

  const slots = sv.slots();
  return h('div', {},
    h('div', { class: 'stack' },
      h('button', { class: 'btn primary', onclick: doExport }, icon('download'), 'Back up all saves'),
      confirmButton('btn secondary', 'Restore from a file', 'Replaces matching slots. Tap again', doImport)),
    h('div', { class: 'hint' }, 'One file holds every slot. The PC tool can make one from the original app.'),
    sv.hasBackup() && h('button', { class: 'btn ghost', onclick: () => { sv.revertImport(); app.toast('Previous saves are back.'); app.refresh(); } }, icon('undo'), 'Undo the last restore'),

    h('div', { class: 'section' }, h('span', { class: 'eyebrow' }, 'Slots'),
      slots.length ? h('div', { class: 'card', style: { padding: '4px 10px' } }, slots.map((s) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, `Slot ${s.id}`),
          h('div', { class: 'sub' }, [s.playtime && `Played ${s.playtime}`, s.timestamp && fmtTime(s.timestamp)].filter(Boolean).join(' · '))),
        confirmButton('btn secondary small', 'Load', 'Sure?', () => {
          if (!canLoad()) return app.toast('Wait for the title screen, then load.');
          if (sv.loadFrom(s.id)) app.close(); else app.toast('That save could not be loaded.');
        }),
        playing && confirmButton('btn secondary small', 'Save', 'Overwrite?', () => { app.toast(sv.saveTo(s.id) ? `Saved to slot ${s.id}.` : 'Could not save.'); app.refresh(); }))))
        : h('div', { class: 'empty' }, 'No saves yet.'),
      playing && h('button', { class: 'btn ghost', onclick: () => { const id = (slots.reduce((m, s) => Math.max(m, s.id), 0) || 0) + 1; app.toast(sv.saveTo(id) ? `Saved to new slot ${id}.` : 'Could not save.'); app.refresh(); } }, 'Save to a new slot')),

    playing && snapshots.all().length > 0 && h('div', { class: 'section' }, h('span', { class: 'eyebrow' }, 'Undo points'),
      h('div', { class: 'card', style: { padding: '4px 10px' } }, snapshots.all().map((s) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, s.label), h('div', { class: 'sub' }, s.at.toLocaleTimeString())),
        confirmButton('btn secondary small', 'Restore', 'Sure?', () => { snapshots.restore(s.index); app.close(); app.toast('Restored.'); }))))));
}

// ------------------------------------------------------------------ Tools
function tools(app) {
  const { editor, about, log, solid, host } = app.services;
  const toggle = (key, onChange) => {
    const el = h('button', { class: 'toggle' + (settings.get(key) ? ' on' : ''), role: 'switch', 'aria-checked': String(!!settings.get(key)),
      onclick: () => {
        settings.set(key, !settings.get(key));
        el.classList.toggle('on');
        el.setAttribute('aria-checked', String(settings.get(key)));
        if (onChange) onChange(settings.get(key));
      } });
    return el;
  };
  const setting = (title, sub, control) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 'name' }, title), h('div', { class: 'sub' }, sub)), control);
  const seg = (key, options) => {
    const wrap = h('div', { class: 'seg' });
    const render = () => replace(wrap, options.map(([v, label]) => h('button', { class: settings.get(key) === v ? 'on' : '', onclick: () => { settings.set(key, v); render(); } }, label)));
    render();
    return wrap;
  };

  const results = h('div', { class: 'list' });
  const search = (q) => {
    if (!inGame()) return replace(results, h('div', { class: 'empty' }, 'Load a save first.'));
    replace(results, editor.flags(q).map((f) => {
      let control;
      if (f.kind === 'switch') {
        control = h('button', { class: 'toggle' + (f.value ? ' on' : ''), onclick: () => { f.value = !f.value; editor.setFlag('switch', f.id, f.value); control.classList.toggle('on', f.value); } });
      } else {
        control = h('input', { class: 'num', value: f.value, onchange: (e) => {
          const v = e.target.value.trim();
          editor.setFlag('variable', f.id, /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
        } });
      }
      return h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', { class: 'name' }, f.name), h('div', { class: 'sub' }, `${f.kind} ${f.id}`)), control);
    }));
  };

  return h('div', {},
    h('span', { class: 'eyebrow' }, 'Autopilot'),
    h('div', { class: 'card stack' },
      setting('Skip puzzles and mini-games', 'Only when there is no other way through', toggle('allowShortcuts')),
      setting('Getting there', 'For “Do it for me”', seg('travel', [['warp', 'Teleport'], ['walk', 'Walk']])),
      setting('Offer hints when stuck', 'After you keep trying something that still needs something', toggle('hintNudges')),
      setting('Keep the hero solid', 'Stops walking through walls after a cut-short scene', toggle('keepSolid', (on) => { solid.state.enabled = on; }))),
    debugLog(app, log, host, toggle, setting),
    h('div', { class: 'section' }, h('span', { class: 'eyebrow' }, 'Switches & variables'),
      h('div', { class: 'search-wrap' }, icon('search'), h('input', { class: 'search', placeholder: 'Search by name or number', oninput: (e) => search(e.target.value) })),
      results),
    h('div', { class: 'section hint' }, about()));
}

// Debug log: what went wrong lately, and the whole log as a file to send for debugging.
function debugLog(app, log, host, toggle, setting) {
  const c = log.counts();
  const recent = log.recent('warn', 8).reverse();
  const save = async () => {
    const name = `nadia-plus-log-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`;
    if (await host.saveFile(name, log.exportText(app.services.about()), 'text/plain')) app.toast('Debug log saved.');
  };
  return h('div', { class: 'section' }, h('span', { class: 'eyebrow' }, 'Debug log'),
    h('div', { class: 'card stack' },
      h('div', { class: 'sub' }, `${c.error} errors · ${c.warn} warnings · ${c.info + c.debug} other entries this session`),
      recent.length ? h('div', { class: 'list' }, recent.map((e) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, `${e.level === 'error' ? '⛔' : '⚠'} ${e.cat}: ${e.msg}`),
          h('div', { class: 'sub' }, new Date(e.at).toLocaleTimeString()))))) : h('div', { class: 'sub' }, 'No problems logged.'),
      setting('Verbose', 'Also copy step-by-step detail to logcat', toggle('verboseLog', (on) => log.setMirror(on ? 'debug' : 'info'))),
      h('div', { class: 'row' },
        h('button', { class: 'btn secondary', onclick: save }, icon('download'), 'Save log'),
        confirmButton('btn ghost', 'Clear', 'Clear the log?', () => { log.clear(); app.refresh(); }))));
}

module.exports = { quest, items, saves, tools };

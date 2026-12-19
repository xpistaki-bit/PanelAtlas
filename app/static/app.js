'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TE = 17.5;
let LANG = localStorage.getItem('vs_lang') || ((navigator.language || 'de').startsWith('de') ? 'de' : 'en');
/* t('Deutscher Text {n}', {n: 3}) – Deutsch ist der Schlüssel, Englisch steht in i18n.js */
function t(s, v) {
  let o = LANG === 'en' ? (window.I18N_EN[s] ?? s) : s;
  if (v) for (const k in v) o = o.replaceAll('{' + k + '}', v[k]);
  return o;
}
const CAT_KEYS = { ls: 'LS-Schalter', rcd: 'FI-Schalter', rcbo: 'FI/LS', afdd: 'Brandschutzschalter', spd: 'Überspannungsschutz', switch: 'Schalter', meter: 'Zähler', hlak: 'Hauptleitungsabzweigklemmen', terminal: 'Reihenklemmen', relay: 'Schaltgeräte', blank: 'Leerplätze', other: 'Sonstiges', busbar: 'Phasenschienen', accessory: 'Zubehör' };
// nicht auf der Hutschiene platzierbar (nur im Katalog / später in der Verbindungsansicht)
const NOT_PLACEABLE = ['accessory'];
const TERM_COLS = [['', 'grau'], ['blue', 'blau (N)'], ['pe', 'grün-gelb (PE)'], ['brown', 'braun'], ['black', 'schwarz'], ['red', 'rot'], ['yellow', 'gelb'], ['green', 'grün'], ['white', 'weiß'], ['violet', 'violett'], ['pink', 'altrosa'], ['orange', 'orange']];
const MOUNT = { AP: 'Aufputz', UP: 'Unterputz', HW: 'Hohlwand' };
const catName = k => t(CAT_KEYS[k] || k);
const loc = () => (LANG === 'en' ? 'en' : 'de');
const num = n => Number(n).toLocaleString(loc());
const q = url => url + (url.includes('?') ? '&' : '?') + 'lang=' + LANG;
const app = $('#app');
let catalogCache = null;

function toast(msg, err, undo) {
  const el = $('#toast'); el.textContent = msg; el.className = 'on' + (err ? ' err' : '') + (undo ? ' act' : '');
  if (undo) { const b = document.createElement('button'); b.textContent = t('Rückgängig'); b.onclick = () => { el.className = ''; undo(); }; el.append(' ', b); }
  clearTimeout(toast.t); toast.t = setTimeout(() => el.className = '', err ? 5000 : undo ? 8000 : 2200);
}
async function api(method, url, body, raw) {
  const opt = { method, headers: { 'X-Lang': LANG } };
  if (raw) opt.body = body; else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(url, opt);
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (!r.ok) { const e = new Error(data?.error || data?.detail || (t('Fehler') + ' ' + r.status)); e.status = r.status; throw e; }
  return data;
}
async function catalog(force) {
  if (!catalogCache || force) catalogCache = await api('GET', '/api/catalog');
  return catalogCache;
}
function dialog(title, html, { ok = t('Speichern'), onOk, onOpen, wide } = {}) {
  return new Promise(res => {
    const d = $('#dlg'), f = $('#dlgform');
    d.classList.toggle('wide', !!wide);
    f.innerHTML = `<h3>${h(title)}</h3><div class="c">${html}</div><div class="f"><button type="button" data-x>${ok ? t('Abbrechen') : t('Schließen')}</button>${ok ? `<button class="pri" type="submit">${h(ok)}</button>` : ''}</div>`;
    const close = v => { d.close(); f.onsubmit = null; res(v); };
    $('[data-x]', f).onclick = () => close(null);
    d.oncancel = () => res(null);
    f.onsubmit = async ev => {
      ev.preventDefault();
      try { const v = onOk ? await onOk(f) : true; if (v !== false) close(v ?? true); } catch (e) { toast(e.message, true); }
    };
    d.showModal();
    onOpen && onOpen(f, close);
    const first = $('input,select,textarea', f); first && first.focus();
  });
}
const fd = f => Object.fromEntries(new FormData(f).entries());
/* Profilbild oder Initialen auf farbigem Kreis */
function avatar(p, size = '') {
  if (p.avatar) return `<img class="avatar ${size}" src="/media/${h(p.avatar)}" alt="">`;
  const ini = String(p.name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
  let n = 0; for (const ch of String(p.name || '')) n = (n * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="avatar ${size}" style="background:hsl(${n} 45% 42%)" aria-hidden="true">${h(ini)}</span>`;
}
function crumbs(parts) { $('#crumbs').innerHTML = parts.map(([txt, href]) => href ? `<a href="${href}">${h(txt)}</a>` : h(txt)).join(' › '); }
function teStr(mm) { const n = mm / TE; return Math.abs(n * 2 - Math.round(n * 2)) < 0.02 ? num(Math.round(n * 2) / 2) + ' ' + t('TE') : num(mm) + ' mm'; }
let META = { version: '', repo: 'https://github.com/xpistaki-bit/PanelAtlas' };
fetch('/api/state').then(r => r.json()).then(j => { META = { ...META, ...j }; drawHeader(); if (location.hash.replace(/^#\/?/, '') === '') route(); }).catch(() => { });
fetch('/api/update').then(r => r.json()).then(j => { META.update = j; drawHeader(); }).catch(() => { });
const ghIcon = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="currentColor"><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0z"/></svg>';
function drawHeader() {
  document.documentElement.lang = LANG;
  const up = META.update?.available ? `<a class="upd" href="#/einstellungen" title="${t('Neue Version verfügbar')}">⬆ ${t('Update auf {v}', { v: h(META.update.latest) })}</a>` : '';
  $('#nav').innerHTML = `${up}<a class="gh" href="${h(META.repo)}" target="_blank" rel="noopener" title="${t('Projekt auf GitHub')}">${ghIcon}${META.version ? 'v' + h(META.version) : 'GitHub'}</a><a href="#/">${t('Profile')}</a><a href="#/katalog">${t('Katalog')}</a><a href="#/einstellungen">${t('Einstellungen')}</a>
    <span class="lang" role="group" aria-label="Sprache / Language"><button data-l="de" class="${LANG === 'de' ? 'on' : ''}">DE</button><button data-l="en" class="${LANG === 'en' ? 'on' : ''}">EN</button></span>`;
  $$('#nav [data-l]').forEach(b => b.onclick = () => { LANG = b.dataset.l; localStorage.setItem('vs_lang', LANG); drawHeader(); route(); });
}

/* ---------------------------------------------------------------- Router */
async function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  document.body.classList.toggle('home', !p[0]);
  try {
    if (p[0] === 'p' && p[1]) await viewProfile(+p[1]);
    else if (p[0] === 'c' && p[1]) await viewEditor(+p[1]);
    else if (p[0] === 'katalog') await viewCatalog();
    else if (p[0] === 'einstellungen') await viewSettings();
    else await viewProfiles();
  } catch (e) {
    if (e.status === 401) return needLogin(e.message);
    app.innerHTML = `<div class="page"><h1>${t('Das hat nicht geklappt')}</h1><p class="sub">${h(e.message)}</p><a class="btn" href="#/">${t('Zur Übersicht')}</a></div>`;
  }
}
async function needLogin(msg) {
  const admin = /Admin/.test(msg);
  const p = location.hash.replace(/^#\/?/, '').split('/');
  const pid = p[0] === 'p' ? +p[1] : null;
  app.innerHTML = `<div class="page"><h1>${t('Geschützt')}</h1><p class="sub">${h(msg)}</p><div class="row"><button class="pri" id="lg">${t('Anmelden')}</button><a class="btn" href="#/">${t('Zur Übersicht')}</a></div></div>`;
  let who = '';
  if (pid) { try { const pr = (await api('GET', '/api/profiles')).find(x => x.id === pid); if (pr) who = `<div class="who">${avatar(pr, 'lg')}<b>${h(pr.name)}</b></div>`; } catch (e) { /* ohne Bild */ } }
  $('#lg').onclick = async () => {
    const ok = await dialog(admin ? t('Admin-Anmeldung') : t('Profil entsperren'), `${who}<label>${t('Passwort')}</label><input type="password" name="password" required>`, {
      ok: t('Anmelden'), onOk: async f => {
        if (admin) await api('POST', '/api/admin/login', fd(f));
        else if (pid) await api('POST', `/api/profiles/${pid}/login`, fd(f));
        else {
          const all = await api('GET', '/api/profiles'); let hit = false;
          for (const pr of all.filter(x => x.locked && !x.open)) { try { await api('POST', `/api/profiles/${pr.id}/login`, fd(f)); hit = true; } catch (e) { /* nächstes Profil */ } }
          if (!hit) throw new Error(t('Falsches Passwort'));
        }
      }
    });
    if (ok) route();
  };
  $('#lg').click();
}
window.addEventListener('hashchange', route);

/* ---------------------------------------------------------------- Profile (Startseite) */
async function viewProfiles() {
  crumbs([]);
  const list = await api('GET', '/api/profiles');
  app.innerHTML = `<div class="hero"><div class="herotext"><img src="/logo.svg" alt="" width="64" height="64"><div><h1>PanelAtlas</h1>
    <p>${t('Stromkreisverteiler maßhaltig dokumentieren, beschriften und drucken.')}</p></div></div>
    <div class="heropanel"><h2>${t('Profile')}</h2>
    <div class="cards">${list.map(p => `<button class="card pcard" data-id="${p.id}">${avatar(p)}<span><b>${p.locked ? '🔒 ' : ''}${h(p.name)}</b><small>${p.configs === 1 ? t('1 Konfiguration') : t('{n} Konfigurationen', { n: p.configs })}</small></span></button>`).join('')}
    <button class="card new" id="newp">${t('+ Neues Profil')}</button></div>
    <p class="hint">${t('Ein Profil bündelt Verteiler-Konfigurationen, zum Beispiel pro Haus oder Kunde. Ein Passwort ist optional.')}</p></div></div>
    <footer class="herofoot">PanelAtlas ${META.version ? 'v' + h(META.version) : ''} · <a href="${h(META.repo)}" target="_blank" rel="noopener">${ghIcon} ${h(META.repo.replace(/^https?:\/\//, ''))}</a></footer>`;
  $$('.card[data-id]').forEach(b => b.onclick = () => location.hash = '#/p/' + b.dataset.id);
  $('#newp').onclick = async () => {
    const r = await dialog(t('Neues Profil'), `<label>${t('Name')}</label><input name="name" required placeholder="${t('z. B. Zuhause')}"><label>${t('Passwort (optional)')}</label><input name="password" type="password" autocomplete="new-password"><div class="info">${t('Mit Passwort sind die Konfigurationen dieses Profils erst nach Anmeldung sichtbar und änderbar.')}</div>
      <label>${t('Profilbild (optional)')}</label><input type="file" id="pav" accept="image/*">`,
      { ok: t('Anlegen'), onOk: async f => {
        const v = fd(f); delete v.pav;
        const res = await api('POST', '/api/profiles', { name: v.name, password: v.password });
        const file = $('#pav', f).files[0];
        if (file) { const d = new FormData(); d.append('file', file); try { await api('POST', `/api/profiles/${res.id}/avatar`, d, true); } catch (e) { toast(e.message, true); } }
        return res;
      } });
    if (r) location.hash = '#/p/' + r.id;
  };
}

async function viewProfile(pid) {
  const { profile, configs } = await api('GET', `/api/profiles/${pid}/configs`);
  crumbs([[profile.name]]);
  app.innerHTML = `<div class="page"><div class="row">${avatar(profile, 'lg')}<h1>${h(profile.name)}</h1><span class="grow"></span>
    <button id="pset">${t('Profil bearbeiten')}</button><button class="pri" id="newc">${t('+ Neue Konfiguration')}</button></div>
  <p class="sub">${profile.locked ? '🔒 ' + t('Passwortgeschützt') : t('Ohne Passwort')}</p>
  ${configs.length ? `<table><tr><th>${t('Name')}</th><th>${t('Ort')}</th><th>${t('Schrank')}</th><th>${t('Belegung')}</th><th>${t('Geändert')}</th><th></th></tr>${configs.map(c => `
    <tr><td><a href="#/c/${c.id}"><b>${h(c.name)}</b></a></td><td>${h(c.location)}</td><td class="mono">${h(c.enclosure)}</td>
    <td><div class="meter ${c.stats.used_te > c.stats.total_te ? 'over' : ''}"><i style="width:${Math.min(100, c.stats.used_te / c.stats.total_te * 100)}%"></i></div><small>${num(c.stats.used_te)} / ${num(c.stats.total_te)} ${t('TE')}</small></td>
    <td>${h((c.updated || '').replace('T', ' ').slice(0, 16))}</td>
    <td class="act"><a class="btn sm" href="${q(`/api/configs/${c.id}/pdf`)}" target="_blank">PDF</a> <a class="btn sm" href="${q(`/api/configs/${c.id}/csv`)}">CSV</a>
      <button class="sm" data-dup="${c.id}">${t('Duplizieren')}</button> <button class="sm danger" data-del="${c.id}" data-name="${h(c.name)}">${t('Löschen')}</button></td></tr>`).join('')}</table>`
      : `<div class="info">${t('Noch keine Konfiguration. Lege die erste an und wähle dabei den Schrank aus.')}</div>`}</div>`;
  $('#newc').onclick = () => newConfig(pid);
  $$('[data-dup]').forEach(b => b.onclick = async () => { await api('POST', `/api/profiles/${pid}/configs`, { copy_of: +b.dataset.dup }); route(); });
  $$('[data-del]').forEach(b => b.onclick = async () => {
    if (await dialog(t('Konfiguration löschen'), `<p>${t('„{n}“ wird endgültig gelöscht.', { n: h(b.dataset.name) })}</p>`, { ok: t('Löschen') })) { await api('DELETE', '/api/configs/' + b.dataset.del); route(); }
  });
  $('#pset').onclick = async () => {
    const r = await dialog(t('Profil bearbeiten'), `<label>${t('Name')}</label><input name="name" value="${h(profile.name)}" required>
      <label>${t('Profilbild')}</label><div class="row" id="avrow">${avatar(profile, 'lg')}<input type="file" id="pav" accept="image/*" style="flex:1">${profile.avatar ? `<button type="button" class="sm danger" id="pavdel">${t('Bild entfernen')}</button>` : ''}</div>
      <label>${t('Passwort')}</label><select name="pwmode"><option value="keep">${t('unverändert lassen')}</option><option value="set">${t('neu setzen')}</option>${profile.locked ? `<option value="clear">${t('entfernen')}</option>` : ''}</select>
      <input name="password" type="password" placeholder="${t('Neues Passwort')}" style="margin-top:6px" autocomplete="new-password">
      <p style="margin-top:16px"><button type="button" class="danger" id="delp">${t('Profil mit allen Konfigurationen löschen')}</button></p>`, {
      onOpen: f => {
        $('#pav', f).onchange = async ev => {
          const file = ev.target.files[0]; if (!file) return;
          const d = new FormData(); d.append('file', file);
          try { const x = await api('POST', `/api/profiles/${pid}/avatar`, d, true); profile.avatar = x.avatar; $('.avatar', f).outerHTML = avatar(profile, 'lg'); toast(t('Bild gespeichert')); } catch (e) { toast(e.message, true); }
        };
        if ($('#pavdel', f)) $('#pavdel', f).onclick = async () => { await api('DELETE', `/api/profiles/${pid}/avatar`); profile.avatar = null; $('.avatar', f).outerHTML = avatar(profile, 'lg'); $('#pavdel', f).remove(); };
        $('#delp', f).onclick = async () => { if (confirm(t('Profil „{n}“ wirklich mit allen Konfigurationen löschen?', { n: profile.name }))) { await api('DELETE', '/api/profiles/' + pid); $('#dlg').close(); location.hash = '#/'; } };
      },
      onOk: async f => {
        const v = fd(f), body = { name: v.name };
        if (v.pwmode === 'set') { if (!v.password) throw new Error(t('Bitte ein Passwort eingeben')); body.password = v.password; }
        if (v.pwmode === 'clear') body.password = '';
        await api('PUT', '/api/profiles/' + pid, body);
      }
    });
    route();
  };
}

function enclosurePicker(encs, selId) {
  const mans = [...new Set(encs.map(e => e.manufacturer))];
  return `<div class="two"><div><label>${t('Hersteller')}</label><select id="fman"><option value="">${t('alle')}</option>${mans.map(m => `<option>${h(m)}</option>`).join('')}</select></div>
    <div><label>${t('Montage')}</label><select id="fmount"><option value="">${t('alle')}</option>${Object.entries(MOUNT).map(([k, v]) => `<option value="${k}">${t(v)}</option>`).join('')}</select></div></div>
    <div class="pick" id="pick"></div><input type="hidden" name="enclosure_id" value="${selId || ''}">`;
}
function wirePicker(f, encs) {
  const draw = () => {
    const m = $('#fman', f).value, mo = $('#fmount', f).value, cur = $('[name=enclosure_id]', f).value;
    $('#pick', f).innerHTML = encs.filter(e => (!m || e.manufacturer === m) && (!mo || e.mount === mo)).map(e =>
      `<div data-id="${e.id}" class="${cur == e.id ? 'on' : ''}"><b class="mono">${h(e.article)}</b><span>${h(e.manufacturer)} ${h(e.series)} · ${h(t(MOUNT[e.mount] || ''))} · ${e.fields > 1 ? t('{n} Felder', { n: e.fields }) + ' · ' : ''}${t('{n} Reihen', { n: e.rows })} · ${e.rows * e.fields * e.te_per_row} ${t('TE')} · ${e.height_mm}×${e.width_mm} mm</span></div>`).join('') || `<div><span>${t('Kein Schrank passt zum Filter.')}</span></div>`;
    $$('#pick div[data-id]', f).forEach(d => d.onclick = () => { $('[name=enclosure_id]', f).value = d.dataset.id; draw(); });
  };
  $('#fman', f).onchange = $('#fmount', f).onchange = draw; draw();
}
async function newConfig(pid) {
  const encs = (await catalog()).filter(e => e.kind === 'enclosure');
  const r = await dialog(t('Neue Konfiguration'), `<div class="two"><div><label>${t('Name')}</label><input name="name" required placeholder="${t('z. B. Unterverteilung Keller')}"></div>
    <div><label>${t('Ort (optional)')}</label><input name="location" placeholder="${t('z. B. Keller')}"></div></div>
    <h2 style="margin-top:14px">${t('Schrank')}</h2>${enclosurePicker(encs)}
    <div class="info">${t('Fehlt dein Schrank? Unter „Katalog“ lassen sich eigene Schränke mit Maßen, Reihen und TE anlegen.')}</div>`, {
    ok: t('Anlegen'), onOpen: f => wirePicker(f, encs),
    onOk: f => { const v = fd(f); if (!v.enclosure_id) throw new Error(t('Bitte einen Schrank auswählen')); return api('POST', `/api/profiles/${pid}/configs`, { name: v.name, location: v.location, enclosure_id: +v.enclosure_id }); }
  });
  if (r) location.hash = '#/c/' + r.id;
}

/* ---------------------------------------------------------------- Editor */
const ed = {};
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !ed.id || !location.hash.startsWith('#/c/') || $('#save')?.textContent !== t('gespeichert')) return;
  try { const c = await api('GET', '/api/configs/' + ed.id); if (c.rev !== ed.rev && !$('#dlg').open) { toast(t('Der Verteiler wurde inzwischen geändert und neu geladen.')); viewEditor(ed.id); } } catch (e) { }
});
async function viewEditor(cid) {
  const [c, cat] = await Promise.all([api('GET', '/api/configs/' + cid), catalog()]);
  Object.assign(ed, { selWire: null, selBus: null, wireFrom: null, id: cid, rev: c.rev, name: c.name, cfg: c.data, checks: c.checks, stats: c.stats, sel: null, selRow: null, tab: 'dev', zoom: null, devs: cat.filter(x => x.kind === 'device'), pid: c.profile_id });
  crumbs([[c.profile_name, '#/p/' + c.profile_id], [c.name]]);
  const mans = [...new Set(ed.devs.map(d => d.manufacturer))];
  app.innerHTML = `<div class="editor">
   <aside class="pane left"><div class="head"><div class="two"><select id="pman" aria-label="${t('Hersteller')}"><option value="">${t('Alle Hersteller')}</option>${mans.map(m => `<option>${h(m)}</option>`).join('')}</select>
      <select id="pcat" aria-label="${t('Art')}"><option value="">${t('Alle Arten')}</option>${Object.keys(CAT_KEYS).filter(k => !NOT_PLACEABLE.includes(k)).map(k => `<option value="${k}">${catName(k)}</option>`).join('')}</select></div>
      <input id="psearch" placeholder="${t('Suchen: B16, FI 40, PT 2,5 …')}" style="margin-top:8px">
      <div class="legend"><span class="w p1">${t('1-polig')}</span><span class="w p2">${t('2-polig')}</span><span class="w p3">${t('3-polig')}</span><span class="w p4">${t('4-polig')}</span></div></div>
      <div class="body" style="padding:0"><ul class="pal" id="pal"></ul></div></aside>
   <section class="stage"><div class="tools"><input class="name" id="cname" value="${h(c.name)}" aria-label="${t('Name der Konfiguration')}">
      <span class="save" id="save">${t('gespeichert')}</span><span class="overwarn" id="overwarn" hidden title="${t('Mehr Geräte als Platz auf der Hutschiene')}"></span><span class="grow"></span>
      <button class="sm" id="zo" title="${t('Verkleinern')}">−</button><button class="sm" id="zf">${t('Einpassen')}</button><button class="sm" id="zi" title="${t('Vergrößern')}">+</button>
      <button class="sm ${c.data.view?.connections ? 'pri' : ''}" id="bconn" title="${t('Erweiterte Ansicht: Anschlüsse, Kabel und Phasenschienen')}">${t('Verbindungen')}</button><button class="sm" id="bpdf">${t('Drucken / PDF')}</button><button class="sm" id="blabel">${t('Etiketten')}</button><button class="sm" id="bfeed" title="${t('Zuleitung vor oder nach dem Zähler')}">${t('Zuleitung')}</button><button class="sm" id="bptfix" title="${t('Phoenix PTFIX-Verteilerblöcke zusammenstellen')}">${t('PTFIX')}</button><button class="sm" id="bbom">${t('Stückliste')}</button>
      <a class="btn sm" href="${q(`/api/configs/${cid}/csv`)}">CSV</a><a class="btn sm" href="${q(`/api/configs/${cid}/csv?light=1`)}" title="${t('Nur Reihe, Position, Funktion, Raum')}">CSV light</a></div>
     <div class="canvas" id="canvas"></div></section>
   <aside class="pane right"><div class="tabs"><button data-tab="dev">${t('Gerät')}</button><button data-tab="chk">${t('Prüfung')}</button><button data-tab="enc">${t('Schrank')}</button></div><div class="body" id="insp"></div></aside></div>`;
  $('#pman').value = localStorage.getItem('vs_man') || '';
  $('#pman').onchange = () => { localStorage.setItem('vs_man', $('#pman').value); drawPalette(); };
  $('#pcat').onchange = drawPalette; $('#psearch').oninput = drawPalette;
  $('#cname').onchange = e => { ed.name = e.target.value.trim() || ed.name; save(); };
  $$('.tabs button').forEach(b => b.onclick = () => { ed.tab = b.dataset.tab; drawInspector(); });
  $('#zi').onclick = () => { ed.zoom *= 1.25; applyZoom(); };
  $('#zo').onclick = () => { ed.zoom /= 1.25; applyZoom(); };
  $('#zf').onclick = () => { ed.zoom = null; applyZoom(); };
  $('#blabel').onclick = labelDialog; $('#bpdf').onclick = pdfDialog;
  $('#bptfix').onclick = () => ptfixDialog(); $('#bfeed').onclick = feedDialog; $('#bbom').onclick = bomDialog;
  $('#bconn').onclick = () => {
    const on = !ed.cfg.view?.connections; ed.cfg.view = { ...(ed.cfg.view || {}), connections: on }; ed.wireFrom = null;
    $('#bconn').classList.toggle('pri', on); save(); drawInspector();
    if (on) toast(t('Erweiterte Ansicht: zwei Anschlusspunkte nacheinander anklicken, um ein Kabel zu ziehen.'));
  };
  drawPalette(); drawSvg(c.svg); drawInspector(); wireCanvas(); drawOverWarn();
}
function drawPalette() {
  const m = $('#pman').value, c = $('#pcat').value, words = $('#psearch').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let list = ed.devs.filter(d => !NOT_PLACEABLE.includes(d.category) && (!m || d.manufacturer === m || d.manufacturer === 'Allgemein') && (!c || d.category === c));
  if (words.length) list = list.filter(d => { const s = `${d.manufacturer} ${d.article} ${d.name} ${d.characteristic || ''}${d.current_a || ''} ${(d.variants || []).map(v => v.article + ' ' + v.label).join(' ')}`.toLowerCase(); return words.every(w => s.includes(w)); });
  let out = '', last = '';
  const order = Object.keys(CAT_KEYS);
  list.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.manufacturer.localeCompare(b.manufacturer) || (a.poles || 0) - (b.poles || 0) || (a.characteristic || '').localeCompare(b.characteristic || '') || (a.current_a || 0) - (b.current_a || 0));
  const modular = ['ls', 'rcd', 'rcbo', 'afdd', 'spd', 'switch'];
  for (const d of list.slice(0, 500)) {
    if (d.category !== last) { out += `<li class="grp">${h(catName(d.category))}</li>`; last = d.category; }
    const pc = modular.includes(d.category) ? 'p' + Math.min(4, Math.max(1, d.poles || 1)) : 'p0';
    out += `<li data-id="${d.id}" class="${pc}" title="${h(d.name)} – ${t('klicken zum Einsetzen')}">${d.image ? `<img src="/media/${h(d.image)}" alt="">` : ''}<div class="t"><b>${h(d.article)}</b><span>${h(d.manufacturer)} · ${h(d.name)}</span></div><span class="w ${pc}">${teStr(d.width_mm)}</span></li>`;
  }
  if (list.length > 500) out += `<li class="grp more">${t('Weitere {n} Treffer – bitte Suche eingrenzen', { n: list.length - 500 })}</li>`;
  $('#pal').innerHTML = out || `<li class="grp">${t('Nichts gefunden')}</li>`;
  $$('#pal li[data-id]').forEach(li => li.onclick = () => { const d = ed.devs.find(x => x.id == li.dataset.id); d.category === 'busbar' ? addBusbar(d) : addDevice(d); });
}
const rowCount = () => ed.cfg.enclosure.rows * (ed.cfg.enclosure.fields || 1);
const RAILS = { top: 100, bottom: 200 };
const railRows = () => { const e = ed.cfg.enclosure, n = e.fields || 1; return (e.pen_rails || []).filter(p => RAILS[p]).flatMap(p => Array.from({ length: n }, (_, f) => RAILS[p] + f)); };
const rowIds = () => [...(ed.cfg.enclosure.pen_rails || []).includes('top') ? railRows().filter(r => r < 200) : [], ...Array.from({ length: rowCount() }, (_, r) => r), ...railRows().filter(r => r >= 200)];
const rowName = r => r < 100 ? t('Reihe {n}', { n: r + 1 }) : (r < 200 ? t('Hutschiene oben') : t('Hutschiene unten')) + ((ed.cfg.enclosure.fields || 1) > 1 ? ' ' + t('Feld {f}', { f: r % 100 + 1 }) : '');
const rowWidth = () => (ed.cfg.enclosure.te_per_row || 12) * TE;
const rowUsed = r => ed.cfg.items.filter(i => i.row === r).reduce((s, i) => s + i.dev.width_mm, 0);
function nextTag(cat) {
  const pre = { ls: 'F', rcd: 'F', rcbo: 'F', afdd: 'F', spd: 'F', switch: 'Q', relay: 'K', hlak: 'X', meter: 'P' }[cat];
  if (!pre) return '';
  const nums = ed.cfg.items.map(i => (i.tag || '').match(new RegExp('^' + pre + '(\\d+)$'))).filter(Boolean).map(m => +m[1]);
  return pre + ((nums.length ? Math.max(...nums) : 0) + 1);
}
function addDevice(d) {
  const before = roomSnapshot();
  let row = ed.selRow ?? (ed.sel ? ed.cfg.items.find(i => i.id === ed.sel)?.row : null);
  if (row == null) { row = 0; for (let r = 0; r < rowCount(); r++) if (rowUsed(r) + d.width_mm <= rowWidth() + 0.01) { row = r; break; } }
  const { id, kind, custom, ...dev } = d;
  const it = { id: Math.random().toString(36).slice(2, 12), row, dev, tag: nextTag(d.category), function: '', room: '', phase: '', rcd_id: '', note: '' };
  if (d.category === 'ls') { const rc = [...ed.cfg.items].reverse().find(i => i.row === row && i.dev.category === 'rcd'); if (rc) it.rcd_id = rc.id; autoPhase(it); }
  ed.cfg.items.push(it); ed.selPen = null; ed.sel = it.id; ed.tab = 'dev';
  roomCheck(before);
}
/* ---------------------------------------------------------------- Zuleitung */
const FEED_KINDS = [['pre_meter', 'vor dem Zähler (vom Hausanschluss)'], ['post_meter', 'nach dem Zähler (Zuleitung zur Unterverteilung)'], ['', 'Einspeisung ohne nähere Angabe']];
function feedSummary(f) {
  const cores = (f.phases === '3' ? ['L1', 'L2', 'L3'] : ['L']).concat(f.system === 'TN-C' ? ['PEN'] : ['N', 'PE']);
  return [f.label || t((FEED_KINDS.find(k => k[0] === (f.kind || '')) || FEED_KINDS[2])[1]), (f.phases === '3' ? '3~ ' : '1~ ') + cores.join('/'), f.system || 'TN-S', f.cable, f.mm2 ? num(f.mm2) + ' mm²' : '', f.fuse_a ? f.fuse_a + ' A' : ''].filter(Boolean).join(' · ');
}
async function feedDialog() {
  const f0 = ed.cfg.feed || {}, has = !!f0.phases;
  const meter = ed.cfg.items.find(i => i.dev.category === 'meter');
  const sel = (k, opts, cur) => `<select name="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(cur ?? '') === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const body = `<label>${t('Art der Zuleitung')}</label>${sel('kind', FEED_KINDS.map(([v, l]) => [v, t(l)]), has ? (f0.kind || '') : (meter ? 'pre_meter' : 'post_meter'))}
    <div class="sub" id="fkhint" style="font-size:12px;margin-top:4px"></div>
    <label>${t('Bezeichnung (optional)')}</label><input name="label" value="${h(f0.label || '')}" placeholder="${t('z. B. Zuleitung UV Keller')}">
    <div class="two"><div><label>${t('Netz')}</label>${sel('phases', [['3', t('3-phasig (L1, L2, L3, N, PE)')], ['1', t('1-phasig (L, N, PE)')]], f0.phases || '3')}</div>
    <div><label>${t('Netzform')}</label>${sel('system', ['TN-S', 'TN-C-S', 'TN-C', 'TT'].map(k => [k, k]), f0.system || 'TN-S')}</div>
    <div><label>${t('Kabel')}</label><input name="cable" value="${h(f0.cable || '')}" placeholder="${t('z. B. NYM-J 5×10')}" list="cablelist2"></div>
    <div><label>${t('Querschnitt mm²')}</label>${sel('mm2', ['', 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95].map(k => [k, k ? num(k) : '–']), f0.mm2 || '')}</div>
    <div><label id="fuselbl">${t('Vorsicherung A')}</label><input type="number" min="0" step="1" name="fuse_a" value="${f0.fuse_a || ''}" placeholder="${t('z. B. 50')}"></div>
    <div><label>${t('Länge m (optional)')}</label><input type="number" min="0" step="1" name="length_m" value="${f0.length_m || ''}"></div>
    <div><label>${t('Einführung')}</label>${sel('entry', [['top', t('oben')], ['bottom', t('unten')]], f0.entry || 'top')}</div>
    <div><label>${t('Position')}</label>${sel('side', [['left', t('links')], ['middle', t('Mitte')], ['right', t('rechts')]], f0.side || 'left')}</div></div>
    <datalist id="cablelist2">${['NYM-J 3×1,5', 'NYM-J 3×2,5', 'NYM-J 5×2,5', 'NYM-J 5×4', 'NYM-J 5×6', 'NYM-J 5×10', 'NYM-J 5×16', 'NYY-J 5×10', 'NYY-J 5×16', 'NYY-J 5×25', 'NYY-J 4×35', 'NAYY-J 4×50', 'NAYY-J 4×95'].map(x => `<option>${x}</option>`).join('')}</datalist>
    ${meter ? `<label class="chk" id="fwirebox" style="margin-top:10px"><input type="checkbox" name="wire_meter" ${has ? '' : 'checked'}> ${t('Adern gleich an die Eingangsklemmen des Zählers {m} anschließen', { m: h(meter.tag || meter.dev.article) })}</label>` : ''}
    ${has ? `<div style="margin-top:12px"><button type="button" class="sm danger" id="feeddel">${t('Zuleitung entfernen')}</button></div>` : ''}`;
  const res = await dialog(has ? t('Zuleitung bearbeiten') : t('Zuleitung hinzufügen'), body, {
    onOpen: (f, close) => {
      const upd = () => {
        const k = f.kind.value;
        $('#fkhint', f).textContent = k === 'pre_meter' ? t('Ungezählte Leitung vom Hausanschlusskasten (HAK) zum Zähler; Vorsicherung = Hausanschlusssicherung.')
          : k === 'post_meter' ? t('Gezählte Leitung vom Zählerplatz zu diesem Verteiler; Vorsicherung = Schutzorgan im Zählerschrank (z. B. SLS).') : '';
        $('#fuselbl', f).textContent = k === 'pre_meter' ? t('Hausanschlusssicherung A') : t('Vorsicherung A');
        if ($('#fwirebox', f)) $('#fwirebox', f).hidden = k !== 'pre_meter';
      };
      f.kind.onchange = upd; upd();
      if ($('#feeddel', f)) $('#feeddel', f).onclick = () => close('del');
    },
    onOk: f => fd(f)
  });
  if (!res) return;
  if (res === 'del') {
    delete ed.cfg.feed;
    ed.cfg.wires = (ed.cfg.wires || []).filter(w => !w.a.startsWith('f:') && !w.b.startsWith('f:'));
    toast(t('Zuleitung entfernt')); save(); drawInspector(); return;
  }
  const f = { ...f0 };
  for (const k of ['kind', 'label', 'phases', 'system', 'cable', 'entry', 'side']) { if (res[k]) f[k] = res[k].trim(); else delete f[k]; }
  for (const k of ['mm2', 'fuse_a', 'length_m']) { const v = parseFloat(String(res[k] || '').replace(',', '.')); if (v > 0) f[k] = v; else delete f[k]; }
  ed.cfg.feed = f;
  // Adern, die es nach einer Änderung (1-/3-phasig, Netzform) nicht mehr gibt, verlieren ihre Kabel
  const cores = new Set((f.phases === '3' ? ['L1', 'L2', 'L3'] : ['L']).concat(f.system === 'TN-C' ? ['PEN'] : ['N', 'PE']));
  ed.cfg.wires = (ed.cfg.wires || []).filter(w => [w.a, w.b].every(x => !x.startsWith('f:') || cores.has(x.slice(2))));
  if (res.wire_meter && f.kind === 'pre_meter' && meter) {
    const n = meter.dev.poles || (f.phases === '3' ? 4 : 2);
    const names = n >= 4 ? ['L1', 'L2', 'L3', 'N'] : n === 3 ? ['L1', 'L2', 'L3'] : [meter.phase && meter.phase !== 'L1-L3' ? meter.phase : 'L', 'N'];
    let added = 0;
    [...cores].filter(c => c !== 'PE').forEach(c => {
      const k = names.findIndex(nm => nm === c || (c === 'L' && /^L/.test(nm)) || (c === 'PEN' && nm === 'N'));
      if (k < 0) return;
      const term = `d:${meter.id}:t${k + 1}`;
      if (ed.cfg.wires.some(w => [w.a, w.b].includes(term))) return;
      ed.cfg.wires.push({ id: rid(), a: 'f:' + c, b: term, cond: c === 'L' ? 'L' : c, mm2: f.mm2 || 10, note: '' }); added++;
    });
    if (added) { ed.cfg.view = { ...(ed.cfg.view || {}), connections: true }; $('#bconn')?.classList.add('pri'); }
    toast(added ? t('{n} Adern an den Zähler angeschlossen', { n: added }) : t('Zuleitung gespeichert'));
  } else toast(t('Zuleitung gespeichert'));
  save(); drawInspector();
}
/* ---------------------------------------------------------------- PTFIX-Konfigurator */
const PTX_HEX = { '': '#a3a8ad', blue: '#2f6fd0', brown: '#7a4a22', black: '#2a2a2a', red: '#c62828', yellow: '#f2c200', green: '#2e9e3f', white: '#f4f4f1', violet: '#7b3fa0', pink: '#d9a3a8', orange: '#f57c00' };
const PTX_EXT = [['', 'keine'], ['3212138', 'PT 16 N + Reduzierbrücke RB ST 16'], ['3212064', 'PTPOWER 35 + Reduzierbrücke RB PTPOWER 35']];
const ptxType = (cs, mount, b) => `PTFIX ${b.feed ? '6/' : ''}${b.n}X${cs}${cs === '2,5' ? '-' + mount : ''}`;
const ptxDev = (cs, mount, b) => ed.devs.find(d => d.block === 'ptfix' && d.type_name === ptxType(cs, mount, b));
/* Baugruppe aus vorhandenen Geräten lesen (gleiche group-Kennung, sonst nur das gewählte Gerät) */
function ptxFromItems(its) {
  const blocks = its.filter(i => i.dev.block === 'ptfix');
  const f = blocks[0]?.dev, ext = its.find(i => i.dev.block !== 'ptfix');
  const cs = (f?.type_name.match(/X(\d,\d)/) || [])[1] || '2,5';
  const mount = cs === '2,5' ? (f.type_name.endsWith('-NS35A') ? 'NS35A' : 'NS35') : (blocks[0]?.adapter === '3274054' ? 'NS35' : 'NS35A');
  return {
    cs, mount, ext: ext?.dev.article || '', end: its.some(i => i.end_clamps),
    blocks: blocks.map(i => ({ n: i.dev.points || 18, feed: !!i.dev.feed_mm2, code: (i.dev.variants || []).find(v => v.article === i.dev.article)?.code || 'GY', bridge: !!i.bridge }))
  };
}
/* Entwurf -> Geräte (gleiche Form wie addDevice) */
function ptxItems(st, row, gid) {
  const out = [], mk = (d, extra) => { const { id, kind, custom, ...dev } = d; return { id: rid(), row, dev, tag: '', function: '', room: '', phase: '', rcd_id: '', note: '', group: gid, ...extra }; };
  const ext = st.cs === '2,5' && st.mount === 'NS35A' && st.ext ? ed.devs.find(d => d.article === st.ext) : null;
  if (ext) out.push(mk(ext, { bridge: true }));
  st.blocks.forEach((b, k) => {
    const d = ptxDev(st.cs, st.mount, b);
    if (!d) throw new Error(t('Kein Katalogeintrag für {t}', { t: ptxType(st.cs, st.mount, b) }));
    const it = mk(d, { bridge: k < st.blocks.length - 1 && b.bridge });
    const v = (d.variants || []).find(v => v.code === b.code) || d.variants?.[0];
    if (v) { it.dev.color = v.color; it.dev.article = v.article; }
    if (st.cs === '1,5') {
      it.adapter = st.mount === 'NS35' ? '3274054' : '3274056';
      if (st.mount === 'NS35') { const w = it.dev.width_mm; it.dev.width_mm = it.dev.height_mm; it.dev.height_mm = w; it.dev.block_across = true; }
    }
    out.push(it);
  });
  if (st.end && out.length) out[0].end_clamps = true;
  return out;
}
function ptxPreview(its) {
  const W = its.reduce((s, i) => s + i.dev.width_mm, 0), H = Math.max(...its.map(i => i.dev.height_mm), 10);
  let x = 2, s = '';
  const pos = [];
  for (const it of its) {
    const d = it.dev, w = d.width_mm, hh = d.height_mm, y = 2 + (H - hh) / 2;
    pos.push([x, w, y, hh]);
    if (d.color === 'pe') s += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="1" fill="#3f9b3f"/><path d="M${x} ${y + hh}L${x + w} ${y}V${y + hh}Z" fill="#e8d21d"/>`;
    else s += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="1" fill="${PTX_HEX[d.color || ''] || PTX_HEX['']}"/>`;
    s += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="1" fill="none" stroke="#333" stroke-width="0.4"/>`;
    if (d.block === 'ptfix') s += `<text x="${x + w / 2}" y="${y + hh / 2 + 2}" font-size="${Math.min(6, w / 3)}" text-anchor="middle" fill="#fff" stroke="#000" stroke-width="0.2" font-weight="700">${d.points}${d.feed_mm2 ? '+E' : ''}</text>`;
    x += w;
  }
  its.forEach((it, k) => {
    if (!it.bridge || k === its.length - 1) return;
    const [x1, w1] = pos[k], [x2, w2] = pos[k + 1], yb = 2 + H * 0.2;
    s += `<rect x="${x1 + w1 / 2 - 1.5}" y="${yb - 1.5}" width="${x2 + w2 / 2 - x1 - w1 / 2 + 3}" height="3" rx="1.5" fill="#d32f2f" stroke="#7f1d1d" stroke-width="0.3"/>`;
  });
  return `<svg viewBox="0 0 ${W + 4} ${H + 4}" style="width:100%;max-height:220px;background:#f6f6f3;border-radius:6px">${s}</svg>`;
}
async function ptfixDialog(groupItems) {
  const tmpl = ed.devs.find(d => d.block === 'ptfix' && d.type_name === 'PTFIX 18X2,5-NS35');
  if (!tmpl) { toast(t('Keine PTFIX-Blöcke im Katalog'), true); return; }
  const COLS = tmpl.variants.map(v => [v.code, v.label]);
  const st = groupItems?.length ? ptxFromItems(groupItems) : { cs: '2,5', mount: 'NS35A', ext: '', end: true, blocks: [{ n: 18, feed: true, code: 'BN', bridge: false }, { n: 18, feed: false, code: 'BU', bridge: false }, { n: 18, feed: false, code: 'FE', bridge: false }] };
  const row0 = groupItems?.[0]?.row ?? ed.selRow ?? (ed.sel ? ed.cfg.items.find(i => i.id === ed.sel)?.row : null) ?? 0;
  const opt = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`;
  let draft = [];
  const body = `<div class="ptx"><div class="ptxl">
      <div class="two"><div><label>${t('Querschnitt')}</label><select id="pcs">${opt('2,5', '2,5 mm² (24 A)', st.cs)}${opt('1,5', '1,5 mm² (17,5 A)', st.cs)}</select></div>
      <div><label>${t('Montage auf NS 35')}</label><select id="pmount">${opt('NS35A', t('längs zur Hutschiene'), st.mount)}${opt('NS35', t('quer zur Hutschiene'), st.mount)}</select></div></div>
      <div class="two"><div><label>${t('Reihe')}</label><select id="prow">${rowIds().map(r => opt(r, rowName(r), row0)).join('')}</select></div>
      <div><label>${t('Einspeisung von außen')}</label><select id="pext">${PTX_EXT.map(([v, l]) => opt(v, t(l), st.ext)).join('')}</select></div></div>
      <label class="chk" style="margin-top:8px"><input type="checkbox" id="pend" ${st.end ? 'checked' : ''}> ${t('Endhalter E/NS 35 N an beiden Seiten')}</label>
      <label style="margin-top:12px">${t('Blöcke (von links nach rechts)')}</label>
      <div id="pblocks"></div><button type="button" class="sm" id="padd">+ ${t('Block')}</button>
      <div class="sub" id="pnote" style="font-size:12px;margin-top:8px"></div>
    </div><div class="ptxr"><div id="pprev"></div><div id="pinfo" class="sub" style="margin:6px 0"></div><table class="bom" id="pbom"></table></div></div>`;
  const ok = await dialog(groupItems?.length ? t('PTFIX-Baugruppe bearbeiten') : t('PTFIX-Konfigurator'), body, {
    wide: true, ok: groupItems?.length ? t('Übernehmen') : t('In den Verteiler setzen'),
    onOpen: f => {
      let seq = 0;
      const redraw = async () => {
        const two = st.cs === '2,5';
        $('#pext', f).disabled = !(two && st.mount === 'NS35A'); if ($('#pext', f).disabled) { st.ext = ''; $('#pext', f).value = ''; }
        $('#pblocks', f).innerHTML = st.blocks.map((b, k) => `<div class="ptxb" data-k="${k}">
          <select data-b="n">${[6, 12, 18].map(n => opt(n, n + ' ' + t('Abgriffe'), b.n)).join('')}</select>
          <label class="chk" title="${t('Einspeisung 6 mm² am Block (nur 2,5 mm²)')}"><input type="checkbox" data-b="feed" ${b.feed && two ? 'checked' : ''} ${two ? '' : 'disabled'}> ${t('Einsp. 6 mm²')}</label>
          <select data-b="code">${COLS.map(([c, l]) => opt(c, t(l), b.code)).join('')}</select>
          ${k < st.blocks.length - 1 ? `<label class="chk" title="${t('Steckbrücke zum nächsten Block')}"><input type="checkbox" data-b="bridge" ${b.bridge ? 'checked' : ''}> ${t('Brücke →')}</label>` : '<span></span>'}
          <span class="grow"></span><button type="button" class="sm" data-mv="-1" ${k ? '' : 'disabled'}>↑</button><button type="button" class="sm" data-mv="1" ${k < st.blocks.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="sm danger" data-del ${st.blocks.length > 1 ? '' : 'disabled'}>✕</button></div>`).join('');
        $$('.ptxb', f).forEach(r => {
          const b = st.blocks[+r.dataset.k];
          $$('[data-b]', r).forEach(i => i.onchange = () => { const k = i.dataset.b; b[k] = i.type === 'checkbox' ? i.checked : k === 'n' ? +i.value : i.value; redraw(); });
          $$('[data-mv]', r).forEach(bt => bt.onclick = () => { const k = +r.dataset.k, j = k + +bt.dataset.mv; [st.blocks[k], st.blocks[j]] = [st.blocks[j], st.blocks[k]]; redraw(); });
          $('[data-del]', r).onclick = () => { st.blocks.splice(+r.dataset.k, 1); redraw(); };
        });
        try { draft = ptxItems({ ...st, blocks: st.blocks.map(b => ({ ...b, feed: b.feed && two })) }, +$('#prow', f).value, 'g'); } catch (e) { draft = []; $('#pinfo', f).textContent = e.message; return; }
        const W = draft.reduce((s, i) => s + i.dev.width_mm, 0), row = +$('#prow', f).value;
        const others = ed.cfg.items.filter(i => i.row === row && !(groupItems || []).includes(i)).reduce((s, i) => s + i.dev.width_mm, 0);
        const free = rowWidth() - others;
        $('#pprev', f).innerHTML = ptxPreview(draft);
        $('#pinfo', f).innerHTML = `${t('Breite auf der Hutschiene')}: <b>${num(Math.round(W * 10) / 10)} mm (${num(Math.round(W / TE * 10) / 10)} ${t('TE')})</b> · ${t('frei in {r}', { r: rowName(row) })}: ${num(Math.round(free / TE * 10) / 10)} ${t('TE')}` + (W > free + 0.01 ? ` · <span class="badge warn">${t('passt nicht')}</span>` : '');
        $('#pnote', f).textContent = two ? (st.mount === 'NS35A' ? t('Längs montierte Blöcke lassen sich über die Reduzierbrücke von einer PT 16 N oder PTPOWER 35 einspeisen.') : '')
          : t('PTFIX 1,5 gibt es nur als Grundblock: der Tragschienenadapter kommt mit auf die Stückliste (Zuordnung bitte prüfen).');
        const my = ++seq;
        try {
          const r = await api('POST', '/api/bom', { items: draft });
          if (my !== seq) return;
          $('#pbom', f).innerHTML = `<tr><th>${t('Menge')}</th><th>${t('Art.-Nr.')}</th><th>${t('Bezeichnung')}</th></tr>` + r.rows.map(x => `<tr><td>${x.qty}</td><td class="mono">${h(x.article || '–')}</td><td>${h(x.name)}${x.note ? `<br><span class="sub">${h(x.note)}</span>` : ''}</td></tr>`).join('');
        } catch (e) { $('#pbom', f).innerHTML = ''; }
      };
      $('#pcs', f).onchange = e => { st.cs = e.target.value; redraw(); };
      $('#pmount', f).onchange = e => { st.mount = e.target.value; redraw(); };
      $('#pext', f).onchange = e => { st.ext = e.target.value; redraw(); };
      $('#pend', f).onchange = e => { st.end = e.target.checked; redraw(); };
      $('#prow', f).onchange = redraw;
      $('#padd', f).onclick = () => { const l = st.blocks[st.blocks.length - 1]; st.blocks.push({ n: l?.n || 18, feed: false, code: l?.code || 'GY', bridge: false }); redraw(); };
      redraw();
    },
    onOk: f => {
      if (!draft.length) throw new Error(t('Bitte mindestens einen Block anlegen'));
      return { row: +$('#prow', f).value };
    }
  });
  if (!ok) return;
  const before = roomSnapshot(), gid = groupItems?.[0]?.group || rid();
  const fresh = ptxItems({ ...st, blocks: st.blocks.map(b => ({ ...b, feed: b.feed && st.cs === '2,5' })) }, ok.row, gid);
  const items = ed.cfg.items;
  let at = items.length;
  if (groupItems?.length) {
    const old = new Set(groupItems.map(i => i.id));
    // Kabel an alten Blöcken bleiben am gleichen Platz in der Baugruppe hängen, soweit es den Block noch gibt
    const map = new Map(groupItems.filter(i => i.dev.block === 'ptfix').map((i, k) => [i.id, fresh.filter(x => x.dev.block === 'ptfix')[k]?.id]));
    ed.cfg.wires = (ed.cfg.wires || []).map(w => ({ ...w, a: remapTerm(w.a, map), b: remapTerm(w.b, map) })).filter(w => ![w.a, w.b].some(x => x.startsWith('d:') && old.has(x.split(':')[1])));
    if (groupItems[0].row === ok.row) at = items.indexOf(groupItems[0]);
    ed.cfg.items = items.filter(i => !old.has(i.id));
    at = Math.min(at, ed.cfg.items.length);
    if (groupItems[0].row !== ok.row) at = ed.cfg.items.length;
  }
  ed.cfg.items.splice(at, 0, ...fresh);
  ed.sel = fresh[0].id; ed.selPen = null; ed.tab = 'dev';
  toast(t('PTFIX-Baugruppe mit {n} Teilen eingesetzt', { n: fresh.length }));
  roomCheck(before);
}
const remapTerm = (id, map) => { const p = id.split(':'); return p[0] === 'd' && map.get(p[1]) ? ['d', map.get(p[1]), ...p.slice(2)].join(':') : id; };
async function bomDialog() {
  const r = await api('GET', `/api/configs/${ed.id}/bom`);
  await dialog(t('Stückliste'), r.rows.length
    ? `<table class="bom"><tr><th>${t('Menge')}</th><th>${t('Hersteller')}</th><th>${t('Art.-Nr.')}</th><th>${t('Bezeichnung')}</th></tr>${r.rows.map(x => `<tr><td>${x.qty}</td><td>${h(x.manufacturer)}</td><td class="mono">${h(x.article || '–')}</td><td>${h(x.name)}${x.note ? `<br><span class="sub">${h(x.note)}</span>` : ''}</td></tr>`).join('')}</table>
       <p class="sub" style="font-size:12px">${t('Steckbrücken, Adapter und Endhalter ergeben sich aus den Geräten. Leitungen und Kleinmaterial sind nicht enthalten.')}</p>
       <a class="btn sm" href="${q(`/api/configs/${ed.id}/bom?format=csv`)}">${t('Als CSV herunterladen')}</a>`
    : `<div class="info">${t('Noch keine Geräte im Verteiler.')}</div>`, { ok: null, wide: true });
}
/* ---------------------------------------------------------------- Verbindungen (Phasenschienen, Kabel) */
const CONDS = ['L1', 'L2', 'L3', 'L', 'N', 'PE', 'PEN'];
const rid = () => Math.random().toString(36).slice(2, 12);
const busToks = b => (b.dev.pole_layout || 'L').match(/PEN|PE|L\d|L|N/g) || ['L'];
const MIN_MM2 = [[16, 1.5], [20, 2.5], [25, 4], [32, 6], [40, 10], [63, 16], [80, 25], [100, 35], [125, 50]];
function itemOffsetTe(it) {
  const inRow = ed.cfg.items.filter(i => i.row === it.row);
  return inRow.slice(0, inRow.indexOf(it)).reduce((s, i) => s + i.dev.width_mm, 0) / TE;
}
function termLabel(tid) {
  const p = tid.split(':');
  if (p[0] === 'd') {
    const it = ed.cfg.items.find(i => i.id === p[1]);
    return `${it ? (it.tag || it.dev.article) : '?'} ${p[2][0] === 't' ? t('oben') : t('unten')}${(it?.dev.poles || 1) > 1 ? ' · ' + t('Pol {n}', { n: p[2].slice(1) }) : ''}`;
  }
  if (p[0] === 'f') return `${t('Einspeisung')} ${p[1]}`;
  if (p[0] === 'pen') return `${p[3] === 'pe' ? 'PE' : 'N'}-${t('Klemmenblock')} ${({ top: t('oben'), middle: t('Mitte'), bottom: t('unten') })[p[1]] || ''}`;
  const b = (ed.cfg.busbars || []).find(x => x.id === p[1]);
  return `${b ? b.dev.article : t('Phasenschiene')}${p[0] === 'v' ? ' · ' + t('Reihe {n}', { n: +p[2].slice(1) + 1 }) : ''} · ${t('Pol {n}', { n: p.at(-1).slice(1) })}`;
}
function defaultMm2(...tids) {
  for (const tid of tids) {
    const p = tid.split(':'), it = p[0] === 'd' ? ed.cfg.items.find(i => i.id === p[1]) : null;
    if (it && ['ls', 'rcbo', 'afdd', 'rcd'].includes(it.dev.category) && it.dev.current_a) { const m = MIN_MM2.find(([a]) => it.dev.current_a <= a); if (m) return m[1]; }
  }
  return '';
}
function connectTerm(el) {
  const tid = el.dataset.term;
  if (!ed.wireFrom) { ed.wireFrom = tid; markSel(); toast(t('{a} gewählt – jetzt den zweiten Anschluss anklicken (Esc bricht ab).', { a: termLabel(tid) })); return; }
  if (ed.wireFrom === tid) { ed.wireFrom = null; markSel(); return; }
  const a = ed.wireFrom; ed.wireFrom = null;
  const nameOf = id => $$('#canvas .term').find(x => x.dataset.term === id)?.dataset.name || '';
  const w = { id: rid(), a, b: tid, cond: nameOf(a) || nameOf(tid) || '', mm2: defaultMm2(a, tid) };
  ed.cfg.wires = [...(ed.cfg.wires || []), w];
  ed.selWire = w.id; ed.selBus = null; ed.sel = null; ed.selRow = null; ed.selPen = null; ed.tab = 'dev';
  save(); drawInspector();
}
function addBusbar(d) {
  const { id, kind, custom, ...dev } = d;
  const sel = ed.sel ? ed.cfg.items.find(i => i.id === ed.sel) : null;
  const row = ed.selRow ?? sel?.row ?? 0;
  const b = { id: rid(), row, dev, side: dev.orientation === 'vertical' ? (dev.side === 'rechts' ? 'right' : 'left') : 'top' };
  if (dev.orientation !== 'vertical') { b.start_te = sel ? Math.round(itemOffsetTe(sel) * 2) / 2 : 0; b.length_te = dev.modules || Math.round(dev.width_mm / TE); }
  ed.cfg.busbars = [...(ed.cfg.busbars || []), b];
  ed.selBus = b.id; ed.selWire = null; ed.sel = null; ed.selPen = null; ed.tab = 'dev';
  save(); drawInspector();
}
function busPhases(b) {
  // Außenleiter der 1-poligen Schutzgeräte unter der Schiene aus den Stiften übernehmen
  const toks = busToks(b), inRow = ed.cfg.items.filter(i => i.row === b.row);
  let n = 0;
  for (let j = 0; j < Math.round(b.length_te || b.dev.modules || 12); j++) {
    const xm = ((b.start_te || 0) + j + 0.5) * TE; let x = 0;
    for (const it of inRow) {
      if (xm >= x && xm < x + it.dev.width_mm) {
        const tk = toks[j % toks.length];
        if ((it.dev.poles || 1) === 1 && ['ls', 'rcbo', 'afdd'].includes(it.dev.category) && /^L\d$/.test(tk) && it.phase !== tk) { it.phase = tk; n++; }
        break;
      }
      x += it.dev.width_mm;
    }
  }
  return n;
}
function removeWire(id) { ed.cfg.wires = (ed.cfg.wires || []).filter(w => w.id !== id); ed.selWire = null; save(); drawInspector(); }
function removeBus(id) {
  ed.cfg.busbars = (ed.cfg.busbars || []).filter(b => b.id !== id);
  ed.cfg.wires = (ed.cfg.wires || []).filter(w => ![w.a, w.b].some(x => x.split(':')[1] === id));
  ed.selBus = null; save(); drawInspector();
}
function connInspector(el) {
  const cfg = ed.cfg;
  if (ed.selWire) {
    const w = (cfg.wires || []).find(x => x.id === ed.selWire);
    if (w) {
      el.innerHTML = `<div class="info"><b>${t('Kabel')}</b><br>${h(termLabel(w.a))}<br>→ ${h(termLabel(w.b))}</div>
        <div class="two"><div><label>${t('Leiter')}</label><select id="wcond"><option value="">–</option>${CONDS.map(c => `<option ${w.cond === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div><label>${t('Querschnitt mm²')}</label><select id="wmm">${['', 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50].map(k => `<option value="${k}" ${String(w.mm2 || '') === String(k) ? 'selected' : ''}>${k ? num(k) : '–'}</option>`).join('')}</select></div></div>
        <label>${t('Notiz')}</label><input id="wnote" value="${h(w.note || '')}" placeholder="${t('z. B. H07V-K')}">
        <div class="row" style="margin-top:14px"><span class="grow"></span><button class="sm danger" id="wdel">${t('Entfernen')}</button></div>`;
      $('#wcond').onchange = ev => { w.cond = ev.target.value; save(); };
      $('#wmm').onchange = ev => { w.mm2 = ev.target.value ? +ev.target.value : ''; save(); };
      $('#wnote').oninput = ev => { w.note = ev.target.value; save(400); };
      $('#wdel').onclick = () => removeWire(w.id);
      return true;
    }
    ed.selWire = null;
  }
  if (ed.selBus) {
    const b = (cfg.busbars || []).find(x => x.id === ed.selBus);
    if (b) {
      const d = b.dev, vert = d.orientation === 'vertical', max = d.modules || 57;
      el.innerHTML = `<div class="info"><b class="mono">${h(d.article)}</b> · ${h(d.manufacturer)}<br>${h(d.name)}<br>${t('Pole')}: ${h(busToks(b).join(' '))}${d.current_a ? ' · ' + num(d.current_a) + ' A' : ''}
        ${d.verified === false ? `<br><span class="badge warn">${t('Maße ungeprüft')}</span> ` + h(d.note || '') : ''}</div>
        <label>${vert ? t('Oberste Reihe') : t('Reihe')}</label><select id="brow">${(vert ? Array.from({ length: rowCount() }, (_, r) => r) : rowIds()).map(r => `<option value="${r}" ${b.row === r ? 'selected' : ''}>${rowName(r)}</option>`).join('')}</select>
        ${vert ? `<label>${t('Seite')}</label><select id="bside">${[['left', t('links')], ['right', t('rechts')]].map(([k, l]) => `<option value="${k}" ${b.side === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`
          : `<div class="two"><div><label>${t('Beginn ab TE')}</label><input type="number" id="bstart" min="0" step="0.5" value="${b.start_te || 0}"></div>
             <div><label>${t('Länge TE (gekürzt)')}</label><input type="number" id="blen" min="1" max="${max}" step="1" value="${b.length_te || max}"></div></div>
             <label>${t('Lage')}</label><select id="bside">${[['top', t('oben (Eingangsklemmen)')], ['bottom', t('unten (Ausgangsklemmen)')]].map(([k, l]) => `<option value="${k}" ${(b.side || 'top') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
             <button class="sm" id="bph" style="margin-top:12px">${t('Außenleiter der LS aus den Stiften übernehmen')}</button>`}
        <div class="row" style="margin-top:14px"><span class="grow"></span><button class="sm danger" id="bdel">${t('Entfernen')}</button></div>`;
      $('#brow').onchange = ev => { b.row = +ev.target.value; save(); };
      $('#bside').onchange = ev => { b.side = ev.target.value; save(); };
      if (!vert) {
        $('#bstart').onchange = ev => { b.start_te = Math.max(0, parseFloat(ev.target.value) || 0); save(); };
        $('#blen').onchange = ev => { b.length_te = Math.min(max, Math.max(1, Math.round(parseFloat(ev.target.value) || max))); save(); };
        $('#bph').onclick = () => { const n = busPhases(b); toast(t('{n} Stromkreise angepasst', { n })); save(); };
      }
      $('#bdel').onclick = () => removeBus(b.id);
      return true;
    }
    ed.selBus = null;
  }
  return false;
}
const hiddenRows = () => ed.cfg.view?.hidden_rows || [];
function toggleRow(r, show) {
  const hs = new Set(hiddenRows());
  if (show ?? hs.has(r)) hs.delete(r); else hs.add(r);
  ed.cfg.view = { ...(ed.cfg.view || {}), hidden_rows: [...hs] };
  if (ed.sel && hs.has(ed.cfg.items.find(i => i.id === ed.sel)?.row)) ed.sel = null;
  save(); drawInspector();
}
function connList() {
  const ws = ed.cfg.wires || [], bs = ed.cfg.busbars || [], hs = hiddenRows();
  return `<h2>${t('Hutschienen anzeigen')}</h2><div class="rowsvis">${rowIds().map(r => `<label class="chk"><input type="checkbox" data-vis="${r}" ${hs.includes(r) ? '' : 'checked'}> ${h(rowName(r))} <span class="sub">(${ed.cfg.items.filter(i => i.row === r).length})</span></label>`).join('')}</div>
    <div class="row" style="margin:4px 0 8px"><button class="sm" id="visall">${t('Alle zeigen')}</button><button class="sm" id="visnone">${t('Alle ausblenden')}</button></div>
    <h2>${t('Verbindungen')}</h2><div class="info">${t('Zwei Anschlusspunkte nacheinander anklicken zieht ein Kabel. Phasenschienen kommen aus der Liste links (Art „Phasenschienen“) und werden an das gewählte Gerät gesetzt. Ein Klick auf Kabel oder Schiene wählt sie aus; Entf löscht.')}</div>
    ${bs.map(b => `<div class="connrow" data-bus="${h(b.id)}"><b>${h(b.dev.article)}</b> · ${h(rowName(b.row))}</div>`).join('')}
    ${ws.map(w => `<div class="connrow" data-wire="${h(w.id)}"><span class="cond c-${h(w.cond || 'x')}">${h(w.cond || '–')}</span> ${h(termLabel(w.a))} → ${h(termLabel(w.b))}${w.mm2 ? ' · ' + num(w.mm2) + ' mm²' : ''}</div>`).join('') || (bs.length ? '' : `<p class="sub">${t('Noch keine Verbindungen.')}</p>`)}`;
}
/* Platzprüfung: vor einer Änderung roomSnapshot(), danach roomCheck(). Wird eine Reihe dadurch (weiter) überbelegt,
   fragt ein Dialog nach; „Abbrechen“ nimmt die Änderung zurück. Speichert und zeichnet in jedem Fall neu. */
const usedAll = () => Object.fromEntries(rowIds().map(r => [r, rowUsed(r)]));
const overRows = () => rowIds().filter(r => rowUsed(r) > rowWidth() + 0.01);
function roomSnapshot(fresh) {
  return { used: fresh ? {} : usedAll(), snap: JSON.stringify({ items: ed.cfg.items, enclosure: ed.cfg.enclosure }), sel: ed.sel };
}
async function roomCheck(before) {
  const bad = rowIds().filter(r => rowUsed(r) > rowWidth() + 0.01 && rowUsed(r) > (before.used[r] ?? 0) + 0.01);
  if (bad.length) {
    const r1 = v => num(Math.round(v / TE * 10) / 10);
    const lines = bad.map(r => `<li>${t('{r}: {u} von {w} TE belegt, {x} TE zu viel', { r: rowName(r), u: r1(rowUsed(r)), w: r1(rowWidth()), x: r1(rowUsed(r) - rowWidth()) })}</li>`).join('');
    save(); // Überbelegung schon in der Ansicht zeigen, während der Dialog offen ist
    const keep = await dialog(t('Platz reicht nicht'), `<div class="warnbox"><b>⚠ ${t('Die Geräte passen nicht auf die Hutschiene.')}</b><ul>${lines}</ul>${t('Im Schrank ist dafür kein Platz. Behalte die Belegung nur, wenn du das bewusst so dokumentieren willst (z. B. Planung oder Bestand mit Mängeln).')}</div>`,
      { ok: t('Trotzdem behalten') });
    if (!keep) {
      const o = JSON.parse(before.snap); ed.cfg.items = o.items; ed.cfg.enclosure = o.enclosure; ed.sel = before.sel;
      toast(t('Änderung zurückgenommen'));
    }
  }
  save(); drawInspector();
}
function drawOverWarn() {
  const el = $('#overwarn'); if (!el) return;
  const bad = overRows();
  el.hidden = !bad.length;
  el.textContent = bad.length ? '⚠ ' + bad.map(rowName).join(', ') + ' ' + t('überbelegt') : '';
}
let saveT = null, saveSeq = 0;
function save(delay = 0) {
  $('#save').textContent = t('speichert …');
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    const seq = ++saveSeq;
    try {
      const r = await api('PUT', '/api/configs/' + ed.id, { name: ed.name, data: ed.cfg, rev: ed.rev });
      ed.rev = r.rev;
      if (seq !== saveSeq) return;
      ed.checks = r.checks; ed.stats = r.stats; drawSvg(r.svg); drawOverWarn();
      // Nicht neu zeichnen, solange im rechten Bereich getippt wird (sonst geht der Cursor verloren)
      const typing = $('#insp').contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (!typing) drawInspector(); else updateTabCounts();
      $('#save').textContent = t('gespeichert');
    } catch (e) {
      $('#save').textContent = t('nicht gespeichert');
      if (e.status === 409) { toast(t('Der Verteiler wurde inzwischen woanders geändert (z. B. von einem KI-Assistenten). Die aktuelle Fassung wird geladen.'), true); viewEditor(ed.id); return; }
      toast(e.message, true);
    }
  }, delay);
}
function drawSvg(svg) {
  const cv = $('#canvas'), st = [cv.scrollLeft, cv.scrollTop];
  cv.innerHTML = svg; applyZoom(); markSel();
  cv.scrollLeft = st[0]; cv.scrollTop = st[1];
}
function applyZoom() {
  const svg = $('#canvas svg'); if (!svg) return;
  const vb = svg.viewBox.baseVal, cv = $('#canvas');
  if (!ed.zoom) ed.zoom = Math.max(0.5, Math.min((cv.clientWidth - 40) / vb.width, 2.2));
  ed.zoom = Math.max(0.3, Math.min(ed.zoom, 8));
  svg.setAttribute('width', vb.width * ed.zoom); svg.setAttribute('height', vb.height * ed.zoom);
}
function markSel() {
  $$('#canvas .item').forEach(g => g.classList.toggle('sel', g.dataset.id === ed.sel));
  $$('#canvas .row').forEach(g => g.classList.toggle('sel', ed.selRow != null && +g.dataset.row === ed.selRow));
  $$('#canvas .pen').forEach(g => g.classList.toggle('sel', g.dataset.pen === ed.selPen));
  $$('#canvas .wire').forEach(g => g.classList.toggle('sel', g.dataset.wire === ed.selWire));
  $$('#canvas .busbar').forEach(g => g.classList.toggle('sel', g.dataset.bus === ed.selBus));
  $$('#canvas .term').forEach(c => c.classList.toggle('pend', c.dataset.term === ed.wireFrom));
}
function svgPoint(ev) {
  const svg = $('#canvas svg'), pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
function wireCanvas() {
  const cv = $('#canvas'); let drag = null;
  cv.onpointerdown = ev => {
    const tm = ev.target.closest('.term');
    if (tm) { connectTerm(tm); return; }
    const rv = ev.target.closest('.rowvis');
    if (rv) { toggleRow(+rv.dataset.row); return; }
    const wi = ev.target.closest('.wire'), bu = ev.target.closest('.busbar');
    if (wi || bu) { ed.selWire = wi ? wi.dataset.wire : null; ed.selBus = bu && !wi ? bu.dataset.bus : null; ed.sel = null; ed.selRow = null; ed.selPen = null; ed.tab = 'dev'; markSel(); drawInspector(); return; }
    ed.selWire = null; ed.selBus = null;
    const g = ev.target.closest('.item');
    const pn = ev.target.closest('.pen');
    if (pn && !g) { ed.selPen = pn.dataset.pen; ed.sel = null; ed.selRow = null; ed.tab = 'dev'; markSel(); drawInspector(); return; }
    ed.selPen = null;
    if (g) { drag = { id: g.dataset.id, g, start: svgPoint(ev), moved: false }; ed.sel = g.dataset.id; ed.selRow = null; ed.tab = 'dev'; markSel(); drawInspector(); cv.setPointerCapture(ev.pointerId); return; }
    // Klickfläche der Reihe oder alles, was zur Reihe gehört (Hutschiene, Teilung, Beschriftung)
    const r = ev.target.closest('.rowhit') || ev.target.closest('.row');
    if (r) { ed.selRow = +r.dataset.row; ed.sel = null; markSel(); drawInspector(); }
  };
  cv.onpointermove = ev => {
    if (!drag) return;
    const p = svgPoint(ev), dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true; drag.g.classList.add('drag'); drag.g.setAttribute('transform', `translate(${dx} ${dy})`);
  };
  cv.onpointerup = ev => {
    if (!drag) return; const d = drag; drag = null;
    if (!d.moved) return;
    const p = svgPoint(ev);
    let row = null;
    for (const r of $$('#canvas .rowhit')) { const x = +r.getAttribute('x'), y = +r.getAttribute('y'), w = +r.getAttribute('width'), hh = +r.getAttribute('height'); if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + hh) row = +r.dataset.row; }
    if (row == null) { d.g.removeAttribute('transform'); d.g.classList.remove('drag'); return; }
    const others = $$(`#canvas .item[data-row="${row}"]`).filter(g => g.dataset.id !== d.id);
    moveItem(d.id, row, others.filter(g => +g.dataset.x + +g.dataset.w / 2 < p.x).length);
  };
}
function moveItem(id, row, k) {
  const before = roomSnapshot();
  const items = ed.cfg.items, it = items.find(i => i.id === id);
  items.splice(items.indexOf(it), 1); it.row = row;
  const inRow = items.filter(i => i.row === row);
  if (k >= inRow.length) items.push(it); else items.splice(items.indexOf(inRow[k]), 0, it);
  roomCheck(before);
}
function shift(id, dir) {
  const it = ed.cfg.items.find(i => i.id === id), inRow = ed.cfg.items.filter(i => i.row === it.row), k = inRow.indexOf(it) + dir;
  if (k < 0 || k >= inRow.length) return; moveItem(id, it.row, k);
}
function removeItem(id) {
  ed.cfg.items = ed.cfg.items.filter(i => i.id !== id);
  ed.cfg.items.forEach(i => { if (i.rcd_id === id) i.rcd_id = ''; });
  ed.cfg.wires = (ed.cfg.wires || []).filter(w => ![w.a, w.b].some(x => x.startsWith('d:' + id + ':')));
  ed.sel = null; save(); drawInspector();
}
function removePen(pos) {
  const e = ed.cfg.enclosure, old = e.pen_blocks ? [...e.pen_blocks] : null;
  e.pen_blocks = (e.pen_blocks || ['top', 'bottom']).filter(k => k !== pos);
  ed.selPen = null; save(); drawInspector();
  toast(t('Klemmenblock entfernt – zurückholen im Reiter „Schrank“ unter „Klemmenblöcke und Hutschienen“.'), false, () => { if (old) e.pen_blocks = old; else delete e.pen_blocks; save(); drawInspector(); });
}
/* Was sitzt oben / in der Mitte / unten: PE/N-Klemmenblock, Hutschiene oder nichts */
function penMode(pos) {
  const e = ed.cfg.enclosure;
  if ((e.pen_rails || []).includes(pos)) return 'rail';
  return (e.pen_blocks || ['top', 'bottom']).includes(pos) ? 'pen' : '';
}
async function setPenMode(pos, mode) {
  const e = ed.cfg.enclosure, ids = RAILS[pos] != null ? Array.from({ length: e.fields || 1 }, (_, f) => RAILS[pos] + f) : [];
  const on = ed.cfg.items.filter(i => ids.includes(i.row));
  if (mode !== 'rail' && on.length && penMode(pos) === 'rail') {
    const ok = await dialog(t('Hutschiene entfernen'), `<div class="warnbox">${t('Auf der Hutschiene sitzen {n} Geräte. Sie werden mit der Schiene entfernt.', { n: on.length })}</div>`, { ok: t('Entfernen') });
    if (!ok) { drawInspector(); return; }
    on.forEach(i => removeItem(i.id));
    ed.cfg.busbars = (ed.cfg.busbars || []).filter(b => !ids.includes(b.row));
  }
  const blocks = new Set(e.pen_blocks || ['top', 'bottom']), rails = new Set(e.pen_rails || []);
  blocks.delete(pos); rails.delete(pos);
  if (mode === 'pen') blocks.add(pos);
  if (mode === 'rail') { rails.add(pos); blocks.add(pos); }
  e.pen_blocks = ['top', 'middle', 'bottom'].filter(k => blocks.has(k) && !rails.has(k));
  e.pen_rails = ['top', 'bottom'].filter(k => rails.has(k));
  if (mode === 'rail') { ed.selRow = RAILS[pos]; ed.sel = null; toast(t('Hutschiene eingesetzt – ein Klick auf ein Gerät links setzt es dort ein.')); }
  save(); drawInspector();
}
document.addEventListener('keydown', ev => {
  if (!location.hash.startsWith('#/c/') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || $('#dlg').open) return;
  if (ev.key === 'Escape' && ed.wireFrom) { ed.wireFrom = null; markSel(); return; }
  if (ed.selWire && (ev.key === 'Delete' || ev.key === 'Backspace')) { removeWire(ed.selWire); ev.preventDefault(); return; }
  if (ed.selBus && (ev.key === 'Delete' || ev.key === 'Backspace')) { removeBus(ed.selBus); ev.preventDefault(); return; }
  if (ed.selPen && (ev.key === 'Delete' || ev.key === 'Backspace')) { removePen(ed.selPen); ev.preventDefault(); return; }
  if (!ed.sel) return;
  if (ev.key === 'Delete' || ev.key === 'Backspace') { removeItem(ed.sel); ev.preventDefault(); }
  if (ev.key === 'ArrowLeft') { shift(ed.sel, -1); ev.preventDefault(); }
  if (ev.key === 'ArrowRight') { shift(ed.sel, 1); ev.preventDefault(); }
});
function updateTabCounts() {
  const open = ed.checks.filter(c => !c.ignored && c.level !== 'info').length;
  $$('.tabs button').forEach(b => { b.classList.toggle('on', b.dataset.tab === ed.tab); if (b.dataset.tab === 'chk') b.innerHTML = t('Prüfung') + (open ? ` <span class="badge ${ed.checks.some(c => !c.ignored && c.level === 'error') ? 'err' : 'warn'}">${open}</span>` : ' <span class="badge ok">✓</span>'); });
}
const MARKS = { red: '#ff1744', yellow: '#ffea00', magenta: '#ff00e5', cyan: '#00e5ff' };
const LCOLS = { yellow: '#fff176', orange: '#ffb74d', red: '#e53935', pink: '#f48fb1', purple: '#8e44ad', blue: '#1e88e5', lightblue: '#90caf9', cyan: '#4dd0e1', green: '#43a047', lime: '#dce775', brown: '#8d6e63', grey: '#cfd8dc', white: '#ffffff' };
const isHex = c => /^#[0-9a-f]{6}$/i.test(c || '');
const swatches = (attr, map, cur, custom) => `<div class="sw"><button type="button" class="swb none ${!cur ? 'on' : ''}" ${attr}="" title="${t(custom ? 'keine (Farbregel gilt)' : 'keine')}">×</button>${Object.entries(map).map(([k, c]) => `<button type="button" class="swb ${cur === k ? 'on' : ''}" ${attr}="${k}" style="background:${c}" title="${k}"></button>`).join('')}${custom ? `<label class="swb pick ${isHex(cur) ? 'on' : ''}" title="${t('eigene Farbe')}" style="${isHex(cur) ? 'background:' + cur : ''}"><input type="color" ${attr}-custom value="${isHex(cur) ? cur : '#7e57c2'}"></label>` : ''}</div>`;
function autoPhase(it) {
  const rc = ed.cfg.items.find(i => i.id === it.rcd_id);
  if (!rc || (rc.dev.poles || 2) < 3 || rc.auto_phase === false) return;
  if ((it.dev.poles || 1) >= 3) { it.phase = 'L1-L3'; return; }
  const n = ed.cfg.items.filter(i => i !== it && i.rcd_id === rc.id && (i.dev.poles || 1) < 3).length;
  it.phase = ['L1', 'L2', 'L3'][n % 3];
}
const FN = ['Steckdosen', 'Licht', 'Herd', 'Backofen', 'Geschirrspüler', 'Waschmaschine', 'Trockner', 'Kühlschrank', 'Heizung', 'Wärmepumpe', 'Wallbox', 'Rollläden', 'Netzwerk', 'Reserve'];
function drawInspector() {
  updateTabCounts();
  const el = $('#insp'), cfg = ed.cfg;
  if (ed.tab === 'dev') {
    if (connInspector(el)) return;
    const it = cfg.items.find(i => i.id === ed.sel);
    if (!it && ed.selPen) {
      const nm = { top: t('oben'), middle: t('Mitte'), bottom: t('unten') }[ed.selPen];
      el.innerHTML = `<div class="info"><b>${t('PE/N-Klemmenblock')} (${nm})</b><br>${t('Mit der Entf-Taste oder dem Knopf wird der Block aus diesem Schrank entfernt. Im Reiter „Schrank“ lässt er sich wieder einschalten.')}</div><div class="row"><button class="danger" id="pendel">${t('Entfernen')}</button>${ed.selPen !== 'middle' ? `<button id="penrail">${t('Durch Hutschiene ersetzen')}</button>` : ''}</div>`;
      $('#pendel').onclick = () => removePen(ed.selPen);
      if ($('#penrail')) $('#penrail').onclick = () => { const p = ed.selPen; ed.selPen = null; setPenMode(p, 'rail'); };
      return;
    }
    if (!it) {
      el.innerHTML = ed.selRow != null
        ? `<div class="info">${t('<b>{r}</b> ist als Ziel gewählt ({u} von {w} TE belegt). Ein Klick auf ein Gerät im Katalog links setzt es hier ein.', { r: h(rowName(ed.selRow)), u: num(Math.round(rowUsed(ed.selRow) / TE * 10) / 10), w: rowWidth() / TE })}</div>`
        : `<div class="info">${t('Klicke links auf ein Gerät, um es einzusetzen. Mit einem Klick auf eine Hutschiene legst du die Zielreihe fest. Geräte lassen sich mit der Maus verschieben, auch zwischen Reihen.')}</div>`;
      if (cfg.view?.connections) {
        el.innerHTML += connList();
        $$('[data-vis]', el).forEach(c => c.onchange = () => toggleRow(+c.dataset.vis, c.checked));
        $('#visall', el).onclick = () => { ed.cfg.view = { ...ed.cfg.view, hidden_rows: [] }; save(); drawInspector(); };
        $('#visnone', el).onclick = () => { ed.cfg.view = { ...ed.cfg.view, hidden_rows: rowIds() }; ed.sel = null; save(); drawInspector(); };
        $$('.connrow', el).forEach(r => r.onclick = () => { ed.selWire = r.dataset.wire || null; ed.selBus = r.dataset.bus || null; markSel(); drawInspector(); });
      }
      return;
    }
    const d = it.dev, prot = ['ls', 'rcbo', 'afdd'].includes(d.category), rcds = cfg.items.filter(i => i.dev.category === 'rcd');
    el.innerHTML = `<div class="info"><b class="mono">${h(d.article)}</b> · ${h(d.manufacturer)}<br>${h(d.name)}<br>${teStr(d.width_mm)} · ${d.width_mm} × ${d.height_mm} mm
      ${d.verified === false ? `<br><span class="badge warn">${t('Maße ungeprüft')}</span> ` + h(d.note || t('bitte mit Datenblatt abgleichen')) : (d.note ? '<br>' + h(d.note) : '')}</div>
      ${d.variants?.length ? `<label>${t('Farbe')}</label><select id="ivar">${d.variants.map((v, i) => `<option value="${i}" ${v.article === d.article ? 'selected' : ''}>${h(t(v.label))} · ${h(v.article)}</option>`).join('')}</select>` : ''}
      ${d.block === 'ptfix' ? `<button class="sm" id="iptx" style="margin-top:10px">${it.group ? t('PTFIX-Baugruppe bearbeiten') : t('Im PTFIX-Konfigurator bearbeiten')}</button>` : ''}
      ${d.category === 'terminal' ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="ibridge" ${it.bridge ? 'checked' : ''}> ${t('Mit Steckbrücke zum rechten Nachbarn verbunden')}</label>` : ''}
      <label>${t('Kennzeichnung')}</label><input data-f="tag" value="${h(it.tag)}" placeholder="${t('z. B. F3')}">
      <label>${t('Funktion')}</label><input data-f="function" value="${h(it.function)}" placeholder="${t('z. B. Steckdosen')}" list="fnlist">
      <datalist id="fnlist">${FN.map(x => `<option>${h(t(x))}</option>`).join('')}</datalist>
      <label>${t('Raum')}</label><input data-f="room" value="${h(it.room)}" placeholder="${t('z. B. Küche')}" list="rmlist">
      <datalist id="rmlist">${[...new Set(cfg.items.map(i => i.room).filter(Boolean))].map(x => `<option>${h(x)}</option>`).join('')}</datalist>
      ${prot || d.category === 'rcd' ? `<div class="two"><div><label>${t('Außenleiter')}</label><select data-f="phase">${['', 'L1', 'L2', 'L3', 'L1-L3'].map(p => `<option value="${p}" ${it.phase === p ? 'selected' : ''}>${p || '–'}</option>`).join('')}</select></div>
      ${prot ? `<div><label>${t('Zugeordneter FI')}</label><select data-f="rcd_id"><option value="">${t('– keiner –')}</option>${rcds.map(r => `<option value="${r.id}" ${it.rcd_id === r.id ? 'selected' : ''}>${h(r.tag || r.dev.article)} (${r.dev.current_a} A)</option>`).join('')}</select></div>` : '<div></div>'}</div>` : ''}
      ${prot ? `<label>${t('Angeschlossene Leiter am Abgang')}</label><select data-f="wires"><option value="1" ${it.wires !== '2' ? 'selected' : ''}>${t('1 Leiter (Standard)')}</option><option value="2" ${it.wires === '2' ? 'selected' : ''}>${t('2 Leiter – mit Markierung „2×“')}</option></select>` : ''}
      ${d.category === 'rcd' && (d.poles || 2) >= 3 ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="autoph" ${it.auto_phase !== false ? 'checked' : ''}> ${t('Nachfolgende Sicherungen automatisch auf L1, L2, L3 verteilen')}</label>` : ''}
      <label>${t('Markierung (Signalfarbe)')}</label>${swatches('data-mark', MARKS, it.mark)}
      <label>${t('Farbe der Beschriftung')}</label>${swatches('data-lcol', LCOLS, it.label_color, true)}
      <div class="sub" style="margin:4px 0 0;font-size:12px">${t('Ohne eigene Farbe gilt die Farbregel zur Funktion (einstellbar unter „Etiketten“). Weiß übersteuert die Regel.')}</div>
      <label>${t('Notiz')}</label><textarea data-f="note" rows="2">${h(it.note)}</textarea>
      <div class="two"><div><label>${t('Breite mm')}</label><input type="number" step="0.1" min="1" data-d="width_mm" value="${d.width_mm}"></div><div><label>${t('Höhe mm')}</label><input type="number" step="0.1" min="1" data-d="height_mm" value="${d.height_mm}"></div></div>
      <div class="row" style="margin-top:14px"><button class="sm" id="il" title="${t('nach links')}">←</button><button class="sm" id="ir" title="${t('nach rechts')}">→</button><button class="sm" id="idup">${t('Duplizieren')}</button><span class="grow"></span><button class="sm danger" id="idel">${t('Entfernen')}</button></div>`;
    $$('[data-f]', el).forEach(i => i.oninput = () => { it[i.dataset.f] = i.value; save(i.tagName === 'SELECT' ? 0 : 350); });
    $$('[data-d]', el).forEach(i => i.onchange = () => { const v = parseFloat(i.value); if (v > 0) { const before = roomSnapshot(); d[i.dataset.d] = v; roomCheck(before); } });
    $$('[data-mark]', el).forEach(b => b.onclick = () => { it.mark = b.dataset.mark; save(); drawInspector(); });
    $$('[data-lcol]', el).forEach(b => b.onclick = () => { it.label_color = b.dataset.lcol; save(); drawInspector(); });
    $$('[data-lcol-custom]', el).forEach(i => i.onchange = () => { it.label_color = i.value; save(); drawInspector(); });
    if ($('#autoph')) $('#autoph').onchange = ev => {
      it.auto_phase = ev.target.checked;
      if (ev.target.checked) cfg.items.filter(i => i.rcd_id === it.id && !i.phase).forEach(autoPhase);
      save();
    };
    if ($('#ivar')) $('#ivar').onchange = ev => { const v = d.variants[+ev.target.value]; d.color = v.color; d.article = v.article; save(); drawInspector(); };
    if ($('#iptx')) $('#iptx').onclick = () => ptfixDialog(it.group ? cfg.items.filter(i => i.group === it.group) : [it]);
    if ($('#ibridge')) $('#ibridge').onchange = ev => { it.bridge = ev.target.checked; save(); };
    $('#il').onclick = () => shift(it.id, -1); $('#ir').onclick = () => shift(it.id, 1);
    $('#idel').onclick = () => removeItem(it.id);
    $('#idup').onclick = () => {
      const c = JSON.parse(JSON.stringify(it)); c.id = Math.random().toString(36).slice(2, 12); c.tag = nextTag(d.category); c.function = ''; c.room = ''; c.mark = ''; delete c.group; delete c.end_clamps;
      if (c.rcd_id && c.phase) autoPhase(c);
      const before = roomSnapshot();
      cfg.items.splice(cfg.items.indexOf(it) + 1, 0, c); ed.sel = c.id; roomCheck(before);
    };
  } else if (ed.tab === 'chk') {
    const lvl = { error: t('Fehler'), warn: t('Warnung'), info: t('Hinweis') };
    el.innerHTML = `<label class="chk"><input type="checkbox" id="norm" ${cfg.norm_checks ? 'checked' : ''}> ${t('Normhinweise anzeigen (DIN / VDE)')}</label>
      <div class="info">${t('Hinweise blockieren nichts. Wer bewusst abweicht, hakt den Punkt ab; er erscheint dann im Ausdruck als „bewusst abgewichen“. Die Prüfung ersetzt keine Abnahme durch eine Elektrofachkraft.')}</div>
      ${ed.checks.map(c => `<div class="chkitem ${c.level} ${c.ignored ? 'ign' : ''}" data-items="${h(c.items.join(','))}">${h(c.text)}
        <div class="n"><span>${lvl[c.level]}${c.norm ? ' · ' + h(c.norm) : ''}</span>${c.level === 'error' && /^(overflow|meter)/.test(c.id) ? '' : `<label class="chk" style="font-size:12px;margin:0"><input type="checkbox" data-ign="${h(c.id)}" ${c.ignored ? 'checked' : ''}> ${t('abweichen')}</label>`}</div></div>`).join('') || `<p>${t('Keine Hinweise.')}</p>`}`;
    $('#norm').onchange = e => { cfg.norm_checks = e.target.checked; save(); };
    $$('[data-ign]', el).forEach(c => c.onchange = () => { const s = new Set(cfg.ignored); c.checked ? s.add(c.dataset.ign) : s.delete(c.dataset.ign); cfg.ignored = [...s]; save(); });
    $$('.chkitem', el).forEach(d => {
      const ids = d.dataset.items.split(',');
      d.onmouseenter = () => $$('#canvas .item').forEach(g => g.classList.toggle('hl', ids.includes(g.dataset.id)));
      d.onmouseleave = () => $$('#canvas .item.hl').forEach(g => g.classList.remove('hl'));
    });
  } else {
    const e = cfg.enclosure, s = ed.stats;
    el.innerHTML = `<div class="info"><b class="mono">${h(e.article)}</b> · ${h(e.manufacturer)} ${h(e.series || '')}<br>${h(e.name)}<br>${e.height_mm} × ${e.width_mm}${e.depth_mm ? ' × ' + e.depth_mm : ''} mm (${t('H × B × T')})<br>${e.fields > 1 ? t('{n} Felder', { n: e.fields }) + ', ' : ''}${t('{r} Reihen à {t} TE, Reihenabstand {p} mm', { r: e.rows, t: e.te_per_row, p: e.row_pitch_mm })}${e.note ? '<br>' + h(e.note) : ''}</div>
      <div class="info">${t('<b>{u} von {t} TE</b> belegt, {f} TE frei', { u: num(s.used_te), t: num(s.total_te), f: num(s.free_te) })}</div>
      <div class="row"><button id="chg">${t('Schrank wechseln')}</button><button id="xfer">${t('Bestückung übernehmen …')}</button></div>
      <label>${t('Ort')}</label><input id="loc" value="${h(cfg.location || '')}" placeholder="${t('z. B. Keller')}">
      <label>${t('Notizen (erscheinen im Ausdruck)')}</label><textarea id="notes" rows="4">${h(cfg.notes || '')}</textarea>
      <label class="chk" style="margin-top:12px"><input type="checkbox" id="cover" ${cfg.view?.cover ? 'checked' : ''}> ${t('Abdeckung mit Beschriftungsfeld anzeigen')}</label>
      <label>${t('Schriftgröße der Beschriftung (Ansicht und PDF)')}</label><select id="lscale">${[[1, '100 %'], [1.3, '130 %'], [1.6, '160 %'], [2, '200 %']].map(([v, l]) => `<option value="${v}" ${(+cfg.view?.label_scale || 1.3) === v ? 'selected' : ''}>${l}${v === 1.3 ? ' (' + t('Standard') + ')' : ''}</option>`).join('')}</select>
      <h2>${t('Zuleitung')}</h2>
      ${cfg.feed?.phases ? `<div class="info">${h(feedSummary(cfg.feed))}</div><div class="row"><button class="sm" id="feedbtn">${t('Zuleitung bearbeiten')}</button></div>`
        : `<div class="info">${t('Noch keine Zuleitung angegeben.')}</div><button class="sm" id="feedbtn">+ ${t('Zuleitung hinzufügen')}</button>`}
      <h2>${t('Klemmenblöcke und Hutschienen')}</h2>
      <div class="two">${[['top', t('oben')], ['middle', t('Mitte (seitlich)')], ['bottom', t('unten')]].map(([k, l]) => `<div><label>${l}</label><select data-penmode="${k}">${[['pen', t('PE/N-Klemmenblock')], ...(k === 'middle' ? [] : [['rail', t('Hutschiene (z. B. für PTFIX)')]]), ['', t('nichts')]].map(([v, lb]) => `<option value="${v}" ${penMode(k) === v ? 'selected' : ''}>${lb}</option>`).join('')}</select></div>`).join('')}</div>
      <h2>${t('Als Datei')}</h2><div class="row"><a class="btn sm" href="/api/configs/${ed.id}/svg" target="_blank">${t('SVG-Bild')}</a><a class="btn sm" href="/api/configs/${ed.id}/json">JSON</a>
        <a class="btn sm" href="${q(`/api/configs/${ed.id}/pdf?download=1`)}">${t('PDF speichern')}</a></div>`;
    $('#loc').oninput = ev => { cfg.location = ev.target.value; save(400); };
    $('#notes').oninput = ev => { cfg.notes = ev.target.value; save(400); };
    $('#cover').onchange = ev => { cfg.view = { ...(cfg.view || {}), cover: ev.target.checked }; save(); };
    $('#lscale').onchange = ev => { cfg.view = { ...(cfg.view || {}), label_scale: +ev.target.value }; save(); };
    $('#feedbtn').onclick = feedDialog;
    $$('[data-penmode]', el).forEach(c => c.onchange = () => setPenMode(c.dataset.penmode, c.value));
    $('#xfer').onclick = transferDialog;
    $('#chg').onclick = async () => {
      const encs = (await catalog()).filter(x => x.kind === 'enclosure');
      const before = roomSnapshot(true);
      const ok = await dialog(t('Schrank wechseln'), enclosurePicker(encs) + `<div class="info">${t('Die Bestückung bleibt erhalten. Geräte aus Reihen, die es im neuen Schrank nicht gibt, wandern in die letzte Reihe.')}</div>`, {
        ok: t('Übernehmen'), onOpen: f => wirePicker(f, encs), onOk: f => {
          const n = encs.find(x => x.id == fd(f).enclosure_id); if (!n) throw new Error(t('Bitte einen Schrank auswählen'));
          const { id, kind, custom, ...enc } = n; cfg.enclosure = enc;
          const max = enc.rows * (enc.fields || 1) - 1; cfg.items.forEach(i => { if (i.row > max) i.row = max; });
        }
      });
      if (ok) { ed.zoom = null; roomCheck(before); }
    };
  }
}

/* ---------------------------------------------------------------- Etiketten */
function pdfDialog() {
  let o = { overview: true, detail: true, list: true, notes: true };
  try { o = { ...o, ...JSON.parse(localStorage.getItem('vs_pdf') || '{}') }; } catch (e) { }
  const cb = (k, l) => `<label class="chk"><input type="checkbox" name="${k}" ${o[k] ? 'checked' : ''}> ${l}</label>`;
  dialog(t('Drucken / PDF'), `<p class="sub" style="margin:10px 0 4px">${t('Was soll das PDF enthalten?')}</p>
    ${cb('overview', t('Gesamtansicht des Schranks'))}${cb('detail', t('Detailseiten (Reihen vergrößert)'))}${cb('list', t('Stromkreis- und Geräteliste'))}${cb('notes', t('Hinweise aus der Prüfung und Notizen'))}
    <div class="row" style="margin-top:14px"><button type="submit" class="pri" name="go" value="open">${t('PDF öffnen')}</button><button type="submit" name="go" value="save">${t('PDF speichern')}</button></div>`, {
    ok: '', onOpen: f => $$('[name=go]', f).forEach(b => b.onclick = () => { f.dataset.go = b.value; }),
    onOk: f => {
      const v = fd(f), parts = ['overview', 'detail', 'list'].filter(k => v[k]);
      if (!parts.length) throw new Error(t('Bitte mindestens eine Ansicht auswählen'));
      localStorage.setItem('vs_pdf', JSON.stringify({ overview: !!v.overview, detail: !!v.detail, list: !!v.list, notes: !!v.notes }));
      const url = q(`/api/configs/${ed.id}/pdf?parts=${parts.join(',')}&notes=${v.notes ? 1 : 0}`);
      if (f.dataset.go === 'save') location.href = url + '&download=1'; else window.open(url, '_blank');
    }
  });
}
async function transferDialog() {
  const profs = (await api('GET', '/api/profiles')).filter(p => p.open);
  const groups = [];
  for (const p of profs) { const r = await api('GET', `/api/profiles/${p.id}/configs`); groups.push([p.name, r.configs.filter(c => c.id !== ed.id)]); }
  if (!groups.some(g => g[1].length)) { toast(t('Es gibt keine andere Konfiguration, aus der übernommen werden könnte.'), true); return; }
  let src = null;
  const rows = rowCount(), before = roomSnapshot();
  const ok = await dialog(t('Bestückung aus anderer Konfiguration übernehmen'), `<label>${t('Quelle')}</label><select name="src"><option value="">${t('– bitte wählen –')}</option>${groups.map(([n, cs]) => cs.length ? `<optgroup label="${h(n)}">${cs.map(c => `<option value="${c.id}">${h(c.name)} (${h(c.enclosure)})</option>`).join('')}</optgroup>` : '').join('')}</select>
    <label>${t('Reihen der Quelle')}</label><div id="xrows" class="info">${t('Zuerst die Quelle wählen.')}</div>
    <div class="two"><div><label>${t('Ziel')}</label><select name="target"><option value="same">${t('gleiche Reihennummer')}</option>${Array.from({ length: rows }, (_, i) => `<option value="${i}">${t('ab Reihe {n}', { n: i + 1 })}</option>`).join('')}</select></div>
    <div><label>${t('Vorhandene Geräte in den Zielreihen')}</label><select name="mode"><option value="replace">${t('ersetzen')}</option><option value="append">${t('behalten, dahinter anfügen')}</option></select></div></div>
    <div class="info">${t('Übernommen werden Geräte mit Beschriftung, Außenleiter, FI-Zuordnung, Farben und Markierungen. Reihen, die es in diesem Schrank nicht gibt, werden ausgelassen.')}</div>`, {
    ok: t('Übernehmen'), wide: true,
    onOpen: f => {
      $('[name=src]', f).onchange = async ev => {
        src = ev.target.value ? await api('GET', '/api/configs/' + ev.target.value) : null;
        if (!src) { $('#xrows', f).innerHTML = t('Zuerst die Quelle wählen.'); return; }
        const used = [...new Set(src.data.items.map(i => i.row))].sort((a, b) => a - b);
        $('#xrows', f).innerHTML = used.length ? `<label class="chk"><input type="checkbox" id="xall" checked> <b>${t('alle Reihen')}</b></label>` + used.map(r => `<label class="chk"><input type="checkbox" name="row_${r}" checked> ${t('Reihe {n}', { n: r + 1 })} · ${t('{n} Geräte', { n: src.data.items.filter(i => i.row === r).length })}</label>`).join('') : t('Die Quelle enthält keine Geräte.');
        if ($('#xall', f)) $('#xall', f).onchange = e2 => $$('[name^=row_]', f).forEach(c => c.checked = e2.target.checked);
      };
    },
    onOk: f => {
      const v = fd(f);
      if (!src) throw new Error(t('Bitte eine Quelle wählen'));
      const pick = [...new Set(src.data.items.map(i => i.row))].sort((a, b) => a - b).filter(r => v['row_' + r]);
      if (!pick.length) throw new Error(t('Bitte mindestens eine Reihe auswählen'));
      const map = new Map(pick.map((r, k) => [r, v.target === 'same' ? r : +v.target + k]));
      const targets = [...map.values()].filter(r => r < rows);
      if (v.mode === 'replace') {
        const gone = new Set(ed.cfg.items.filter(i => targets.includes(i.row)).map(i => i.id));
        ed.cfg.items = ed.cfg.items.filter(i => !gone.has(i.id));
        ed.cfg.items.forEach(i => { if (gone.has(i.rcd_id)) i.rcd_id = ''; });
      }
      const ids = new Map(); const fresh = [];
      for (const it of src.data.items) {
        const tr = map.get(it.row); if (tr == null || tr >= rows) continue;
        const c = JSON.parse(JSON.stringify(it)); c.id = Math.random().toString(36).slice(2, 12); c.row = tr; ids.set(it.id, c.id); fresh.push(c);
      }
      fresh.forEach(c => { c.rcd_id = ids.get(c.rcd_id) || ''; });
      ed.cfg.items.push(...fresh);
      return { n: fresh.length, skipped: pick.length - targets.length };
    }
  });
  if (ok) { ed.sel = null; toast(t('{n} Geräte übernommen', { n: ok.n }) + (ok.skipped ? ' · ' + t('{n} Reihen ausgelassen', { n: ok.skipped }) : '')); roomCheck(before); }
}
async function labelDialog() {
  const first = await api('GET', `/api/configs/${ed.id}/labels`);
  const o = first.options;
  const chk = (k, label) => `<label class="chk"><input type="checkbox" name="${k}" ${o[k] ? 'checked' : ''}> ${label}</label>`;
  const sel = (k, opts) => `<select name="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(o[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  await dialog(t('Etiketten / Beschriftungsstreifen'), `<div class="lblgrid"><div>
      <label>${t('Vorlage')}</label>${sel('style', [['strip', t('Beschriftungsstreifen (durchgehend je Reihe)')], ['window', t('Hager Fenster-Etiketten (einzeln je Gerät)')]])}
      <div class="two" id="winopts"><div><label>${t('Etikettbreite je TE mm')}</label><input type="number" name="win_w" min="5" max="20" step="0.5" value="${o.win_w}"></div>
      <div><label>${t('Etiketthöhe 1 TE mm')}</label><input type="number" name="win_h" min="3" max="40" step="0.5" value="${o.win_h}"></div>
      <div><label>${t('Etiketthöhe ab 2 TE (FI) mm')}</label><input type="number" name="win_h2" min="3" max="40" step="0.5" value="${o.win_h2}"></div></div>
      <div class="info" id="wininfo">${t('Für das Beschriftungsfenster der Hager-LS und -FI. Hager nennt für LS-Etiketten 15 × 5 mm (MZ176); das passt für die Kennzeichnung (z. B. F12). Bei FI und anderen breiteren Geräten reicht das Etikett über alle Module, dort passt auch die Funktion. Die Maße sind Startwerte: bitte an einem Gerät nachmessen und hier anpassen. Die Farben nach Funktion bleiben erhalten.')}</div>
      <div class="two"><div><label>${t('Modulbreite (1 TE)')}</label>${sel('module', [[17.5, '17,5 mm'], [17.8, '17,8 mm'], [18, '18 mm'], [18.5, '18,5 mm']])}</div>
      <div><label>${t('Höhe mm')}</label><input type="number" name="height" min="6" max="80" step="0.5" value="${o.height}"></div>
      <div><label>${t('Schriftgröße mm')}</label><input type="number" name="font" min="1.5" max="8" step="0.1" value="${o.font}"></div>
      <div><label>${t('Ausrichtung')}</label>${sel('orient', [['auto', t('automatisch')], ['vertical', t('hochkant')], ['horizontal', t('waagerecht')]])}</div>
      <div><label>${t('Schnittrahmen')}</label>${sel('frame', [['solid', t('Linie')], ['dashed', t('gestrichelt')], ['thick', t('dick')], ['none', t('ohne')]])}</div>
      <div><label>${t('Abstand der Streifen mm')}</label><input type="number" name="gap" min="0" max="30" step="1" value="${o.gap}"></div></div>
      <h2>${t('Inhalt')}</h2>${chk('tag', t('Kennzeichnung'))}${chk('function', t('Funktion'))}${chk('room', t('Raum'))}${chk('rating', t('Nennstrom (z. B. B16)'))}${chk('phase', t('Außenleiter als Farbbalken'))}${chk('bold_tag', t('Kennzeichnung fett'))}${chk('upper', t('Großbuchstaben'))}${chk('terminals', t('Auch Klemmen beschriften'))}
      <h2>${t('Farben nach Funktion')}</h2>${chk('colors', t('Etiketten farbig drucken'))}
      <div id="lrules"></div>
      <div class="row" style="margin-top:6px"><button type="button" class="sm" id="lradd">${t('+ Farbregel')}</button><button type="button" class="sm" id="lrdef">${t('Beispielregeln')}</button></div>
      <div class="info">${t('Enthält die Funktion eines Geräts eines der Stichwörter (durch Komma getrennt), bekommt sein Etikett diese Farbe, z. B. Rollläden grün, Steckdosen blau. Eine am Gerät gewählte Farbe hat Vorrang. Die Regeln gelten für alle Konfigurationen und auch für die Ansicht und den Ausdruck.')}</div>
      <div class="info">${t('Ein Streifen je belegter Reihe, Zellen so breit wie die Geräte. Mit 100 % drucken (nicht „an Seite anpassen“), am besten auf selbstklebendes A4-Papier. Der 100-mm-Balken auf dem Ausdruck dient zur Kontrolle.')}</div>
    </div><div><div class="lblprev" id="lprev"></div><div class="row" style="margin-top:8px"><span class="pager" id="lpager" hidden><button type="button" class="sm" id="lpp" title="${t('vorherige Seite')}">‹</button><span id="lpages"></span><button type="button" class="sm" id="lpn" title="${t('nächste Seite')}">›</button><label class="chk" style="margin:0"><input type="checkbox" id="lpall"> ${t('alle Seiten')}</label></span><span class="grow"></span><a class="btn pri" id="lpdf" target="_blank">${t('PDF öffnen (1:1)')}</a></div></div></div>`, {
    ok: '', wide: true, onOpen: f => {
      const read = () => { const v = {}; $$('input,select', f).forEach(i => { if (i.name) v[i.name] = i.type === 'checkbox' ? i.checked : i.value; }); return v; };
      // Vorschau: eine Seite mit Blättern, oder alle Seiten untereinander
      let pages = [], page = 0;
      const show = () => {
        page = Math.max(0, Math.min(page, pages.length - 1));
        const all = $('#lpall', f).checked;
        $('#lprev', f).innerHTML = all ? pages.map((pg, i) => `<div class="lpage"><small>${t('Seite {a} von {b}', { a: i + 1, b: pages.length })}</small>${pg}</div>`).join('') : (pages[page] || '');
        $('#lprev', f).classList.toggle('all', all);
        $('#lpager', f).hidden = pages.length < 2;
        $('#lpages', f).textContent = all ? t('{n} Seiten', { n: pages.length }) : t('Seite {a} von {b}', { a: page + 1, b: pages.length });
        $('#lpp', f).disabled = all || page === 0; $('#lpn', f).disabled = all || page >= pages.length - 1;
      };
      $('#lpp', f).onclick = () => { page--; show(); };
      $('#lpn', f).onclick = () => { page++; show(); };
      const upd = async persist => {
        const v = read(), qs = new URLSearchParams(Object.entries(v).map(([k, x]) => [k, String(x)])).toString();
        $('#lpdf', f).href = q(`/api/configs/${ed.id}/labels?format=pdf&${qs}`);
        const r = await api('GET', `/api/configs/${ed.id}/labels?${qs}`);
        pages = r.pages; show();
        if (persist) { ed.cfg.labels = r.options; save(); }
      };
      const winUi = () => { const w = $('[name=style]', f).value === 'window'; $('#winopts', f).hidden = !w; $('#wininfo', f).hidden = !w; $('[name=height]', f).closest('div').hidden = w; };
      $$('input,select', f).forEach(i => i.onchange = () => upd(true).catch(e => toast(e.message, true)));
      $('[name=style]', f).onchange = ev => {
        // Vorlage gewählt: passende Werte eintragen (Farben bleiben wie eingestellt)
        const pre = ev.target.value === 'window'
          ? { module: '17.5', win_w: 15, win_h: 5, win_h2: 5, font: 3, orient: 'horizontal', tag: true, function: false, room: false, rating: false, phase: false, frame: 'solid', gap: 4 }
          : { height: 25, font: 3, orient: 'auto', tag: true, function: true, room: true, phase: true, gap: 6 };
        for (const [k, v] of Object.entries(pre)) { const i = $(`[name=${k}]`, f); if (!i) continue; if (i.type === 'checkbox') i.checked = v; else i.value = v; }
        winUi(); upd(true).catch(e => toast(e.message, true));
      };
      winUi();
      $('#lpall', f).onchange = () => show(); // nur Ansicht, löst kein Speichern aus
      // Farbregeln: werden global gespeichert, danach Vorschau und Editor-Ansicht neu laden
      let rules = [], defaults = [];
      const drawRules = () => {
        $('#lrules', f).innerHTML = rules.map((r, i) => `<div class="lrule" data-i="${i}"><input type="color" data-rc value="${h(r.color)}" aria-label="${t('Farbe')}"><input data-rm value="${h(r.match)}" placeholder="${t('z. B. Rollladen, Jalousie')}" aria-label="${t('Stichwörter')}"><button type="button" class="sm" data-rx title="${t('Entfernen')}">×</button></div>`).join('') || `<p class="sub" style="margin:4px 0">${t('Keine Farbregeln.')}</p>`;
        $$('.lrule', f).forEach(row => {
          const i = +row.dataset.i;
          $('[data-rc]', row).onchange = ev => { ev.stopPropagation(); rules[i].color = ev.target.value; storeRules(); };
          $('[data-rm]', row).onchange = ev => { ev.stopPropagation(); rules[i].match = ev.target.value; storeRules(); };
          $('[data-rx]', row).onclick = () => { rules.splice(i, 1); drawRules(); storeRules(); };
        });
      };
      const storeRules = async () => {
        try { rules = (await api('PUT', '/api/label-rules', { rules: rules.filter(r => r.match.trim()) })).rules.concat(rules.filter(r => !r.match.trim())); await upd(false); save(); }
        catch (e) { toast(e.message, true); }
      };
      $('#lradd', f).onclick = () => { rules.push({ match: '', color: '#43a047' }); drawRules(); $('.lrule:last-child [data-rm]', f).focus(); };
      $('#lrdef', f).onclick = () => { const have = new Set(rules.map(r => r.match)); rules.push(...defaults.filter(d => !have.has(d.match)).map(d => ({ ...d }))); drawRules(); storeRules(); };
      api('GET', '/api/label-rules').then(r => { rules = r.rules; defaults = r.defaults; drawRules(); });
      upd(false);
    }
  });
}

/* ---------------------------------------------------------------- Katalog */
async function viewCatalog(kind = 'device') {
  crumbs([[t('Katalog')]]);
  const all = await catalog(true), list = all.filter(x => x.kind === kind);
  const mans = [...new Set(list.map(x => x.manufacturer))];
  app.innerHTML = `<div class="page"><div class="row"><h1>${t('Katalog')}</h1><span class="grow"></span>
      <button id="cbme">${t('BMEcat / ETIM importieren')}</button><button id="ccsv">${t('CSV importieren')}</button><input type="file" id="ccsvf" accept=".csv,text/csv" hidden>
      <a class="btn" href="/api/catalog/export.csv?kind=${kind}">${t('CSV exportieren')}</a><button class="pri" id="cnew">${t('+ Eigener Eintrag')}</button></div>
    <p class="sub">${t('Startkatalog mit Maßen. Herstellerbilder kannst du je Artikel hochladen oder per Bildadresse laden; ohne Bild wird maßstäblich gezeichnet.')}
      <a href="/api/catalog/export.csv?template=1">${t('CSV-Vorlage herunterladen')}</a></p>
    <div class="row" style="margin-bottom:12px"><button data-k="device" class="${kind === 'device' ? 'pri' : ''}">${t('Geräte und Klemmen')}</button><button data-k="enclosure" class="${kind === 'enclosure' ? 'pri' : ''}">${t('Schränke')}</button>
      <select id="cman" style="width:auto"><option value="">${t('Alle Hersteller')}</option>${mans.map(m => `<option>${h(m)}</option>`).join('')}</select><input id="cq" placeholder="${t('Suchen …')}" style="width:220px"><span class="sub" id="ccount" style="margin:0"></span></div>
    <table id="ctab"></table></div>`;
  $$('[data-k]').forEach(b => b.onclick = () => viewCatalog(b.dataset.k));
  const draw = () => {
    const m = $('#cman').value, s = $('#cq').value.toLowerCase();
    const rows = list.filter(x => (!m || x.manufacturer === m) && (!s || `${x.article} ${x.name} ${x.series}`.toLowerCase().includes(s)));
    $('#ccount').textContent = rows.length > 400 ? t('{n} Einträge, 400 angezeigt', { n: rows.length }) : t('{n} Einträge', { n: rows.length });
    $('#ctab').innerHTML = `<tr><th></th><th>${t('Hersteller')}</th><th>${t('Artikel')}</th><th>${t('Bezeichnung')}</th><th>${kind === 'device' ? t('Breite') : t('Maße H×B')}</th><th></th><th></th></tr>` + rows.slice(0, 400).map(x => `<tr>
      <td>${x.image ? `<img class="thumb" src="/media/${h(x.image)}" alt="">` : ''}</td><td>${h(x.manufacturer)}<br><small style="color:var(--mute)">${h(x.series)}</small></td><td class="mono">${h(x.article)}</td><td>${h(x.name)}</td>
      <td>${kind === 'device' ? teStr(x.width_mm) : `${x.height_mm}×${x.width_mm} mm<br><small>${x.rows * x.fields * x.te_per_row} ${t('TE')}</small>`}</td>
      <td>${x.source ? `<span class="badge">${h(x.source)}</span> ` : x.custom ? `<span class="badge">${t('eigen')}</span> ` : ''}${x.verified === false ? `<span class="badge warn">${t('ungeprüft')}</span>` : x.custom ? '' : `<span class="badge ok">${t('geprüft')}</span>`}</td>
      <td class="act"><button class="sm" data-edit="${x.id}">${t('Bearbeiten')}</button></td></tr>`).join('');
    $$('[data-edit]').forEach(b => b.onclick = () => editCatalog(list.find(x => x.id == b.dataset.edit), kind));
  };
  $('#cman').onchange = draw; $('#cq').oninput = draw; draw();
  $('#cnew').onclick = () => editCatalog(null, kind);
  $('#ccsv').onclick = () => $('#ccsvf').click();
  $('#ccsvf').onchange = async ev => {
    const d = new FormData(); d.append('file', ev.target.files[0]);
    try {
      const r = await api('POST', '/api/catalog/import/csv', d, true);
      await dialog(t('CSV-Import'), `<p>${t('{n} neu, {u} aktualisiert.', { n: r.new, u: r.updated })}</p>${r.errors.length ? `<div class="info"><b>${t('Übersprungen')}:</b><br>${r.errors.map(h).join('<br>')}</div>` : ''}`, { ok: '' });
      catalogCache = null; viewCatalog(kind);
    } catch (e) { toast(e.message, true); }
  };
  $('#cbme').onclick = () => bmecatDialog(kind);
}
async function bmecatDialog(kind) {
  let token = null;
  const done = await dialog(t('BMEcat / ETIM importieren'), `<div class="info">${t('BMEcat ist das Austauschformat der Hersteller, die technischen Merkmale darin sind nach ETIM klassifiziert. Lade die XML- oder ZIP-Datei des Herstellers hoch; übernommen werden nur die Geräteklassen, die in einen Verteiler gehören.')}<br>
      <b>Phoenix Contact:</b> ${t('BMEcat im Kundenkonto „My Phoenix Contact“ selbst erzeugen (Self-Service, Anmeldung nötig).')}<br>
      <b>ABB / Striebel &amp; John:</b> ${t('BMEcat mit ETIM auf der Seite „Artikelstammdaten“ von ABB Deutschland.')}<br>
      <b>Hager, Schneider, DEHN:</b> ${t('über Kundenportal, Großhandel oder auf Anfrage beim Hersteller.')}</div>
    <input type="file" id="bfile" accept=".xml,.zip"><div id="bres"></div>`, {
    ok: t('Importieren'), wide: true,
    onOpen: f => {
      const btn = $('button.pri', f); btn.disabled = true;
      const show = (r, defaults, verified) => {
        const cls = Object.entries(r.by_class).sort((a, b) => b[1].total - a[1].total);
        $('#bres', f).innerHTML = `<p>${t('{n} Produkte in der Datei, {m} davon verwendbar.', { n: r.total, m: r.matched })}</p>
          <table><tr><th></th><th>${t('ETIM-Klasse')}</th><th>${t('Art')}</th><th>${t('Produkte')}</th><th>${t('verwendbar')}</th></tr>${cls.slice(0, 40).map(([c, v]) => `<tr><td>${v.category ? `<input type="checkbox" data-cls="${c}" checked>` : ''}</td><td class="mono">${c}</td>
            <td>${v.category ? h(v.category === 'enclosure' ? t('Schrank') : catName(v.category)) + (verified.includes(c) ? '' : ` <span class="badge warn">${t('ungeprüft')}</span>`) : '<span style="color:var(--mute)">–</span>'}</td><td>${v.total}</td><td>${v.usable}</td></tr>`).join('')}</table>
          <div class="two"><div><label>${t('Textfilter (optional, z. B. „PT 2,5“)')}</label><input id="bfilter"></div><div><label>${t('Höchstens importieren')}</label><input id="blimit" type="number" value="2000" min="1" max="20000"></div></div>
          <label>${t('Weitere ETIM-Klassen zuordnen (z. B. EC000905=rcbo, EC001234=switch)')}</label><input id="bclasses" placeholder="EC…=ls|rcd|rcbo|afdd|spd|switch|terminal|hlak|relay|other|enclosure">
          <div class="row" style="margin-top:8px"><button type="button" id="bcount">${t('Neu zählen')}</button><span id="bcnt" class="sub" style="margin:0"></span></div>
          ${r.entries.length ? `<h2>${t('Beispiele')}</h2><table>${r.entries.slice(0, 8).map(e => `<tr><td class="mono">${h(e.article)}</td><td>${h(e.manufacturer)}</td><td>${h(e.name)}</td><td>${e.kind === 'device' ? teStr(e.data.width_mm) : e.data.rows + '×' + e.data.te_per_row}</td></tr>`).join('')}</table>` : ''}`;
        btn.disabled = false;
        $('#bcount', f).onclick = async () => { try { const x = await api('POST', '/api/catalog/import/bmecat/' + token, { ...opts(), dry: true }); $('#bcnt', f).textContent = t('{m} verwendbare Produkte mit diesen Einstellungen', { m: x.matched }); } catch (e) { toast(e.message, true); } };
      };
      const opts = () => ({ filter: $('#bfilter', f).value, limit: +$('#blimit', f).value, classes: $('#bclasses', f).value, only: $$('[data-cls]:checked', f).map(i => i.dataset.cls) });
      f._opts = opts;
      $('#bfile', f).onchange = async ev => {
        if (!ev.target.files[0]) return;
        $('#bres', f).innerHTML = `<p>${t('Datei wird hochgeladen und gelesen …')}</p>`;
        const d = new FormData(); d.append('file', ev.target.files[0]);
        try { const r = await api('POST', '/api/catalog/import/bmecat', d, true); token = r.token; show(r, r.defaults, r.verified); }
        catch (e) { $('#bres', f).innerHTML = ''; toast(e.message, true); }
      };
    },
    onOk: async f => {
      if (!token) return false;
      const r = await api('POST', '/api/catalog/import/bmecat/' + token, f._opts());
      toast(t('{n} neu, {u} aktualisiert.', { n: r.new, u: r.updated }) + (r.truncated ? ' ' + t('Grenze erreicht, nicht alles importiert.') : ''));
    }
  });
  if (done) { catalogCache = null; viewCatalog(kind); }
}
function collect(f, preview) {
  const v = fd(f);
  for (const k of ['width_mm', 'height_mm', 'depth_mm', 'poles', 'current_a', 'rcd_ma', 'fields', 'rows', 'te_per_row', 'row_pitch_mm']) if (k in v) v[k] = v[k] === '' ? null : parseFloat(v[k]);
  if ('look_actuator' in v) {
    v.look = v.look_actuator ? { actuator: v.look_actuator, actuator_pos: v.look_actuator_pos, actuator_color: v.look_actuator_color, symbol: v.look_symbol, led: v.look_led,
      text1: v.look_text1, text2: v.look_text2, window: !!v.look_window, show_rating: !!v.look_show_rating } : null;
    for (const k of Object.keys(v)) if (k.startsWith('look_')) delete v[k];
  }
  if (preview) { delete v.image; delete v.image_url; }
  return v;
}
async function editCatalog(x, kind) {
  const n = !x; x = x || (kind === 'device' ? { kind, category: 'ls', width_mm: 17.5, height_mm: 85, poles: 1 } : { kind, rows: 4, fields: 1, te_per_row: 12, row_pitch_mm: 125, mount: 'AP', width_mm: 300, height_mm: 650 });
  const inp = (k, label, type = 'text', step) => `<div><label>${label}</label><input name="${k}" type="${type}" ${step ? `step="${step}"` : ''} value="${h(x[k] ?? '')}"></div>`;
  const body = `<div class="two">${inp('manufacturer', t('Hersteller'))}${inp('series', t('Serie'))}${inp('article', t('Artikel / Typ'))}${inp('name', t('Bezeichnung'))}
    ${kind === 'device' ? `<div><label>${t('Art')}</label><select name="category">${Object.keys(CAT_KEYS).map(k => `<option value="${k}" ${x.category === k ? 'selected' : ''}>${catName(k)}</option>`).join('')}</select></div>
      ${inp('width_mm', t('Breite mm (1 TE = 17,5)'), 'number', '0.1')}${inp('height_mm', t('Höhe mm'), 'number', '0.1')}${inp('poles', t('Pole'), 'number', '1')}${inp('current_a', t('Nennstrom A'), 'number', '0.1')}${inp('characteristic', t('Charakteristik (B, C …)'))}${inp('rcd_ma', t('Fehlerstrom mA'), 'number', '1')}${inp('rcd_type', t('FI-Typ (A, F, B …)'))}
      <div><label>${t('Klemmenfarbe')}</label><select name="color">${TERM_COLS.map(([k, v]) => `<option value="${k}" ${x.color === k ? 'selected' : ''}>${t(v)}</option>`).join('')}</select></div>
      <div><label>${t('Zählerart (nur Zähler)')}</label><select name="meter_type">${[['', '–'], ['mme', t('mME, digital')], ['ferraris', t('kME, Ferraris')], ['imsys', t('iMSys, Smart Meter')]].map(([k, v]) => `<option value="${k}" ${(x.meter_type || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`
      : `${inp('height_mm', t('Höhe mm'), 'number', '0.1')}${inp('width_mm', t('Breite mm'), 'number', '0.1')}${inp('depth_mm', t('Tiefe mm'), 'number', '0.1')}${inp('fields', t('Felder nebeneinander'), 'number', '1')}${inp('rows', t('Reihen je Feld'), 'number', '1')}${inp('te_per_row', t('TE je Reihe'), 'number', '1')}${inp('row_pitch_mm', t('Reihenabstand mm'), 'number', '1')}
      <div><label>${t('Montage')}</label><select name="mount">${Object.entries(MOUNT).map(([k, v]) => `<option value="${k}" ${x.mount === k ? 'selected' : ''}>${t(v)}</option>`).join('')}</select></div>
      <div><label>${t('PE/N-Klemmenblöcke im Schrank')}</label><div class="row">${[['top', t('oben')], ['middle', t('Mitte')], ['bottom', t('unten')]].map(([k, l]) => `<label class="chk" style="margin:0"><input type="checkbox" name="pen_${k}" ${(x.pen_blocks || ['top', 'bottom']).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>`}
    ${inp('note', t('Hinweis'))}</div>
    ${kind === 'device' ? (() => {
      const L = x.look || {}, sel = (name, opts, cur) => `<select name="${name}">${opts.map(([k, v]) => `<option value="${k}" ${(cur || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
      const cols = [['grey', t('grau')], ['black', t('schwarz')], ['white', t('weiß')], ['red', t('rot')], ['blue', t('blau')], ['green', t('grün')], ['yellow', t('gelb')], ['orange', t('orange')]];
      return `<h2>${t('Darstellung (gezeichnete Front)')}</h2><div class="designer"><div class="two" style="flex:1">
        <div><label>${t('Bedienelement')}</label>${sel('look_actuator', [['', t('Standard nach Art')], ['lever', t('Kipphebel')], ['slide', t('kleiner Schiebeschalter')], ['button', t('Taster')], ['rotary', t('Drehschalter')], ['none', t('keins')]], L.actuator)}</div>
        <div><label>${t('Position')}</label>${sel('look_actuator_pos', [['center', t('Mitte')], ['left', t('links')], ['right', t('rechts')]], L.actuator_pos || 'center')}</div>
        <div><label>${t('Farbe des Bedienelements')}</label>${sel('look_actuator_color', cols, L.actuator_color || 'grey')}</div>
        <div><label>${t('Schaltzeichen')}</label>${sel('look_symbol', [['', t('keins')], ['relay', t('Relais / Fernschalter')], ['contactor', t('Schütz')], ['timer', t('Zeitschaltuhr')], ['bell', t('Klingel')], ['transformer', t('Transformator')], ['socket', t('Steckdose')], ['lamp', t('Leuchte')]], L.symbol)}</div>
        <div><label>${t('Anzeige-LED')}</label>${sel('look_led', [['', t('keine')], ['green', t('grün')], ['red', t('rot')], ['orange', t('orange')]], L.led)}</div>
        <div><label>${t('Aufdruck Zeile 1')}</label><input name="look_text1" value="${h(L.text1 || '')}" placeholder="16 AX"></div>
        <div><label>${t('Aufdruck Zeile 2')}</label><input name="look_text2" value="${h(L.text2 || '')}" placeholder="250 V~"></div>
        <div><label class="chk" style="margin-top:22px"><input type="checkbox" name="look_window" ${L.window ? 'checked' : ''}> ${t('Beschriftungsfenster')}</label>
          <label class="chk"><input type="checkbox" name="look_show_rating" ${L.show_rating === false ? '' : 'checked'}> ${t('Nennstrom groß anzeigen')}</label></div>
        </div><div class="lookprev"><div id="lookprev"></div><small>${t('Vorschau')}</small></div></div>
        <div class="info">${t('Die Einstellungen gelten für Reiheneinbaugeräte ohne eigenes Bild. Mit „Standard nach Art“ zeichnet die App wie bisher.')}</div>`;
    })() : ''}
    ${n ? `<div class="info">${t('Ein Bild lässt sich nach dem Anlegen hinzufügen.')}</div>` : kind === 'device' ? `<h2>${t('Herstellerbild (Frontansicht)')}</h2>
      <div class="row">${x.image ? `<img class="thumb" src="/media/${h(x.image)}" alt="">` : ''}<input type="file" id="img" accept="image/*" style="flex:1"></div>
      <div class="row" style="margin-top:8px"><input id="imgurl" placeholder="${t('oder Bildadresse (https://…)')}" value="${h(x.image_url || '')}" style="flex:1"><button type="button" id="imgload">${t('Laden')}</button>${x.image ? `<button type="button" class="danger" id="imgdel">${t('Bild entfernen')}</button>` : ''}</div>
      <div class="info">${t('Das Bild wird auf die echten Gerätemaße gestreckt. Am besten eignet sich eine freigestellte, gerade Frontansicht ohne Rand.')}</div>` : ''}
    ${!n ? `<p><button type="button" class="danger" id="cdel">${t('Eintrag löschen')}</button></p>` : ''}`;
  const r = await dialog(n ? t('Eigener Katalogeintrag') : t('Katalogeintrag bearbeiten'), body, {
    wide: true,
    onOpen: f => {
      const prev = $('#lookprev', f);
      if (prev) {
        let pt = null;
        const draw = () => { clearTimeout(pt); pt = setTimeout(async () => { try { prev.innerHTML = await api('POST', '/api/preview/device', collect(f, true)); } catch (e) { prev.textContent = e.message; } }, 150); };
        f.addEventListener('input', draw); draw();
      }
      const done = () => { $('#dlg').close(); catalogCache = null; viewCatalog(kind); };
      const guard = fn => async () => { try { await fn(); toast(t('Bild gespeichert')); done(); } catch (e) { toast(e.message, true); } };
      if ($('#img', f)) $('#img', f).onchange = guard(async () => { const d = new FormData(); d.append('file', $('#img', f).files[0]); await api('POST', `/api/catalog/${x.id}/image`, d, true); });
      if ($('#imgload', f)) $('#imgload', f).onclick = guard(() => api('POST', `/api/catalog/${x.id}/image-url`, { url: $('#imgurl', f).value }));
      if ($('#imgdel', f)) $('#imgdel', f).onclick = guard(() => api('DELETE', `/api/catalog/${x.id}/image`));
      if ($('#cdel', f)) $('#cdel', f).onclick = async () => { if (confirm(t('Eintrag löschen? Bereits eingesetzte Geräte bleiben in den Konfigurationen erhalten.'))) { try { await api('DELETE', '/api/catalog/' + x.id); done(); } catch (e) { toast(e.message, true); } } };
    },
    onOk: async f => {
      const v = collect(f);
      v.kind = kind; if (n) v.verified = true;
      if (!v.article || !(v.width_mm > 0) || !(v.height_mm > 0)) throw new Error(t('Artikel, Breite und Höhe sind erforderlich'));
      if (kind === 'enclosure' && !(v.rows > 0 && v.te_per_row > 0)) throw new Error(t('Reihen und TE je Reihe sind erforderlich'));
      if (kind === 'enclosure') { v.fields = v.fields || 1; v.pen_blocks = ['top', 'middle', 'bottom'].filter(k => v['pen_' + k]); }
      for (const k of ['pen_top', 'pen_middle', 'pen_bottom']) delete v[k];
      await api(n ? 'POST' : 'PUT', '/api/catalog' + (n ? '' : '/' + x.id), v);
    }
  });
  if (r) { catalogCache = null; viewCatalog(kind); }
}

/* ---------------------------------------------------------------- Programm-Update */
function updateBox(u) {
  if (!u) return `<div class="info">${t('Update-Prüfung nicht möglich.')}</div>`;
  const when = u.checked ? new Date(u.checked * 1000).toLocaleString(loc()) : '–';
  let html = `<div class="updcard ${u.available ? 'new' : ''}"><div><b>${t('Installiert')}: v${h(u.current)}</b><br>${u.latest ? t('Neueste Version auf GitHub') + ': v' + h(u.latest) : t('Neueste Version unbekannt')}
    <br><small>${t('Zuletzt geprüft')}: ${h(when)}${u.error ? ' · ' + t('Fehler') + ': ' + h(u.error) : ''}</small></div><span class="grow"></span>
    <div class="row"><button class="sm" id="updchk">${t('Nach Updates suchen')}</button><a class="btn sm" href="${h(u.repo)}/commits/main" target="_blank" rel="noopener">${t('Änderungen ansehen')}</a>
    ${u.available && u.can_install ? `<button class="pri" id="updgo">${t('Jetzt aktualisieren')}</button>` : ''}</div></div>`;
  if (u.available && u.mode === 'docker') html += `<div class="info">${t('Docker: im Ordner von PanelAtlas auf dem Docker-Host ausführen:')}<br><span class="mono">git pull && docker compose up -d --build</span></div>`;
  else if (u.available && !u.can_install) html += `<div class="info">${t('Diese Installation kann sich noch nicht selbst aktualisieren. Einmalig auf dem Proxmox-Host das Update-Skript ausführen (siehe README), danach geht es hier per Knopfdruck.')}</div>`;
  else if (!u.available && u.latest) html += `<p class="sub" style="margin:6px 0">✓ ${t('PanelAtlas ist auf dem neuesten Stand.')}</p>`;
  if (u.status?.state === 'failed') html += `<div class="warnbox">${t('Das letzte Update ist fehlgeschlagen. Die bisherige Version läuft weiter.')}</div>`;
  return html;
}
function wireUpdate() {
  if ($('#updchk')) $('#updchk').onclick = async () => {
    $('#updchk').disabled = true;
    try { const u = await api('GET', '/api/update?force=1'); META.update = u; drawHeader(); $('#updbox').innerHTML = updateBox(u); wireUpdate(); toast(u.available ? t('Update auf {v}', { v: u.latest }) : t('PanelAtlas ist auf dem neuesten Stand.')); }
    catch (e) { toast(e.message, true); $('#updchk').disabled = false; }
  };
  if ($('#updgo')) $('#updgo').onclick = () => runUpdate(META.update.latest);
}
async function runUpdate(target) {
  const ok = await dialog(t('PanelAtlas aktualisieren'), `<p>${t('Version {v} wird von GitHub geladen und installiert. Profile, Konfigurationen und Einstellungen bleiben erhalten; vorher wird automatisch eine Sicherung der Daten im Container angelegt.', { v: h(target) })}</p>
    <p class="sub">${t('Das dauert meist 1–3 Minuten. Die Seite lädt danach von selbst neu.')}</p>`, { ok: t('Jetzt aktualisieren') });
  if (!ok) return;
  try { await api('POST', '/api/update/install'); } catch (e) { toast(e.message, true); return; }
  const started = Date.now();
  dialog(t('Update läuft …'), `<div class="updrun"><span class="spin"></span><span id="updmsg">${t('Update wird gestartet …')}</span></div><pre class="updlog" id="updlog" hidden></pre>`, { ok: '' });
  const msg = s => { if ($('#updmsg')) $('#updmsg').textContent = s; };
  const tick = async () => {
    if (!$('#dlg').open) return;
    try {
      const r = await api('GET', '/api/update/status');
      if (r.version !== META.version) { msg(t('Fertig. Neue Version {v} ist installiert.', { v: r.version })); setTimeout(() => location.reload(), 1500); return; }
      const s = r.status?.state;
      if (s === 'failed') { msg(t('Das Update ist fehlgeschlagen. Die bisherige Version läuft weiter.')); if (r.log) { $('#updlog').hidden = false; $('#updlog').textContent = r.log; } return; }
      if (s === 'done') { msg(t('Fertig.')); setTimeout(() => location.reload(), 1000); return; }
      msg(s === 'running' ? t('Neue Version wird installiert …') : t('Update wird gestartet …'));
    } catch (e) { msg(t('PanelAtlas startet neu …')); }
    if (Date.now() - started > 15 * 60 * 1000) { msg(t('Das dauert ungewöhnlich lange. Bitte die Seite später neu laden.')); return; }
    setTimeout(tick, 3000);
  };
  setTimeout(tick, 2000);
}

/* ---------------------------------------------------------------- KI-Assistenten (MCP) */
async function drawMcp() {
  const box = $('#mcpbox'); if (!box) return;
  let r, profs;
  try { [r, profs] = await Promise.all([api('GET', '/api/tokens'), api('GET', '/api/profiles')]); }
  catch (e) { box.innerHTML = `<div class="info">${h(e.message)}</div>`; return; }
  const url = location.origin + '/mcp';
  const when = ts => ts ? new Date(ts * 1000).toLocaleDateString(loc()) : '–';
  box.innerHTML = `<p class="sub" style="margin-bottom:8px">${t('KI-Assistenten wie Claude, ChatGPT oder LM Studio können über den MCP-Server Fragen zu deinen Verteilern beantworten, z. B. „Welche Sicherung ist für die Küche?“ oder „Wo ist noch Platz für einen FI?“. Adresse {u}, Anmeldung mit einem Token, das nur lesen oder auch ändern darf.', { u: url })}</p>
    ${r.tokens.length ? `<table class="toks"><tr><th>${t('Name')}</th><th>${t('Zugriff')}</th><th>${t('Berechtigung')}</th><th>${t('Angelegt')}</th><th>${t('Zuletzt benutzt')}</th><th>${t('Gültig bis')}</th><th></th></tr>
      ${r.tokens.map(x => `<tr><td><b>${h(x.name)}</b><br><small class="mono">${h(x.prefix)}…</small></td><td>${x.profile_id ? h(x.profile || '') : t('alle Profile')}</td><td>${x.scope === 'write' ? `<span class="badge warn">${t('lesen und ändern')}</span>` : t('nur lesen')}</td>
        <td>${when(x.created)}</td><td>${x.last_used ? when(x.last_used) + (x.last_ip ? ' · ' + h(x.last_ip) : '') : t('noch nie')}</td>
        <td>${x.expires ? (x.expired ? `<span class="badge err">${t('abgelaufen')}</span>` : when(x.expires)) : t('unbegrenzt')}</td>
        <td class="act"><button class="sm danger" data-tokdel="${x.id}">${t('Löschen')}</button></td></tr>`).join('')}</table>` : ''}
    <div class="row" style="margin-top:8px"><button id="toknew">${t('+ Token anlegen')}</button></div>`;
  $$('[data-tokdel]', box).forEach(b => b.onclick = async () => {
    if (!await dialog(t('Token löschen'), `<p>${t('Assistenten, die dieses Token benutzen, haben danach keinen Zugriff mehr.')}</p>`, { ok: t('Löschen') })) return;
    try { await api('DELETE', '/api/tokens/' + b.dataset.tokdel); drawMcp(); } catch (e) { toast(e.message, true); }
  });
  $('#toknew').onclick = async () => {
    const res = await dialog(t('Token für KI-Assistenten anlegen'), `<label>${t('Name')}</label><input name="name" required placeholder="${t('z. B. Claude auf dem Laptop')}">
      <div class="two"><div><label>${t('Zugriff')}</label><select name="profile_id"><option value="">${t('alle Profile')}</option>${profs.map(p => `<option value="${p.id}">${h(p.name)}</option>`).join('')}</select></div>
      <div><label>${t('Gültigkeit')}</label><select name="days">${r.days.map(d => `<option value="${d}">${d ? t('{n} Tage', { n: d }) : t('unbegrenzt')}</option>`).join('')}</select></div></div>
      <label>${t('Berechtigung')}</label><select name="scope"><option value="read">${t('nur lesen')}</option><option value="write">${t('lesen und ändern')}</option></select>
      <div class="info">${t('„Lesen und ändern“ erlaubt dem Assistenten, Verteiler anzulegen und Geräte hinzuzufügen, zu beschriften, zu verschieben und zu entfernen. Profile und Verteiler löschen kann er nie. Mit „alle Profile“ sind auch passwortgeschützte Profile erreichbar.')}</div>`,
      { ok: t('Anlegen'), onOk: f => api('POST', '/api/tokens', fd(f)) });
    if (!res) return;
    drawMcp();
    const cmd = `claude mcp add --transport http panelatlas ${url} --header "Authorization: Bearer ${res.token}"`;
    const json = JSON.stringify({ mcpServers: { panelatlas: { type: 'http', url, headers: { Authorization: 'Bearer ' + res.token } } } }, null, 2);
    await dialog(t('Token angelegt'), `<p>${t('Das Token wird nur jetzt angezeigt. Bitte gleich kopieren:')}</p>
      <div class="tokshow"><span class="mono" id="tokval">${h(res.token)}</span><button type="button" class="sm" data-copy="tokval">${t('Kopieren')}</button></div>
      <h2>Claude Code</h2><div class="tokshow"><span class="mono" id="tokcmd">${h(cmd)}</span><button type="button" class="sm" data-copy="tokcmd">${t('Kopieren')}</button></div>
      <h2>${t('Andere MCP-Clients (JSON)')}</h2><div class="tokshow"><pre class="mono" id="tokjson">${h(json)}</pre><button type="button" class="sm" data-copy="tokjson">${t('Kopieren')}</button></div>
      <p class="sub">${t('Adresse des MCP-Servers: {u}. Erreicht der Assistent PanelAtlas nicht über diese Adresse, die IP des Containers einsetzen.', { u: url })}</p>`, {
      ok: '', wide: true, onOpen: f => $$('[data-copy]', f).forEach(b => b.onclick = () => {
        const v = $('#' + b.dataset.copy, f).textContent;
        (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(() => toast(t('Kopiert')), () => {
          const rg = document.createRange(); rg.selectNodeContents($('#' + b.dataset.copy, f)); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg);
          toast(t('Markiert – mit Strg+C kopieren'));
        });
      })
    });
  };
}

/* ---------------------------------------------------------------- Einstellungen */
async function viewSettings() {
  crumbs([[t('Einstellungen')]]);
  const [st, b, u] = await Promise.all([api('GET', '/api/state'), api('GET', '/api/backup'), api('GET', '/api/update').catch(() => null)]);
  if (u) { META.update = u; drawHeader(); }
  const s = b.settings, CLOUD = { gdrive: 'Google Drive', onedrive: 'OneDrive' };
  const tHtml = (x, i) => CLOUD[x.type] ? `<tr data-i="${i}"><td><b>${CLOUD[x.type]}</b><input type="hidden" data-k="type" value="${x.type}"><input type="hidden" data-k="id" value="${h(x.id)}"></td>
    <td>${x.connected ? `<span class="badge ok">${t('verbunden')}</span> ${h(x.account || '')}` : `<span class="badge err">${t('nicht verbunden')}</span>`} <button class="sm" data-recon="${i}">${x.connected ? t('Neu verbinden') : t('Verbinden')}</button>
      <div class="two" style="margin-top:6px"><div><label style="margin:0">${t('Ordner')}</label><input data-k="folder" value="${h(x.folder || 'PanelAtlas')}" placeholder="PanelAtlas"></div><div></div></div></td>
    <td class="act"><button class="sm danger" data-rm="${i}">${t('Entfernen')}</button></td></tr>`
    : `<tr data-i="${i}"><td><select data-k="type"><option value="local" ${x.type === 'local' ? 'selected' : ''}>${t('Ordner / NAS')}</option><option value="webdav" ${x.type === 'webdav' ? 'selected' : ''}>WebDAV</option><option value="rclone" ${x.type === 'rclone' ? 'selected' : ''}>rclone</option></select></td>
    <td>${x.type === 'local' ? `<input data-k="path" value="${h(x.path || '')}" placeholder="/mnt/nas/verteiler">`
      : x.type === 'webdav' ? `<input data-k="url" value="${h(x.url || '')}" placeholder="https://cloud.example.de/remote.php/dav/files/NAME/Verteiler"><div class="two" style="margin-top:6px"><input data-k="user" value="${h(x.user || '')}" placeholder="${t('Benutzer')}"><input data-k="password" type="password" value="${h(x.password || '')}" placeholder="${t('Passwort / App-Token')}"></div>`
        : `<input data-k="remote" value="${h(x.remote || '')}" placeholder="gdrive:Verteiler">`}</td><td class="act"><button class="sm danger" data-rm="${i}">${t('Entfernen')}</button></td></tr>`;
  app.innerHTML = `<div class="page"><h1>${t('Einstellungen')}</h1><p class="sub">${t('Sicherung und Zugriffsschutz')}</p>
    <h2>${t('Programm-Update')}</h2><div id="updbox">${updateBox(u)}</div>
    <h2>${t('Sicherungsziele')}</h2><table id="tg">${s.targets.map(tHtml).join('') || `<tr><td>${t('Noch kein Ziel eingerichtet.')}</td></tr>`}</table>
    <div class="cloudbtns"><button class="cloud g" id="cg">${t('Mit Google Drive verbinden')}</button><button class="cloud m" id="cm">${t('Mit OneDrive verbinden')}</button></div>
    <div class="row" style="margin-top:10px"><button id="tadd">${t('+ Anderes Ziel (Ordner, WebDAV, rclone)')}</button><label class="chk" style="margin:0"><input type="checkbox" id="auto" ${s.auto_hours ? 'checked' : ''}> ${t('täglich automatisch sichern, wenn sich etwas geändert hat')}</label><span class="grow"></span><button id="tsave">${t('Ziele speichern')}</button><button class="pri" id="trun">${t('Jetzt sichern')}</button></div>
    <div class="info">${t('Jede Sicherung ist eine ZIP-Datei mit allen Profilen und Konfigurationen, eigenen Katalogeinträgen, Bildern sowie PDF und CSV je Konfiguration.')}<br>
      ${t('<b>Google Drive / OneDrive:</b> auf „Verbinden“ klicken, den angezeigten Code auf der Anmeldeseite eingeben, fertig. Die Sicherungen landen im Ordner „PanelAtlas“ des Kontos.')}<br>
      ${t('<b>rclone</b> (für Fortgeschrittene) erreicht Dropbox, S3 und viele andere: im Container einmal <span class="mono">runuser -u verteiler -- rclone config</span> ausführen und hier den Remote-Namen eintragen, z. B. <span class="mono">dropbox:Verteiler</span>.')}</div>
    <details class="adv"${b.cloud.gdrive && b.cloud.onedrive ? '' : ' open'}><summary>${t('App-Kennungen für Google und Microsoft')}</summary>
      <div class="info">${t('Die Anmeldung braucht eine einmal registrierte App bei Google bzw. Microsoft. Ist hier nichts hinterlegt und die Installation bringt keine mit, steht die Anleitung in docs/cloud-backup.md.')}
        <br>${t('Google Drive')}: ${b.cloud.gdrive ? '✓ ' + t('eingerichtet') : '✗ ' + t('fehlt')} · OneDrive: ${b.cloud.onedrive ? '✓ ' + t('eingerichtet') : '✗ ' + t('fehlt')}</div>
      <div class="two"><div><label>${t('Google Client-ID')}</label><input id="ccgid" value="${h(b.cloud_clients.google_id)}" placeholder="…apps.googleusercontent.com"></div>
        <div><label>${t('Google Client-Schlüssel')}</label><input id="ccgsec" type="password" value="${h(b.cloud_clients.google_secret)}" autocomplete="off"></div>
        <div><label>${t('Microsoft Anwendungs-ID (Client-ID)')}</label><input id="ccmid" value="${h(b.cloud_clients.ms_id)}" placeholder="00000000-0000-0000-0000-000000000000"></div>
        <div style="align-self:end"><button id="ccsave">${t('Kennungen speichern')}</button></div></div></details>
    <div id="last">${b.last ? `<div class="info"><b>${t('Letzte Sicherung')} ${h(b.last.time.replace('T', ' '))}</b> (${Math.round(b.last.size / 1024)} kB)<br>${b.last.results.map(r => `${r.ok ? '✓' : '✗'} ${h(r.target)} ${r.ok ? '' : '– ' + h(r.detail)}`).join('<br>')}</div>` : ''}</div>
    <h2>${t('Manuell')}</h2><div class="row"><a class="btn" href="/api/backup/download">${t('Sicherung herunterladen')}</a><button id="imp">${t('Sicherung einspielen')}</button><input type="file" id="impf" accept=".zip" hidden></div>
    <h2>${t('KI-Assistenten (MCP)')}</h2><div id="mcpbox"></div>
    <h2>${t('Admin-Passwort')}</h2><p class="sub" style="margin-bottom:8px">${st.admin_locked ? t('Gesetzt: Katalog, Sicherung und Einstellungen verlangen eine Anmeldung.') : t('Nicht gesetzt: Katalog, Sicherung und Einstellungen sind für jeden im Netz erreichbar. Profile können unabhängig davon eigene Passwörter haben.')}</p>
    <div class="row"><input id="apw" type="password" placeholder="${st.admin_locked ? t('Neues Passwort (leer = entfernen)') : t('Passwort setzen')}" style="width:260px" autocomplete="new-password"><button id="apws">${t('Speichern')}</button><button id="lo">${t('Überall abmelden')}</button></div></div>`;
  const collect = () => $$('#tg tr[data-i]').map(tr => Object.fromEntries($$('[data-k]', tr).map(i => [i.dataset.k, i.value])));
  const store = async targets => { await api('PUT', '/api/backup', { targets, auto_hours: $('#auto').checked ? 24 : 0 }); };
  wireUpdate();
  drawMcp();
  $('#tadd').onclick = async () => { await store([...collect(), { type: 'local', path: '' }]); route(); };
  const connect = async (type, target_id) => {
    const avail = b.cloud[type];
    if (!avail) { toast(t('Für {n} ist keine App-Kennung eingerichtet (siehe „App-Kennungen“ unten).', { n: CLOUD[type] }), true); $('details.adv').open = true; return; }
    try { await store(collect()); } catch (e) { toast(e.message, true); return; }
    let f;
    try { f = await api('POST', '/api/backup/cloud/start', { type, target_id }); } catch (e) { toast(e.message, true); return; }
    let stop = false, timer = null;
    const poll = async iv => {
      if (stop) return;
      try {
        const r = await api('POST', '/api/backup/cloud/poll', { flow: f.flow });
        if (r.status === 'ok') { stop = true; $('#dlg').close(); toast(t('{n} verbunden', { n: CLOUD[type] }) + (r.account ? ': ' + r.account : '')); route(); return; }
        timer = setTimeout(() => poll(r.interval || iv), (r.interval || iv) * 1000);
      } catch (e) { stop = true; $('#cstate') && ($('#cstate').innerHTML = `<span class="badge err">${h(e.message)}</span>`); }
    };
    await dialog(t('Mit {n} verbinden', { n: CLOUD[type] }), `<ol class="steps"><li>${t('Öffne diese Seite, gern auf dem Handy:')}<br><a href="${h(f.url)}" target="_blank" rel="noopener"><b>${h(f.url)}</b></a></li>
      <li>${t('Gib diesen Code ein:')}<div class="devcode" id="dcode">${h(f.user_code)}</div><button type="button" class="sm" id="dcopy">${t('Code kopieren')}</button></li>
      <li>${t('Melde dich mit dem Konto an, in das gesichert werden soll, und erlaube den Zugriff.')}</li></ol>
      <p id="cstate" class="sub">${t('Warte auf die Anmeldung …')}</p>`, {
      ok: '', onOpen: () => {
        $('#dcopy').onclick = () => navigator.clipboard?.writeText(f.user_code).then(() => toast(t('Code kopiert')), () => { });
        timer = setTimeout(() => poll(f.interval), f.interval * 1000);
      }
    });
    stop = true; clearTimeout(timer);
  };
  $('#cg').onclick = () => connect('gdrive');
  $('#cm').onclick = () => connect('onedrive');
  $$('[data-recon]').forEach(bt => bt.onclick = () => { const x = s.targets[+bt.dataset.recon]; connect(x.type, x.id); });
  $('#ccsave').onclick = async () => { try { await api('PUT', '/api/backup/cloud/clients', { google_id: $('#ccgid').value, google_secret: $('#ccgsec').value, ms_id: $('#ccmid').value }); toast(t('Gespeichert')); route(); } catch (e) { toast(e.message, true); } };
  $$('[data-rm]').forEach(bt => bt.onclick = async () => { const x = collect(); x.splice(+bt.dataset.rm, 1); await store(x); route(); });
  $$('#tg [data-k=type]').forEach(se => se.onchange = async () => { await store(collect()); route(); });
  $('#tsave').onclick = async () => { await store(collect()); toast(t('Gespeichert')); };
  $('#trun').onclick = async () => { try { await store(collect()); $('#trun').disabled = true; const r = await api('POST', '/api/backup/run'); const ok = r.results.every(x => x.ok); toast(ok ? t('Sicherung abgeschlossen') : t('Sicherung mit Fehlern'), !ok); route(); } catch (e) { toast(e.message, true); $('#trun').disabled = false; } };
  $('#imp').onclick = () => $('#impf').click();
  $('#impf').onchange = async ev => { const d = new FormData(); d.append('file', ev.target.files[0]); try { const r = await api('POST', '/api/backup/import', d, true); toast(t('{p} Profile und {c} Konfigurationen eingespielt', { p: r.profiles, c: r.configs })); } catch (e) { toast(e.message, true); } };
  $('#apws').onclick = async () => { try { await api('POST', '/api/admin/password', { password: $('#apw').value }); toast(t('Admin-Passwort gespeichert')); route(); } catch (e) { toast(e.message, true); } };
  $('#lo').onclick = async () => { await api('POST', '/api/logout'); toast(t('Abgemeldet')); location.hash = '#/'; route(); };
}

drawHeader();
route();

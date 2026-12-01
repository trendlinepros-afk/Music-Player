'use strict';
/* global api */

const $ = (id) => document.getElementById(id);
const audio = $('audio');

const CAT_COLORS = {
  'Hip-Hop': '#f59e0b', 'Rap': '#ef4444', 'R&B': '#ec4899', 'Pop': '#a78bfa', 'Country': '#d97706',
  'Electronic': '#22d3ee', 'Rock': '#f97316', 'Alternative': '#84cc16', 'Metal': '#94a3b8', 'Latin': '#f43f5e',
  'Reggae': '#22c55e', 'Afrobeats': '#eab308', 'K-Pop': '#f472b6', 'Jazz': '#60a5fa', 'Blues': '#3b82f6',
  'Gospel': '#fbbf24', 'Classical': '#c4b5fd', 'Folk': '#a3e635', 'Soundtrack': '#2dd4bf', 'Uncategorized': '#6b7280'
};

const state = {
  categories: [],
  settings: {},
  lib: { root: '', tracks: [], artists: {} },
  byArtist: new Map(),
  view: { type: 'songs' },     // songs | artists | recent | category | artist
  history: [],
  tab: 'songs',
  search: '',
  visible: [],                 // tracks currently listed
  queue: [], order: [], pos: -1,
  shuffle: false, repeat: 'off',
  current: null,
  scanning: false
};

// ---------------- helpers ----------------
function fmt(sec) {
  if (!isFinite(sec) || sec <= 0) return '–:––'.replace('–:––', '0:00');
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) | 0; return Math.abs(h); }
function initials(name) {
  const words = String(name).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '♪';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}
function gradient(name) {
  const h = hash(name) % 360;
  return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 50) % 360} 70% 40%))`;
}
function cleanName(folder) {
  return String(folder).replace(/\s*-\s*topic\s*$/i, '').replace(/VEVO$/i, '').trim() || folder;
}
let toastTimer = null;
function toast(msg, ms = 3200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function mediaUrl(p) { return 'media://local/' + encodeURIComponent(p); }
function setFill(input) {
  const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--fill', pct + '%');
}

// ---------------- library ----------------
function applyLibrary(lib) {
  state.lib = lib;
  state.byArtist = new Map();
  for (const t of lib.tracks) {
    if (!state.byArtist.has(t.artist)) state.byArtist.set(t.artist, []);
    state.byArtist.get(t.artist).push(t);
  }
  const sortTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  for (const list of state.byArtist.values()) list.sort(sortTitle);
  lib.tracks.sort((a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) || sortTitle(a, b));
  renderSidebar();
  render();
}

function artistCategory(a) {
  return (state.lib.artists[a] && state.lib.artists[a].category) || 'Uncategorized';
}

function renderSidebar() {
  $('countSongs').textContent = state.lib.tracks.length || '';
  $('countArtists').textContent = state.byArtist.size || '';
  const counts = {};
  for (const a of state.byArtist.keys()) {
    const c = artistCategory(a);
    counts[c] = (counts[c] || 0) + 1;
  }
  const nav = $('categoryNav');
  nav.innerHTML = '';
  const cats = state.categories.filter(c => counts[c]);
  if (!cats.length) {
    nav.innerHTML = '<div class="muted" style="padding:4px 10px;font-size:13px">Scan your library to sort it into categories.</div>';
  }
  for (const c of cats) {
    const b = document.createElement('button');
    b.className = 'nav-item';
    b.dataset.category = c;
    b.innerHTML = `<i class="dot" style="background:${CAT_COLORS[c] || '#888'}"></i><span>${esc(c)}</span><em>${counts[c]}</em>`;
    b.onclick = () => go({ type: 'category', name: c }, true);
    nav.appendChild(b);
  }
  highlightNav();
}

function highlightNav() {
  document.querySelectorAll('.nav-item').forEach(el => {
    const v = state.view;
    const on = (el.dataset.view && el.dataset.view === v.type) || (el.dataset.category && v.type === 'category' && el.dataset.category === v.name);
    el.classList.toggle('active', !!on);
  });
}

function go(view, resetHistory = false) {
  if (resetHistory) state.history = [];
  else state.history.push({ view: state.view, tab: state.tab });
  state.view = view;
  state.tab = 'songs';
  state.search = '';
  $('search').value = '';
  render();
}
function back() {
  const prev = state.history.pop();
  if (!prev) return;
  state.view = prev.view; state.tab = prev.tab;
  render();
}

function matches(t, q) {
  return !q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) ||
    (t.displayArtist || '').toLowerCase().includes(q) || (t.album || '').toLowerCase().includes(q);
}

function render() {
  const v = state.view;
  const q = state.search.trim().toLowerCase();
  highlightNav();
  $('backBtn').classList.toggle('hidden', state.history.length === 0);
  $('segTabs').classList.add('hidden');
  $('catPick').classList.add('hidden');
  const all = state.lib.tracks;

  let tracks = [], artists = null, title = '', eyebrow = '';
  if (v.type === 'songs') { title = 'All Songs'; tracks = all; }
  else if (v.type === 'recent') {
    title = 'Recently Added';
    tracks = all.slice().sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 500);
  } else if (v.type === 'artists') {
    title = 'Artists';
    artists = [...state.byArtist.keys()];
    tracks = all;
  } else if (v.type === 'category') {
    title = v.name; eyebrow = 'Category';
    const names = [...state.byArtist.keys()].filter(a => artistCategory(a) === v.name);
    tracks = all.filter(t => artistCategory(t.artist) === v.name);
    $('segTabs').classList.remove('hidden');
    document.querySelectorAll('#segTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
    if (state.tab === 'artists') artists = names;
  } else if (v.type === 'artist') {
    title = cleanName(v.name); eyebrow = 'Artist';
    tracks = state.byArtist.get(v.name) || [];
    $('catPick').classList.remove('hidden');
    const sel = $('catSelect');
    sel.innerHTML = state.categories.map(c => `<option${c === artistCategory(v.name) ? ' selected' : ''}>${esc(c)}</option>`).join('');
  }

  $('viewTitle').textContent = title;
  $('viewEyebrow').textContent = eyebrow;

  if (artists) {
    artists = artists.filter(a => !q || a.toLowerCase().includes(q))
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    state.visible = tracks.filter(t => matches(t, q));
    renderGrid(artists);
    $('viewMeta').textContent = `${artists.length} artist${artists.length === 1 ? '' : 's'}`;
  } else {
    state.visible = tracks.filter(t => matches(t, q));
    renderList();
    const secs = state.visible.reduce((s, t) => s + (t.duration || 0), 0);
    $('viewMeta').textContent = `${state.visible.length} song${state.visible.length === 1 ? '' : 's'}${secs ? ' · ' + fmt(secs) : ''}`;
  }

  const empty = $('emptyState');
  if (!state.lib.root) {
    showEmpty('<h3>Welcome!</h3><p>Point the app at your music folder (for example your network share) to get started.</p><button class="btn primary" id="emptySetup">Choose music folder</button>');
    $('emptySetup').onclick = openSettings;
  } else if (!all.length) {
    showEmpty(`<h3>No music yet</h3><p>Scan <b>${esc(state.lib.root)}</b> to load your library and sort it into categories.</p><button class="btn primary" id="emptyScan">Scan library</button>`);
    $('emptyScan').onclick = scan;
  } else if ((artists && !artists.length) || (!artists && !state.visible.length)) {
    showEmpty('<h3>Nothing found</h3><p>Try a different search.</p>');
  } else {
    empty.classList.add('hidden');
  }
}

function showEmpty(html) {
  $('emptyState').innerHTML = `<div>${html}</div>`;
  $('emptyState').classList.remove('hidden');
  $('trackList').classList.add('hidden');
  $('artistGrid').classList.add('hidden');
}

function renderGrid(artists) {
  $('trackList').classList.add('hidden');
  const grid = $('artistGrid');
  grid.classList.remove('hidden');
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const a of artists) {
    const n = (state.byArtist.get(a) || []).length;
    const card = document.createElement('button');
    card.className = 'card';
    card.innerHTML = `<div class="avatar" style="background:${gradient(a)}">${esc(initials(cleanName(a)))}</div>
      <div><div class="name" title="${esc(a)}">${esc(cleanName(a))}</div>
      <div class="meta">${esc(artistCategory(a))} · ${n} song${n === 1 ? '' : 's'}</div></div>`;
    card.onclick = () => go({ type: 'artist', name: a });
    frag.appendChild(card);
  }
  grid.appendChild(frag);
  grid.scrollTop = 0;
}

// ---- virtual track list ----
const ROW_H = 52;
function renderList() {
  $('artistGrid').classList.add('hidden');
  $('trackList').classList.remove('hidden');
  $('listInner').style.height = state.visible.length * ROW_H + 'px';
  $('listScroll').scrollTop = 0;
  drawRows();
}

function drawRows() {
  const scroller = $('listScroll');
  const inner = $('listInner');
  const start = Math.max(0, Math.floor(scroller.scrollTop / ROW_H) - 8);
  const end = Math.min(state.visible.length, Math.ceil((scroller.scrollTop + scroller.clientHeight) / ROW_H) + 8);
  const cur = state.current && state.current.path;
  let html = '';
  for (let i = start; i < end; i++) {
    const t = state.visible[i];
    const playing = t.path === cur;
    const num = playing ? `<span class="n eq"><i></i><i></i><i></i></span>` : `<span class="n">${i + 1}</span>`;
    html += `<div class="row${playing ? ' playing' : ''}" style="top:${i * ROW_H}px" data-i="${i}">
      <div class="num">${num}<button class="pbtn" data-play="${i}" title="Play"><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" class="fill"/></svg></button></div>
      <div class="cell"><div class="t-title">${esc(t.title)}</div>${t.album ? `<div class="t-sub">${esc(t.album)}</div>` : ''}</div>
      <div class="cell"><button class="artist-link" data-artist="${esc(t.artist)}">${esc(cleanName(t.artist))}</button></div>
      <div class="cell"><span class="chip" style="border-color:${CAT_COLORS[t.category] || '#444'}55">${esc(artistCategory(t.artist))}</span></div>
      <div class="dur">${t.duration ? fmt(t.duration) : ''}</div>
    </div>`;
  }
  inner.innerHTML = html;
  inner.classList.toggle('paused', audio.paused);
}

$('listScroll').addEventListener('scroll', () => requestAnimationFrame(drawRows));
window.addEventListener('resize', () => { if (!$('trackList').classList.contains('hidden')) drawRows(); });
$('listInner').addEventListener('click', (e) => {
  const artistBtn = e.target.closest('[data-artist]');
  if (artistBtn) { go({ type: 'artist', name: artistBtn.dataset.artist }); return; }
  const p = e.target.closest('[data-play]');
  if (p) playFrom(state.visible, +p.dataset.play);
});
$('listInner').addEventListener('dblclick', (e) => {
  if (e.target.closest('[data-artist]')) return;
  const row = e.target.closest('.row');
  if (row) playFrom(state.visible, +row.dataset.i);
});

// ---------------- playback ----------------
function buildOrder(startIndex) {
  const n = state.queue.length;
  const idx = [...Array(n).keys()];
  if (state.shuffle) {
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    if (startIndex != null) { const k = idx.indexOf(startIndex); [idx[0], idx[k]] = [idx[k], idx[0]]; }
    state.order = idx; state.pos = 0;
  } else {
    state.order = idx; state.pos = startIndex == null ? 0 : startIndex;
  }
}

function playFrom(list, index, shuffle) {
  if (!list.length) return;
  if (shuffle != null) { state.shuffle = shuffle; $('shuffleBtn').classList.toggle('on', state.shuffle); }
  state.queue = list.slice();
  buildOrder(shuffle && index == null ? Math.floor(Math.random() * list.length) : (index || 0));
  loadCurrent(true);
}

function loadCurrent(autoplay) {
  const t = state.queue[state.order[state.pos]];
  if (!t) return;
  state.current = t;
  audio.src = mediaUrl(t.path);
  if (autoplay) audio.play().catch(err => { if (err.name !== 'AbortError') onPlayError(); });
  $('nowTitle').textContent = t.title;
  $('nowArtist').textContent = t.displayArtist && t.displayArtist !== t.artist ? t.displayArtist : cleanName(t.artist);
  document.title = `${t.title} · ${cleanName(t.artist)}`;
  setCover(t);
  updateMediaSession(t);
  drawRows();
}

let coverToken = 0;
async function setCover(t) {
  const token = ++coverToken;
  const img = $('coverImg');
  img.classList.add('hidden');
  $('cover').style.background = gradient(t.artist);
  $('coverInitials').textContent = initials(cleanName(t.artist));
  $('coverInitials').classList.remove('hidden');
  const url = await api.cover(t.path).catch(() => null);
  if (token !== coverToken) return;
  if (url) {
    img.src = url;
    img.classList.remove('hidden');
    $('coverInitials').classList.add('hidden');
  }
  updateMediaSession(t, url);
}

let errorSkips = 0;
function onPlayError() {
  if (!state.current) return;
  toast(`Can't play "${state.current.title}" – skipping`);
  if (++errorSkips > 5) { errorSkips = 0; return; }
  setTimeout(() => next(true), 600);
}
audio.addEventListener('error', onPlayError);
audio.addEventListener('playing', () => { errorSkips = 0; });

function togglePlay() {
  if (!state.current) {
    if (state.visible.length) playFrom(state.visible, 0);
    return;
  }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (auto && state.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  if (state.pos < state.order.length - 1) state.pos++;
  else if (state.repeat === 'all' || !auto) { if (state.shuffle) buildOrder(null); else state.pos = 0; }
  else { audio.pause(); audio.currentTime = 0; return; }
  loadCurrent(true);
}

function previous() {
  if (!state.queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  if (state.pos > 0) state.pos--;
  else state.pos = state.repeat === 'all' ? state.order.length - 1 : 0;
  loadCurrent(true);
}

function stop() { audio.pause(); audio.currentTime = 0; }

audio.addEventListener('ended', () => next(true));
audio.addEventListener('play', syncPlayIcon);
audio.addEventListener('pause', syncPlayIcon);
audio.addEventListener('loadedmetadata', () => {
  $('durTime').textContent = fmt(audio.duration);
  if (state.current && !state.current.duration && isFinite(audio.duration)) state.current.duration = audio.duration;
});
let seeking = false;
audio.addEventListener('timeupdate', () => {
  if (seeking) return;
  const d = audio.duration;
  $('curTime').textContent = fmt(audio.currentTime);
  $('seekBar').value = d ? Math.round((audio.currentTime / d) * 1000) : 0;
  setFill($('seekBar'));
  if ('mediaSession' in navigator && d && isFinite(d)) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(audio.currentTime, d), playbackRate: 1 }); } catch (_) {}
  }
});

function syncPlayIcon() {
  $('playIcon').innerHTML = audio.paused
    ? '<path d="M7 4l13 8-13 8z" class="fill"/>'
    : '<rect x="6" y="4" width="4" height="16" rx="1" class="fill"/><rect x="14" y="4" width="4" height="16" rx="1" class="fill"/>';
  $('listInner').classList.toggle('paused', audio.paused);
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
}

$('seekBar').addEventListener('input', () => {
  seeking = true; setFill($('seekBar'));
  if (audio.duration) $('curTime').textContent = fmt(($('seekBar').value / 1000) * audio.duration);
});
$('seekBar').addEventListener('change', () => {
  if (audio.duration) audio.currentTime = ($('seekBar').value / 1000) * audio.duration;
  seeking = false;
});

function setVolume(v, save = true) {
  audio.volume = Math.max(0, Math.min(1, v));
  $('volBar').value = Math.round(audio.volume * 100);
  setFill($('volBar'));
  $('volWave1').style.opacity = audio.volume > 0 && !audio.muted ? 1 : 0.2;
  $('volWave2').style.opacity = audio.volume > 0.5 && !audio.muted ? 1 : 0.2;
  if (save) { clearTimeout(setVolume.t); setVolume.t = setTimeout(() => api.setSettings({ volume: audio.volume }), 400); }
}
$('volBar').addEventListener('input', () => { audio.muted = false; setVolume($('volBar').value / 100); });
$('muteBtn').onclick = () => { audio.muted = !audio.muted; setVolume(audio.volume, false); $('muteBtn').classList.toggle('on', audio.muted); };

$('playBtn').onclick = togglePlay;
$('nextBtn').onclick = () => next(false);
$('prevBtn').onclick = previous;
$('shuffleBtn').onclick = () => {
  state.shuffle = !state.shuffle;
  $('shuffleBtn').classList.toggle('on', state.shuffle);
  if (state.queue.length && state.current) {
    const curIdx = state.queue.indexOf(state.current);
    if (state.shuffle) buildOrder(curIdx); else { state.order = [...state.queue.keys()]; state.pos = curIdx; }
  }
};
$('repeatBtn').onclick = () => {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  $('repeatBtn').classList.toggle('on', state.repeat !== 'off');
  $('repeatOne').classList.toggle('hidden', state.repeat !== 'one');
  $('repeatBtn').title = 'Repeat: ' + state.repeat;
};
$('nowArtist').onclick = () => { if (state.current) go({ type: 'artist', name: state.current.artist }); };
$('playAllBtn').onclick = () => playFrom(state.visible, 0, false);
$('shuffleAllBtn').onclick = () => playFrom(state.visible, null, true);

// ---------------- media keys ----------------
// Keys arrive from the global shortcuts (main process) and from Windows' media controls.
// A short debounce stops one key press from being handled twice.
const lastKey = {};
function mediaAction(action) {
  const now = Date.now();
  if (now - (lastKey[action] || 0) < 350) return;
  lastKey[action] = now;
  if (action === 'playpause') togglePlay();
  else if (action === 'play') { if (audio.paused) togglePlay(); }
  else if (action === 'pause') audio.pause();
  else if (action === 'next') next(false);
  else if (action === 'previous') previous();
  else if (action === 'stop') stop();
}
api.onMediaKey(mediaAction);

function updateMediaSession(t, artwork) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title,
    artist: t.displayArtist || cleanName(t.artist),
    album: t.album || artistCategory(t.artist),
    artwork: artwork ? [{ src: artwork, sizes: '400x400' }] : []
  });
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => mediaAction('play'));
  ms.setActionHandler('pause', () => mediaAction('pause'));
  ms.setActionHandler('nexttrack', () => mediaAction('next'));
  ms.setActionHandler('previoustrack', () => mediaAction('previous'));
  try { ms.setActionHandler('stop', () => mediaAction('stop')); } catch (_) {}
  try { ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime; }); } catch (_) {}
}

document.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input[type=text], input[type=search], select');
  if (typing) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.ctrlKey && e.code === 'ArrowRight') next(false);
  else if (e.ctrlKey && e.code === 'ArrowLeft') previous();
  else if (e.ctrlKey && e.code === 'KeyF') { e.preventDefault(); $('search').focus(); }
});

// ---------------- navigation & search ----------------
document.querySelectorAll('#mainNav .nav-item').forEach(b => { b.onclick = () => go({ type: b.dataset.view }, true); });
$('backBtn').onclick = back;
document.querySelectorAll('#segTabs button').forEach(b => { b.onclick = () => { state.tab = b.dataset.tab; render(); }; });
let searchTimer = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.search = $('search').value; render(); }, 120);
});
$('catSelect').addEventListener('change', async () => {
  const artist = state.view.name;
  const lib = await api.setCategory(artist, $('catSelect').value);
  applyLibrary(lib);
  toast(`${cleanName(artist)} moved to ${$('catSelect').value}`);
});

// ---------------- scan ----------------
async function scan() {
  if (state.scanning) return;
  if (!state.lib.root) { openSettings(); return; }
  state.scanning = true;
  const btn = $('scanBtn');
  btn.disabled = true; btn.classList.add('spin');
  $('scanProgress').classList.remove('hidden');
  try {
    const { result, library } = await api.scan();
    applyLibrary(library);
    const parts = [];
    parts.push(result.added ? `${result.added} new song${result.added === 1 ? '' : 's'}` : 'No new songs');
    if (result.newArtists) parts.push(`${result.newArtists} new artist${result.newArtists === 1 ? '' : 's'} sorted`);
    if (result.removed) parts.push(`${result.removed} removed`);
    toast(parts.join(' · '), 5000);
  } catch (e) {
    toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 6000);
  } finally {
    state.scanning = false;
    btn.disabled = false; btn.classList.remove('spin');
    $('scanLabel').textContent = 'Scan library for changes';
    $('scanProgress').classList.add('hidden');
    $('scanBar').style.width = '0';
  }
}
$('scanBtn').onclick = scan;
api.onScanProgress((p) => {
  $('scanLabel').textContent = p.message;
  $('scanBar').style.width = p.total ? Math.round((p.done / p.total) * 100) + '%' : '15%';
});

// ---------------- updates ----------------
let updateState = 'idle';
$('updateBtn').onclick = () => {
  if (updateState === 'available') { api.downloadUpdate(); return; }
  if (updateState === 'downloaded') { api.installUpdate(); return; }
  if (updateState === 'checking' || updateState === 'downloading') return;
  userChecked = true;
  api.checkForUpdates();
};
let userChecked = false;
api.onUpdateStatus((s) => {
  updateState = s.state;
  const btn = $('updateBtn'), label = $('updateLabel');
  btn.classList.remove('spin', 'highlight');
  $('updateBadge').classList.add('hidden');
  switch (s.state) {
    case 'checking': label.textContent = 'Checking for updates…'; btn.classList.add('spin'); break;
    case 'available':
      label.textContent = `Update ${s.version} available – install`;
      btn.classList.add('highlight'); $('updateBadge').classList.remove('hidden');
      break;
    case 'downloading': label.textContent = `Downloading update ${s.percent}%`; btn.classList.add('spin'); break;
    case 'downloaded': label.textContent = 'Restart to finish updating'; btn.classList.add('highlight'); break;
    case 'none':
      label.textContent = 'Check for updates';
      if (userChecked) toast("You're on the latest version");
      updateState = 'idle';
      break;
    case 'dev': label.textContent = 'Check for updates'; toast(s.message); updateState = 'idle'; break;
    case 'error':
      label.textContent = 'Check for updates';
      if (userChecked) toast('Update check failed: ' + (s.message || 'unknown error'), 6000);
      updateState = 'idle';
      break;
  }
  if (s.state === 'none' || s.state === 'error' || s.state === 'dev') userChecked = false;
});

// ---------------- settings ----------------
function openSettings() {
  $('pathInput').value = state.lib.root || state.settings.libraryPath || '';
  $('onlineChk').checked = state.settings.onlineLookup !== false;
  $('settingsError').classList.add('hidden');
  $('settingsModal').classList.remove('hidden');
  setTimeout(() => $('pathInput').focus(), 50);
}
function closeSettings() { $('settingsModal').classList.add('hidden'); }
$('settingsBtn').onclick = openSettings;
$('cancelSettings').onclick = closeSettings;
$('settingsModal').addEventListener('mousedown', (e) => { if (e.target === $('settingsModal')) closeSettings(); });
$('browseBtn').onclick = async () => {
  const p = await api.chooseFolder();
  if (p) $('pathInput').value = p;
};
$('saveSettings').onclick = async () => {
  const err = $('settingsError');
  err.classList.add('hidden');
  try {
    state.settings = await api.setSettings({ onlineLookup: $('onlineChk').checked });
    const changed = $('pathInput').value.trim() !== state.lib.root;
    const lib = await api.setLibraryPath($('pathInput').value);
    applyLibrary(lib);
    closeSettings();
    if (changed || !lib.tracks.length) scan();
  } catch (e) {
    err.textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    err.classList.remove('hidden');
  }
};
$('pathInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('saveSettings').click(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });

// ---------------- start ----------------
(async function init() {
  const info = await api.info();
  state.categories = info.categories;
  state.settings = info.settings;
  $('version').textContent = 'v' + info.version;
  setVolume(typeof info.settings.volume === 'number' ? info.settings.volume : 0.8, false);
  setFill($('seekBar'));
  applyLibrary(await api.getLibrary());
  if (!state.lib.root) openSettings();
})();

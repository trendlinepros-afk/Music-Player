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
  byPath: new Map(),
  playlists: [],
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
  state.byPath = new Map(lib.tracks.map(t => [t.path, t]));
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
  $('countPlaylists').textContent = state.playlists.length || '';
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
    const on = (el.dataset.view && (el.dataset.view === v.type || (v.type === 'playlist' && el.dataset.view === 'playlists'))) || (el.dataset.category && v.type === 'category' && el.dataset.category === v.name);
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
  for (const id of ['renamePlBtn', 'deletePlBtn', 'newPlBtn', 'newChatBtn']) $(id).classList.add('hidden');
  const isChat = v.type === 'assistant';
  $('chatView').classList.toggle('hidden', !isChat);
  $('playAllBtn').classList.toggle('hidden', isChat || v.type === 'playlists');
  $('shuffleAllBtn').classList.toggle('hidden', isChat || v.type === 'playlists');
  document.querySelector('.search').classList.toggle('hidden', isChat);
  const all = state.lib.tracks;

  if (isChat) {
    $('viewTitle').textContent = 'Song Assistant';
    $('viewEyebrow').textContent = 'AI playlists';
    $('newChatBtn').classList.remove('hidden');
    $('viewMeta').textContent = '';
    $('trackList').classList.add('hidden');
    $('artistGrid').classList.add('hidden');
    $('emptyState').classList.add('hidden');
    renderChatWelcome();
    setTimeout(() => $('chatText').focus(), 30);
    return;
  }
  if (v.type === 'playlists') {
    $('viewTitle').textContent = 'Playlists';
    $('viewEyebrow').textContent = '';
    $('newPlBtn').classList.remove('hidden');
    const pls = state.playlists.filter(p => !q || p.name.toLowerCase().includes(q));
    $('viewMeta').textContent = `${state.playlists.length} playlist${state.playlists.length === 1 ? '' : 's'}${state.playlists.length > 1 && !q ? ' · drag to reorder' : ''}`;
    $('emptyState').classList.add('hidden');
    renderPlaylistGrid(pls);
    return;
  }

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
  } else if (v.type === 'playlist') {
    const pl = state.playlists.find(p => p.id === v.id);
    if (!pl) { state.history = []; state.view = { type: 'playlists' }; render(); return; }
    title = pl.name; eyebrow = 'Playlist';
    tracks = pl.tracks.map(p => state.byPath.get(p)).filter(Boolean);
    $('renamePlBtn').classList.remove('hidden');
    $('deletePlBtn').classList.remove('hidden');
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
    $('viewMeta').textContent = `${state.visible.length} song${state.visible.length === 1 ? '' : 's'}${secs ? ' · ' + fmt(secs) : ''}${v.type === 'playlist' && state.visible.length > 1 && !q ? ' · drag ⠿ to reorder' : ''}`;
  }

  const empty = $('emptyState');
  if (!state.lib.root) {
    showEmpty('<h3>Welcome!</h3><p>Point the app at your music folder (for example your network share) to get started.</p><button class="btn primary" id="emptySetup">Choose music folder</button>');
    $('emptySetup').onclick = openSettings;
  } else if (!all.length) {
    showEmpty(`<h3>No music yet</h3><p>Scan <b>${esc(state.lib.root)}</b> to load your library and sort it into categories.</p><button class="btn primary" id="emptyScan">Scan library</button>`);
    $('emptyScan').onclick = scan;
  } else if (v.type === 'playlist' && !state.visible.length && !q) {
    showEmpty('<h3>This playlist is empty</h3><p>Play a song and press the <b>+</b> button next to repeat, or right-click any song, to add it here.</p>');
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
  const inPlaylist = state.view.type === 'playlist';
  const canDrag = inPlaylist && !state.search.trim();
  let html = '';
  for (let i = start; i < end; i++) {
    const t = state.visible[i];
    const playing = t.path === cur;
    const num = playing ? `<span class="n eq"><i></i><i></i><i></i></span>` : `<span class="n">${i + 1}</span>`;
    html += `<div class="row${playing ? ' playing' : ''}${songDrag && songDrag.from === i ? ' drag-src' : ''}" style="top:${i * ROW_H}px" data-i="${i}">
      <div class="num${canDrag ? ' has-grip' : ''}">${canDrag ? '<span class="grip" data-grip="' + i + '" title="Drag to reorder"><svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.3" class="fill"/><circle cx="15" cy="6" r="1.3" class="fill"/><circle cx="9" cy="12" r="1.3" class="fill"/><circle cx="15" cy="12" r="1.3" class="fill"/><circle cx="9" cy="18" r="1.3" class="fill"/><circle cx="15" cy="18" r="1.3" class="fill"/></svg></span>' : ''}${num}<button class="pbtn" data-play="${i}" title="Play"><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" class="fill"/></svg></button></div>
      <div class="cell"><div class="t-title">${esc(t.title)}</div>${t.album ? `<div class="t-sub">${esc(t.album)}</div>` : ''}</div>
      <div class="cell"><button class="artist-link" data-artist="${esc(t.artist)}">${esc(cleanName(t.artist))}</button></div>
      <div class="cell"><span class="chip" style="border-color:${CAT_COLORS[t.category] || '#444'}55">${esc(artistCategory(t.artist))}</span></div>
      <div class="tools">
        <button class="rbtn" data-add="${i}" title="Add to playlist"><svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg></button>
        ${inPlaylist ? `<button class="rbtn" data-remove="${i}" title="Remove from this playlist"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>` : ''}
        <span class="dur">${t.duration ? fmt(t.duration) : ''}</span>
      </div>
    </div>`;
  }
  inner.innerHTML = html;
  inner.classList.toggle('paused', audio.paused);
  if (songDrag) inner.appendChild(songDrag.line);
}

// ---- drag songs to reorder inside a playlist ----
let songDrag = null;
$('listInner').addEventListener('mousedown', (e) => {
  const grip = e.target.closest('[data-grip]');
  if (!grip || e.button !== 0) return;
  e.preventDefault();
  const line = document.createElement('div');
  line.className = 'drop-line';
  songDrag = { from: +grip.dataset.grip, to: +grip.dataset.grip, line, y: e.clientY, timer: null };
  document.body.classList.add('dragging-song');
  moveSongDrag(e.clientY);
  songDrag.timer = setInterval(() => {
    // auto-scroll while dragging near the top / bottom edge
    const sc = $('listScroll').getBoundingClientRect();
    const edge = 50;
    let dy = 0;
    if (songDrag.y < sc.top + edge) dy = -Math.ceil((sc.top + edge - songDrag.y) / 4);
    else if (songDrag.y > sc.bottom - edge) dy = Math.ceil((songDrag.y - (sc.bottom - edge)) / 4);
    if (dy) { $('listScroll').scrollTop += dy; moveSongDrag(songDrag.y); }
  }, 16);
  drawRows();
});
function moveSongDrag(clientY) {
  if (!songDrag) return;
  songDrag.y = clientY;
  const top = $('listInner').getBoundingClientRect().top;
  songDrag.to = Math.max(0, Math.min(state.visible.length, Math.round((clientY - top) / ROW_H)));
  songDrag.line.style.top = (songDrag.to * ROW_H - 1) + 'px';
}
document.addEventListener('mousemove', (e) => { if (songDrag) moveSongDrag(e.clientY); });
document.addEventListener('mouseup', async () => {
  if (!songDrag) return;
  const { from, to, timer } = songDrag;
  clearInterval(timer);
  songDrag = null;
  document.body.classList.remove('dragging-song');
  if (to === from || to === from + 1 || state.view.type !== 'playlist') { drawRows(); return; }
  const list = state.visible.slice();
  const [moved] = list.splice(from, 1);
  list.splice(to > from ? to - 1 : to, 0, moved);
  state.visible = list;
  drawRows();
  const pl = state.playlists.find(p => p.id === state.view.id);
  if (!pl) return;
  const shown = new Set(list.map(t => t.path));
  const missing = pl.tracks.filter(p => !shown.has(p)); // files no longer in the library keep their spot at the end
  setPlaylists(await api.playlists.setTracks(pl.id, list.map(t => t.path).concat(missing)));
});

$('listScroll').addEventListener('scroll', () => requestAnimationFrame(drawRows));
window.addEventListener('resize', () => { if (!$('trackList').classList.contains('hidden')) drawRows(); });
$('listInner').addEventListener('click', (e) => {
  const artistBtn = e.target.closest('[data-artist]');
  if (artistBtn) { go({ type: 'artist', name: artistBtn.dataset.artist }); return; }
  const p = e.target.closest('[data-play]');
  if (p) { playFrom(state.visible, +p.dataset.play); return; }
  const add = e.target.closest('[data-add]');
  if (add) { openAddModal([state.visible[+add.dataset.add]]); return; }
  const rm = e.target.closest('[data-remove]');
  if (rm) removeFromCurrentPlaylist(state.visible[+rm.dataset.remove]);
});
$('listInner').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  e.preventDefault();
  openAddModal([state.visible[+row.dataset.i]]);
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
  const typing = e.target.matches('input, textarea, select');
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
  refreshKeyStatus();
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
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeSettings(); closeAddModal(); closePrompt(null);
});

// ---------------- playlists ----------------
const PL_ICON = '<svg viewBox="0 0 24 24"><path d="M3 6h13"/><path d="M3 12h13"/><path d="M3 18h8"/><circle cx="18" cy="17" r="3"/><path d="M21 17V6"/></svg>';
function plGradient(p) { return gradient('pl' + p.id); }
function plCount(p) { return p.tracks.filter(x => state.byPath.has(x)).length; }

function setPlaylists(list) {
  state.playlists = list;
  renderSidebar();
  if (state.view.type === 'playlists' || state.view.type === 'playlist') {
    const top = $('listScroll').scrollTop;
    render();
    $('listScroll').scrollTop = top;
    drawRows();
  }
  if (!$('addModal').classList.contains('hidden')) renderAddPicker();
}

function renderPlaylistGrid(pls) {
  $('trackList').classList.add('hidden');
  const grid = $('artistGrid');
  grid.classList.remove('hidden');
  grid.innerHTML = '';
  const add = document.createElement('button');
  add.className = 'card new-card';
  add.innerHTML = `<div class="pl-cover"><svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg></div>
    <div><div class="name">New playlist</div><div class="meta">Create an empty playlist</div></div>`;
  add.onclick = newPlaylist;
  grid.appendChild(add);
  const canDrag = pls.length === state.playlists.length;
  for (const p of pls) {
    const n = plCount(p);
    const card = document.createElement('button');
    card.className = 'card';
    card.dataset.pl = p.id;
    if (canDrag) {
      card.draggable = true;
      card.title = 'Drag to reorder';
    }
    card.innerHTML = `<div class="pl-cover" style="background:${plGradient(p)}">${PL_ICON}</div>
      <div><div class="name" title="${esc(p.name)}">${esc(p.name)}</div>
      <div class="meta">${n} song${n === 1 ? '' : 's'}</div></div>`;
    card.onclick = () => go({ type: 'playlist', id: p.id });
    grid.appendChild(card);
  }
  grid.scrollTop = 0;
}

// ---- drag playlist cards to reorder playlists ----
let cardDrag = null;
function clearDropMarks() { document.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after')); }
$('artistGrid').addEventListener('dragstart', (e) => {
  const card = e.target.closest('[data-pl]');
  if (!card) return;
  cardDrag = card.dataset.pl;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', cardDrag);
  setTimeout(() => card.classList.add('drag-src'), 0);
});
$('artistGrid').addEventListener('dragover', (e) => {
  if (!cardDrag) return;
  const card = e.target.closest('[data-pl]');
  e.preventDefault();
  clearDropMarks();
  if (!card || card.dataset.pl === cardDrag) return;
  const r = card.getBoundingClientRect();
  card.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
});
$('artistGrid').addEventListener('drop', async (e) => {
  if (!cardDrag) return;
  e.preventDefault();
  const card = e.target.closest('[data-pl]');
  const dragged = cardDrag;
  const after = card && card.classList.contains('drop-after');
  clearDropMarks();
  if (!card || card.dataset.pl === dragged) return;
  const ids = state.playlists.map(p => p.id).filter(id => id !== dragged);
  let at = ids.indexOf(card.dataset.pl);
  if (after) at++;
  ids.splice(at, 0, dragged);
  setPlaylists(await api.playlists.reorder(ids));
});
$('artistGrid').addEventListener('dragend', () => {
  cardDrag = null;
  clearDropMarks();
  document.querySelectorAll('.drag-src').forEach(el => el.classList.remove('drag-src'));
});

async function newPlaylist() {
  const name = await askText({ title: 'New playlist', value: '', ok: 'Create', placeholder: 'Playlist name' });
  if (!name) return;
  const r = await api.playlists.create(name, []);
  setPlaylists(r.playlists);
  go({ type: 'playlist', id: r.playlist.id });
}
$('newPlBtn').onclick = newPlaylist;
$('renamePlBtn').onclick = async () => {
  const pl = state.playlists.find(p => p.id === state.view.id);
  if (!pl) return;
  const name = await askText({ title: 'Rename playlist', value: pl.name, ok: 'Rename' });
  if (!name || name === pl.name) return;
  setPlaylists(await api.playlists.rename(pl.id, name));
};
$('deletePlBtn').onclick = async () => {
  const pl = state.playlists.find(p => p.id === state.view.id);
  if (!pl) return;
  const ok = await askText({ title: 'Delete playlist?', text: `"${pl.name}" will be deleted. Your music files are not touched.`, ok: 'Delete', confirm: true });
  if (!ok) return;
  const list = await api.playlists.remove(pl.id);
  state.history = [];
  state.view = { type: 'playlists' };
  setPlaylists(list);
  render();
  toast(`Deleted "${pl.name}"`);
};
async function removeFromCurrentPlaylist(t) {
  if (!t || state.view.type !== 'playlist') return;
  setPlaylists(await api.playlists.removeTracks(state.view.id, [t.path]));
}

// ---- add to playlist dialog ----
let addTracks = [];
function openAddModal(tracks) {
  addTracks = (tracks || []).filter(Boolean);
  if (!addTracks.length) { toast('Play a song first, then press + to add it to a playlist'); return; }
  $('addWhat').textContent = addTracks.length === 1
    ? `${addTracks[0].title} · ${cleanName(addTracks[0].artist)}`
    : `${addTracks.length} songs`;
  $('newPlName').value = '';
  renderAddPicker();
  $('addModal').classList.remove('hidden');
}
function closeAddModal() { $('addModal').classList.add('hidden'); }
function renderAddPicker() {
  const box = $('plPick');
  box.innerHTML = '';
  if (!state.playlists.length) {
    box.innerHTML = '<div class="muted" style="padding:6px 2px">No playlists yet. Create one below.</div>';
    return;
  }
  for (const p of state.playlists) {
    const has = addTracks.length === 1 && p.tracks.includes(addTracks[0].path);
    const b = document.createElement('button');
    b.className = 'pl-opt' + (has ? ' has' : '');
    b.innerHTML = `<i class="sw" style="background:${plGradient(p)}"></i>
      <span class="nm"><b>${esc(p.name)}</b><small>${plCount(p)} song${plCount(p) === 1 ? "" : "s"}</small></span>
      <span class="state">${has ? '✓ Added' : 'Add'}</span>`;
    b.onclick = async () => {
      if (has) return;
      const r = await api.playlists.add(p.id, addTracks.map(t => t.path));
      setPlaylists(r.playlists);
      toast(r.added ? `Added to "${p.name}"` : `Already in "${p.name}"`);
    };
    box.appendChild(b);
  }
}
async function createAndAdd() {
  const name = $('newPlName').value.trim();
  if (!name) { $('newPlName').focus(); return; }
  const r = await api.playlists.create(name, addTracks.map(t => t.path));
  setPlaylists(r.playlists);
  $('newPlName').value = '';
  toast(`Created "${r.playlist.name}"`);
}
$('createAndAdd').onclick = createAndAdd;
$('newPlName').addEventListener('keydown', (e) => { if (e.key === 'Enter') createAndAdd(); });
$('closeAdd').onclick = closeAddModal;
$('addModal').addEventListener('mousedown', (e) => { if (e.target === $('addModal')) closeAddModal(); });
$('addToPlBtn').onclick = () => openAddModal(state.current ? [state.current] : []);

// ---- small text / confirm prompt ----
let promptResolve = null;
function askText({ title, text = '', value = '', ok = 'OK', placeholder = '', confirm = false }) {
  $('promptTitle').textContent = title;
  $('promptText').textContent = text;
  $('promptText').classList.toggle('hidden', !text);
  $('promptInput').classList.toggle('hidden', confirm);
  $('promptInput').value = value;
  $('promptInput').placeholder = placeholder;
  $('promptOk').textContent = ok;
  $('promptOk').classList.toggle('danger-fill', confirm);
  $('promptModal').classList.remove('hidden');
  setTimeout(() => { if (!confirm) { $('promptInput').focus(); $('promptInput').select(); } }, 30);
  return new Promise(res => { promptResolve = (v) => res(confirm ? v !== null : v); });
}
function closePrompt(v) {
  if ($('promptModal').classList.contains('hidden')) return;
  $('promptModal').classList.add('hidden');
  const r = promptResolve; promptResolve = null;
  if (r) r(v);
}
$('promptOk').onclick = () => closePrompt($('promptInput').classList.contains('hidden') ? '' : ($('promptInput').value.trim() || null));
$('promptCancel').onclick = () => closePrompt(null);
$('promptInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('promptOk').click(); });
$('promptModal').addEventListener('mousedown', (e) => { if (e.target === $('promptModal')) closePrompt(null); });

// ---------------- DeepSeek key (settings) ----------------
let keyState = { hasKey: false, masked: '' };
async function refreshKeyStatus() {
  keyState = await api.ai.keyStatus();
  showKeyUi(!keyState.hasKey);
}
function showKeyUi(editing) {
  $('keySaved').classList.toggle('hidden', editing);
  $('keyEdit').classList.toggle('hidden', !editing);
  $('cancelKeyBtn').classList.toggle('hidden', !keyState.hasKey);
  $('keyMasked').textContent = keyState.hasKey ? `Saved key ${keyState.masked}` : '';
  $('keyInput').value = '';
  const w = $('chatLog').querySelector('.chat-welcome');
  if (w) { w.remove(); renderChatWelcome(); }
}
$('editKeyBtn').onclick = () => { showKeyUi(true); $('keyInput').focus(); };
$('cancelKeyBtn').onclick = () => showKeyUi(false);
$('saveKeyBtn').onclick = async () => {
  try {
    keyState = await api.ai.setKey($('keyInput').value);
    showKeyUi(false);
    toast('API key saved');
  } catch (e) {
    $('settingsError').textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    $('settingsError').classList.remove('hidden');
  }
};
$('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('saveKeyBtn').click(); } });
$('deleteKeyBtn').onclick = async () => {
  keyState = await api.ai.deleteKey();
  showKeyUi(true);
  toast('API key deleted');
};

// ---------------- Song Assistant chat ----------------
const SUGGESTIONS = [
  'Late night drive: smooth R&B and slow rap',
  'High energy gym playlist',
  'Chill Sunday morning vibes',
  'Throwback party hits',
  'Sad songs for a rainy day'
];
let chatBusy = false;

function renderChatWelcome() {
  const log = $('chatLog');
  if (log.children.length) return;
  const w = document.createElement('div');
  w.className = 'chat-welcome';
  const needKey = !keyState.hasKey;
  w.innerHTML = `<div class="spark"><svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/></svg></div>
    <h3>What are you in the mood for?</h3>
    <p>Describe a vibe and I'll build a playlist from your library. Then tell me what to change.</p>
    ${needKey ? '<p style="color:#ffb3b3">Add your DeepSeek API key in <b>Settings</b> to start.</p><button class="btn primary" id="chatOpenSettings">Open Settings</button>' : ''}
    <div class="suggest">${SUGGESTIONS.map(s => `<button data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
  log.appendChild(w);
  const os = $('chatOpenSettings');
  if (os) os.onclick = openSettings;
  w.querySelectorAll('[data-suggest]').forEach(b => { b.onclick = () => sendChat(b.dataset.suggest); });
}

function chatScrollDown() { const sc = $('chatScroll'); sc.scrollTop = sc.scrollHeight; }
function addMsg(cls, text) {
  const welcome = $('chatLog').querySelector('.chat-welcome');
  if (welcome) welcome.remove();
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.textContent = text;
  $('chatLog').appendChild(d);
  chatScrollDown();
  return d;
}
function addPlaylistCards(actions) {
  // one card per playlist touched (last state wins)
  const seen = new Map();
  for (const a of actions) seen.set(a.id, a);
  for (const a of seen.values()) {
    const pl = state.playlists.find(p => p.id === a.id);
    const c = document.createElement('div');
    c.className = 'pl-card';
    if (!pl) {
      c.innerHTML = `<span class="sw" style="background:#444">${PL_ICON}</span><span class="nm"><b>${esc(a.name)}</b><small>Deleted</small></span>`;
    } else {
      const verb = a.type === 'created' ? 'New playlist' : 'Updated';
      c.innerHTML = `<span class="sw" style="background:${plGradient(pl)}">${PL_ICON}</span>
        <span class="nm"><b>${esc(pl.name)}</b><small>${verb} · ${plCount(pl)} songs</small></span>
        <button class="btn" data-open>Open</button>
        <button class="btn primary" data-playpl><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" class="fill"/></svg> Play</button>`;
      c.querySelector('[data-open]').onclick = () => go({ type: 'playlist', id: pl.id });
      c.querySelector('[data-playpl]').onclick = () => {
        const cur = state.playlists.find(p => p.id === pl.id);
        const list = cur ? cur.tracks.map(x => state.byPath.get(x)).filter(Boolean) : [];
        if (list.length) playFrom(list, 0, false);
      };
    }
    $('chatLog').appendChild(c);
  }
  chatScrollDown();
}

const STEP_LABEL = {
  list_tracks: 'Browsing your library…', list_playlists: 'Checking your playlists…', get_playlist: 'Reading the playlist…',
  create_playlist: 'Creating the playlist…', add_to_playlist: 'Adding songs…', remove_from_playlist: 'Removing songs…',
  replace_playlist_tracks: 'Rebuilding the playlist…', rename_playlist: 'Renaming…', delete_playlist: 'Deleting…'
};
let typingEl = null;
api.ai.onStep((tool) => {
  if (typingEl) typingEl.querySelector('span:last-child').textContent = STEP_LABEL[tool] || 'Working…';
});

async function sendChat(text) {
  text = String(text || '').trim();
  if (!text || chatBusy) return;
  if (!keyState.hasKey) { toast('Add your DeepSeek API key in Settings first'); openSettings(); return; }
  chatBusy = true;
  $('chatSend').disabled = true;
  $('chatText').value = '';
  autoGrow();
  addMsg('user', text);
  typingEl = addMsg('bot typing', '');
  typingEl.innerHTML = '<span class="dots"><i></i><i></i><i></i></span><span>Thinking…</span>';
  try {
    const r = await api.ai.send(text);
    typingEl.remove(); typingEl = null;
    setPlaylists(r.playlists);
    if (r.ok) addMsg('bot', r.reply);
    else addMsg('err', r.error);
    if (r.actions && r.actions.length) addPlaylistCards(r.actions);
  } catch (e) {
    if (typingEl) { typingEl.remove(); typingEl = null; }
    addMsg('err', String(e.message || e));
  } finally {
    chatBusy = false;
    $('chatSend').disabled = false;
    $('chatText').focus();
  }
}
function autoGrow() {
  const ta = $('chatText');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
}
$('chatText').addEventListener('input', autoGrow);
$('chatText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat($('chatText').value); }
});
$('chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatText').value); });
$('newChatBtn').onclick = async () => {
  if (chatBusy) return;
  await api.ai.reset();
  $('chatLog').innerHTML = '';
  renderChatWelcome();
  $('chatText').focus();
};

// ---------------- start ----------------
(async function init() {
  const info = await api.info();
  state.categories = info.categories;
  state.settings = info.settings;
  $('version').textContent = 'v' + info.version;
  setVolume(typeof info.settings.volume === 'number' ? info.settings.volume : 0.8, false);
  setFill($('seekBar'));
  state.playlists = await api.playlists.list();
  applyLibrary(await api.getLibrary());
  refreshKeyStatus();
  if (!state.lib.root) openSettings();
})();

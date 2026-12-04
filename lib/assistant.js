'use strict';
// "Song Assistant": a chat with DeepSeek that can browse the library and
// create / edit playlists through tool calls. Runs in the main process so the
// API key never reaches the window.

const crypto = require('crypto');

const API_BASE = process.env.MUSIC_PLAYER_DEEPSEEK_URL || 'https://api.deepseek.com';
const MODEL = 'deepseek-chat';
const MAX_TOOL_ROUNDS = 12;

const trackId = (p) => 't' + crypto.createHash('sha1').update(p).digest('hex').slice(0, 8);
const cleanName = (s) => String(s).replace(/\s*-\s*topic\s*$/i, '').replace(/VEVO$/i, '').trim() || s;
const fmt = (sec) => {
  sec = Math.round(sec || 0);
  return sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '';
};

const TOOLS = [
  {
    name: 'list_tracks',
    description: 'List songs in the user\'s library. Filter by category, artist and/or a text query (matches title, artist, album). Returns lines of "id | title | artist | category | length". Call it as often as needed to find songs.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Exact category name, e.g. "R&B"' },
        artist: { type: 'string', description: 'Artist name (partial match ok)' },
        query: { type: 'string', description: 'Text to search in title / artist / album' },
        limit: { type: 'integer', description: 'Max results (default 300)' }
      }
    }
  },
  {
    name: 'list_playlists',
    description: 'List the user\'s playlists with id, name and song count.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'get_playlist',
    description: 'Show the songs in a playlist.',
    parameters: { type: 'object', properties: { playlist_id: { type: 'string' } }, required: ['playlist_id'] }
  },
  {
    name: 'create_playlist',
    description: 'Create a new playlist with the given song ids (in play order).',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, track_ids: { type: 'array', items: { type: 'string' } } },
      required: ['name', 'track_ids']
    }
  },
  {
    name: 'add_to_playlist',
    description: 'Add songs to the end of an existing playlist.',
    parameters: {
      type: 'object',
      properties: { playlist_id: { type: 'string' }, track_ids: { type: 'array', items: { type: 'string' } } },
      required: ['playlist_id', 'track_ids']
    }
  },
  {
    name: 'remove_from_playlist',
    description: 'Remove songs from a playlist.',
    parameters: {
      type: 'object',
      properties: { playlist_id: { type: 'string' }, track_ids: { type: 'array', items: { type: 'string' } } },
      required: ['playlist_id', 'track_ids']
    }
  },
  {
    name: 'replace_playlist_tracks',
    description: 'Replace all songs in a playlist with this list (use to reorder or rebuild it).',
    parameters: {
      type: 'object',
      properties: { playlist_id: { type: 'string' }, track_ids: { type: 'array', items: { type: 'string' } } },
      required: ['playlist_id', 'track_ids']
    }
  },
  {
    name: 'rename_playlist',
    description: 'Rename a playlist.',
    parameters: {
      type: 'object',
      properties: { playlist_id: { type: 'string' }, name: { type: 'string' } },
      required: ['playlist_id', 'name']
    }
  },
  {
    name: 'delete_playlist',
    description: 'Delete a playlist. Only do this when the user clearly asks for it.',
    parameters: { type: 'object', properties: { playlist_id: { type: 'string' } }, required: ['playlist_id'] }
  }
].map(f => ({ type: 'function', function: f }));

class Assistant {
  /**
   * @param {{getKey:()=>string|null, library:any, playlists:any}} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.history = [];
    this.busy = false;
  }

  reset() { this.history = []; }

  catalog() {
    const snap = this.deps.library.snapshot();
    const byId = new Map();
    const byPath = new Map();
    for (const t of snap.tracks) {
      const id = trackId(t.path);
      const rec = { id, path: t.path, title: t.title, artist: cleanName(t.artist), album: t.album || '', category: t.category, duration: t.duration };
      byId.set(id, rec);
      byPath.set(t.path, rec);
    }
    return { byId, byPath, tracks: [...byId.values()] };
  }

  systemPrompt(cat) {
    const groups = {};
    const counts = {};
    for (const t of cat.tracks) {
      counts[t.artist] = (counts[t.artist] || 0) + 1;
      (groups[t.category] || (groups[t.category] = new Set())).add(t.artist);
    }
    const overview = Object.entries(groups)
      .sort((a, b) => b[1].size - a[1].size)
      .map(([c, artists]) => `${c}: ${[...artists].sort().map(a => `${a} (${counts[a]})`).join(', ')}`)
      .join('\n');
    return [
      'You are Song Assistant inside a Windows music player app. You help the user build and fine-tune playlists from THEIR OWN music library only.',
      'Rules:',
      '- Only use songs that exist in the library. Get song ids with list_tracks before creating or editing a playlist; never invent ids.',
      '- Use your own knowledge of artists and songs to judge vibe, energy, tempo and mood from titles and artists.',
      '- When the user asks for a playlist, actually create it with create_playlist (aim for about 20-30 songs unless they say otherwise, and fewer if the library has few matches). Give it a short, fun name.',
      '- When fine-tuning, edit the playlist you made (add_to_playlist / remove_from_playlist / replace_playlist_tracks / rename_playlist) instead of making a new one, unless asked.',
      '- After changes, reply briefly: what you did and a few highlight songs. Ask at most one short follow-up question. Plain text, no markdown tables.',
      '- Song titles are often YouTube titles; ignore junk like "(Official Video)".',
      '',
      `The library has ${cat.tracks.length} songs. Artists by category (song count in brackets):`,
      overview || '(library is empty – ask the user to scan their library first)'
    ].join('\n');
  }

  runTool(name, args, cat, actions) {
    const pl = this.deps.playlists;
    const ids = (arr) => {
      const paths = [];
      const missing = [];
      for (const id of Array.isArray(arr) ? arr : []) {
        const t = cat.byId.get(String(id).trim());
        if (t) paths.push(t.path); else missing.push(id);
      }
      return { paths, missing };
    };
    const line = (t) => `${t.id} | ${t.title} | ${t.artist} | ${t.category} | ${fmt(t.duration)}`;
    const note = (missing) => missing.length ? ` (ignored ${missing.length} unknown ids)` : '';

    switch (name) {
      case 'list_tracks': {
        const c = (args.category || '').toLowerCase();
        const a = (args.artist || '').toLowerCase();
        const q = (args.query || '').toLowerCase();
        const limit = Math.min(Math.max(parseInt(args.limit, 10) || 300, 1), 600);
        const rows = cat.tracks.filter(t =>
          (!c || t.category.toLowerCase() === c) &&
          (!a || t.artist.toLowerCase().includes(a)) &&
          (!q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)));
        if (!rows.length) return 'No matching songs.';
        return `${rows.length} songs${rows.length > limit ? ` (showing first ${limit})` : ''}:\n` + rows.slice(0, limit).map(line).join('\n');
      }
      case 'list_playlists': {
        const all = pl.list();
        if (!all.length) return 'No playlists yet.';
        return all.map(p => `${p.id} | ${p.name} | ${p.tracks.length} songs`).join('\n');
      }
      case 'get_playlist': {
        const p = pl.get(args.playlist_id);
        const rows = p.tracks.map(x => cat.byPath.get(x)).filter(Boolean);
        return `Playlist "${p.name}" (${rows.length} songs):\n` + (rows.map(line).join('\n') || '(empty)');
      }
      case 'create_playlist': {
        const { paths, missing } = ids(args.track_ids);
        const p = pl.create(args.name, paths);
        actions.push({ type: 'created', id: p.id, name: p.name, count: p.tracks.length });
        return `Created playlist "${p.name}" id=${p.id} with ${p.tracks.length} songs${note(missing)}.`;
      }
      case 'add_to_playlist': {
        const { paths, missing } = ids(args.track_ids);
        const r = pl.addTracks(args.playlist_id, paths);
        actions.push({ type: 'updated', id: r.playlist.id, name: r.playlist.name, count: r.playlist.tracks.length, detail: `+${r.added}` });
        return `Added ${r.added} songs. "${r.playlist.name}" now has ${r.playlist.tracks.length}${note(missing)}.`;
      }
      case 'remove_from_playlist': {
        const { paths } = ids(args.track_ids);
        const r = pl.removeTracks(args.playlist_id, paths);
        actions.push({ type: 'updated', id: r.playlist.id, name: r.playlist.name, count: r.playlist.tracks.length, detail: `−${r.removed}` });
        return `Removed ${r.removed} songs. "${r.playlist.name}" now has ${r.playlist.tracks.length}.`;
      }
      case 'replace_playlist_tracks': {
        const { paths, missing } = ids(args.track_ids);
        const p = pl.setTracks(args.playlist_id, paths);
        actions.push({ type: 'updated', id: p.id, name: p.name, count: p.tracks.length, detail: 'rebuilt' });
        return `"${p.name}" now has ${p.tracks.length} songs${note(missing)}.`;
      }
      case 'rename_playlist': {
        const p = pl.rename(args.playlist_id, args.name);
        actions.push({ type: 'updated', id: p.id, name: p.name, count: p.tracks.length, detail: 'renamed' });
        return `Renamed to "${p.name}".`;
      }
      case 'delete_playlist': {
        const p = pl.get(args.playlist_id);
        pl.remove(p.id);
        actions.push({ type: 'deleted', id: p.id, name: p.name });
        return `Deleted "${p.name}".`;
      }
      default:
        return `Unknown tool ${name}`;
    }
  }

  async callApi(messages) {
    const key = this.deps.getKey();
    if (!key) throw new Error('Add your DeepSeek API key in Settings first.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120000);
    let res;
    try {
      res = await fetch(`${API_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, temperature: 0.7 }),
        signal: ctrl.signal
      });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'DeepSeek took too long to answer. Try again.' : 'Could not reach DeepSeek. Check your internet connection.');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error.message; } catch (_) {}
      if (res.status === 401) throw new Error('DeepSeek rejected the API key. Check it in Settings.');
      if (res.status === 402) throw new Error('Your DeepSeek account is out of balance.');
      if (res.status === 429) throw new Error('DeepSeek is rate limiting requests. Wait a moment and try again.');
      throw new Error(`DeepSeek error ${res.status}${detail ? ': ' + detail : ''}`);
    }
    const data = await res.json();
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (!msg) throw new Error('DeepSeek returned an empty answer.');
    return msg;
  }

  trimHistory() {
    // Keep the last ~16 user turns; always cut at a user message so tool calls stay paired.
    const userIdx = [];
    this.history.forEach((m, i) => { if (m.role === 'user') userIdx.push(i); });
    if (userIdx.length > 16) this.history = this.history.slice(userIdx[userIdx.length - 16]);
  }

  async send(text, onStep = () => {}) {
    if (this.busy) throw new Error('Still working on the last message…');
    this.busy = true;
    const actions = [];
    const start = this.history.length;
    try {
      const cat = this.catalog();
      this.history.push({ role: 'user', content: String(text) });
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const messages = [{ role: 'system', content: this.systemPrompt(cat) }, ...this.history];
        const msg = await this.callApi(messages);
        const assistantMsg = { role: 'assistant', content: msg.content || '' };
        if (msg.tool_calls && msg.tool_calls.length) assistantMsg.tool_calls = msg.tool_calls;
        this.history.push(assistantMsg);
        if (!assistantMsg.tool_calls) {
          this.trimHistory();
          return { reply: assistantMsg.content || 'Done.', actions };
        }
        for (const call of assistantMsg.tool_calls) {
          let result;
          let args = {};
          try { args = JSON.parse(call.function.arguments || '{}'); } catch (_) {}
          onStep(call.function.name);
          try { result = this.runTool(call.function.name, args, cat, actions); } catch (e) { result = 'Error: ' + e.message; }
          this.history.push({ role: 'tool', tool_call_id: call.id, content: String(result) });
        }
      }
      this.trimHistory();
      return { reply: 'I made the changes above. Tell me if you want anything adjusted.', actions };
    } catch (e) {
      // Drop the half-finished turn so the conversation stays valid
      this.history.length = start;
      e.actions = actions;
      throw e;
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { Assistant, trackId };

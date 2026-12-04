'use strict';
// "Song Assistant": a chat with DeepSeek that can browse the library and
// create / edit playlists through tool calls. Runs in the main process so the
// API key never reaches the window.

const crypto = require('crypto');

const API_BASE = process.env.MUSIC_PLAYER_DEEPSEEK_URL || 'https://api.deepseek.com';
const MODEL = 'deepseek-chat';
const MAX_TOOL_ROUNDS = 10;
const FULL_CATALOG_LIMIT = 4000;

// Trim YouTube junk from titles to keep the prompt small: "21 Savage - redrum (Official Video)" -> "redrum"
function shortTitle(title, artist) {
  let s = String(title || '');
  s = s.replace(/[\(\[][^\)\]]*(official|video|audio|lyric|visuali[sz]er|music video|hd|4k|explicit|clean)[^\)\]]*[\)\]]/gi, '');
  const a = String(artist || '').toLowerCase();
  const dash = s.indexOf(' - ');
  if (dash > 0 && a && s.slice(0, dash).toLowerCase().includes(a)) s = s.slice(dash + 3);
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > 70 ? s.slice(0, 67) + '…' : s || String(title || '');
}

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
        category: { type: 'string', description: 'Category name, e.g. "R&B". Several can be given separated by commas.' },
        artist: { type: 'string', description: 'Artist name (partial match ok). Several can be given separated by commas.' },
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
    const byArtist = new Map();
    for (const t of cat.tracks) {
      if (!byArtist.has(t.artist)) byArtist.set(t.artist, { category: t.category, tracks: [] });
      byArtist.get(t.artist).tracks.push(t);
    }
    const artists = [...byArtist.entries()].sort((a, b) => a[1].category.localeCompare(b[1].category) || a[0].localeCompare(b[0]));
    let library;
    if (cat.tracks.length <= FULL_CATALOG_LIMIT) {
      // Whole library in the prompt so the model can pick songs and create the playlist straight away.
      library = artists.map(([name, a]) =>
        `## ${name} [${a.category}]\n` + a.tracks.map(t => `${t.id} ${shortTitle(t.title, name)}`).join('\n')).join('\n');
    } else {
      library = artists.map(([name, a]) => `${name} [${a.category}] (${a.tracks.length} songs)`).join('\n') +
        '\n(Library is large: use list_tracks with artists/categories to get song ids.)';
    }
    return [
      'You are Song Assistant inside a Windows music player app. You build and fine-tune playlists from the user\'s OWN music library.',
      'How to work:',
      '- The full library is listed below as "## Artist [Category]" followed by lines of "<song id> <title>". Use those ids directly.',
      '- When the user asks for a playlist, pick the songs yourself from the list and call create_playlist IMMEDIATELY in your first response. Do not browse first; do not ask clarifying questions before creating it.',
      '- Aim for 20-30 songs unless the user says otherwise (fewer if the library has few good matches). Give it a short, fun name.',
      '- Judge vibe, energy, tempo and mood from your own knowledge of the artists and songs. Mix artists; avoid more than ~4 songs from one artist unless asked.',
      '- When fine-tuning, edit the playlist you already made (add_to_playlist / remove_from_playlist / replace_playlist_tracks / rename_playlist) instead of making a new one, unless asked.',
      '- Never invent ids. Only use ids from the list or from tool results.',
      '- After the tool call, reply briefly: what you did, 3-5 highlight songs, and at most one short follow-up question. Plain text, no tables.',
      '',
      `LIBRARY (${cat.tracks.length} songs, ${byArtist.size} artists):`,
      cat.tracks.length ? library : '(empty – ask the user to scan their library first)'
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
        const split = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim().toLowerCase()).filter(Boolean);
        const cs = split(args.category);
        const as = split(args.artist);
        const q = (args.query || '').toLowerCase();
        const limit = Math.min(Math.max(parseInt(args.limit, 10) || 300, 1), 600);
        const rows = cat.tracks.filter(t =>
          (!cs.length || cs.includes(t.category.toLowerCase())) &&
          (!as.length || as.some(a => t.artist.toLowerCase().includes(a))) &&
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

  async callApi(messages, toolChoice = 'auto') {
    const key = this.deps.getKey();
    if (!key) throw new Error('Add your DeepSeek API key in Settings first.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120000);
    let res;
    try {
      res = await fetch(`${API_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, tool_choice: toolChoice, temperature: 0.7, max_tokens: 4096 }),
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
      const system = this.systemPrompt(cat);
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const messages = [{ role: 'system', content: system }, ...this.history];
        const last = round === MAX_TOOL_ROUNDS - 1;
        if (round >= 4 && !actions.length) {
          messages.push({ role: 'system', content: 'You have enough information. Stop browsing and make the playlist change now with the song ids you have.' });
        }
        if (last) messages.push({ role: 'system', content: 'Finish now: reply to the user in plain text with what you did (or what is blocking you).' });
        const msg = await this.callApi(messages, last ? 'none' : 'auto');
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
      return { reply: actions.length ? 'Done – tell me if you want anything adjusted.' : 'Sorry, I couldn\'t finish that. Try asking again, maybe a bit more specific.', actions };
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

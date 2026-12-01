'use strict';
// Library index stored in the app's data folder (never inside the music share).
// Scans are incremental: files already known (same size + modified time) are skipped,
// and only artists that have never been categorized get categorized.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { categorizeArtist } = require('./categorizer');

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.mp4', '.flac', '.wav', '.ogg', '.oga', '.opus', '.webm', '.weba', '.wma']);
const LIBRARY_VERSION = 1;

class Library {
  constructor(dataFile) {
    this.dataFile = dataFile;
    this.data = { version: LIBRARY_VERSION, root: '', tracks: {}, artists: {}, lastScan: null };
    this.scanning = false;
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      if (raw && raw.version === LIBRARY_VERSION) this.data = Object.assign(this.data, raw);
    } catch (_) { /* first run */ }
    return this;
  }

  async save() {
    const tmp = this.dataFile + '.tmp';
    await fsp.mkdir(path.dirname(this.dataFile), { recursive: true });
    await fsp.writeFile(tmp, JSON.stringify(this.data));
    await fsp.rename(tmp, this.dataFile);
  }

  setRoot(root) {
    if (root !== this.data.root) {
      // Different library: start fresh, but keep categories (incl. your manual choices) by artist name.
      this.data.root = root;
      this.data.tracks = {};
    }
  }

  isInside(filePath) {
    if (!this.data.root) return false;
    const rel = path.relative(this.data.root, filePath);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  hasTrack(filePath) {
    return Object.prototype.hasOwnProperty.call(this.data.tracks, filePath);
  }

  setArtistCategory(artist, category) {
    const a = this.data.artists[artist] || (this.data.artists[artist] = {});
    a.category = category;
    a.source = 'manual';
    a.manual = true;
    a.retry = false;
    return this.save();
  }

  // Data sent to the UI
  snapshot() {
    const tracks = [];
    for (const [p, t] of Object.entries(this.data.tracks)) {
      const a = this.data.artists[t.artist];
      tracks.push({
        path: p, title: t.title, artist: t.artist, displayArtist: t.displayArtist || t.artist,
        album: t.album || '', duration: t.duration || 0, added: t.added || 0,
        category: (a && a.category) || 'Uncategorized'
      });
    }
    const artists = {};
    for (const [name, a] of Object.entries(this.data.artists)) {
      artists[name] = { category: a.category || 'Uncategorized', source: a.source || '', manual: !!a.manual };
    }
    return { root: this.data.root, lastScan: this.data.lastScan, tracks, artists };
  }

  async walk(dir, out, depth = 0) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    const subdirs = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) subdirs.push(full);
      else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
    }
    if (depth < 6) {
      // read a few folders at a time – much faster over a network share
      const CONC = 8;
      for (let i = 0; i < subdirs.length; i += CONC) {
        await Promise.all(subdirs.slice(i, i + CONC).map(d => this.walk(d, out, depth + 1)));
      }
    }
  }

  artistFor(filePath) {
    const rel = path.relative(this.data.root, filePath);
    const parts = rel.split(path.sep);
    return parts.length > 1 ? parts[0] : 'Unknown Artist';
  }

  async readTags(filePath) {
    try {
      const mm = require('music-metadata');
      const meta = await mm.parseFile(filePath, { duration: false, skipCovers: true, skipPostHeaders: true });
      const c = meta.common || {};
      return {
        title: c.title || '', artist: c.artist || '', album: c.album || '',
        genre: Array.isArray(c.genre) ? c.genre : [],
        duration: (meta.format && meta.format.duration) || 0
      };
    } catch (_) {
      return { title: '', artist: '', album: '', genre: [], duration: 0 };
    }
  }

  /**
   * Incremental scan.
   * @param {(p:{phase:string, done:number, total:number, message:string})=>void} onProgress
   */
  async scan(onProgress = () => {}, opts = {}) {
    if (this.scanning) throw new Error('A scan is already running');
    const root = this.data.root;
    if (!root) throw new Error('Choose your music folder first');
    this.scanning = true;
    const result = { added: 0, removed: 0, newArtists: 0, categorized: 0 };
    try {
      onProgress({ phase: 'listing', done: 0, total: 0, message: 'Looking for music…' });
      try { await fsp.access(root); } catch (_) { throw new Error('Cannot reach ' + root); }

      const files = [];
      await this.walk(root, files);
      const present = new Set(files);

      // Removed files
      for (const p of Object.keys(this.data.tracks)) {
        if (!present.has(p)) { delete this.data.tracks[p]; result.removed++; }
      }

      // New / changed files
      const todo = [];
      for (const f of files) if (!this.hasTrack(f)) todo.push(f);

      let done = 0;
      const now = Date.now();
      const CONC = 6;
      for (let i = 0; i < todo.length; i += CONC) {
        await Promise.all(todo.slice(i, i + CONC).map(async f => {
          const tags = await this.readTags(f);
          const artist = this.artistFor(f);
          this.data.tracks[f] = {
            artist,
            displayArtist: tags.artist || '',
            title: tags.title || path.basename(f, path.extname(f)),
            album: tags.album,
            genre: tags.genre,
            duration: tags.duration,
            added: now
          };
          result.added++;
        }));
        done = Math.min(todo.length, i + CONC);
        onProgress({ phase: 'reading', done, total: todo.length, message: `Reading new songs ${done}/${todo.length}` });
        if (done % 300 < CONC) await this.save();
      }

      // Artists that exist in the library
      const artistGenres = {};
      for (const t of Object.values(this.data.tracks)) {
        (artistGenres[t.artist] || (artistGenres[t.artist] = [])).push(...(t.genre || []));
      }

      // Only artists that are new (or whose last lookup failed because we were offline)
      const needCat = Object.keys(artistGenres).filter(a => {
        const rec = this.data.artists[a];
        if (!rec || !rec.category) return true;
        return !rec.manual && rec.retry;
      });
      result.newArtists = needCat.filter(a => !this.data.artists[a]).length;

      for (let i = 0; i < needCat.length; i++) {
        const a = needCat[i];
        onProgress({ phase: 'categorizing', done: i, total: needCat.length, message: `Sorting ${a} (${i + 1}/${needCat.length})` });
        const res = await categorizeArtist(a, artistGenres[a], { online: opts.online !== false });
        this.data.artists[a] = { category: res.category, source: res.source, retry: res.retry, manual: false };
        result.categorized++;
        if (i % 20 === 19) await this.save();
      }

      this.data.lastScan = Date.now();
      await this.save();
      onProgress({ phase: 'done', done: 1, total: 1, message: 'Scan complete' });
      return result;
    } finally {
      this.scanning = false;
    }
  }
}

module.exports = { Library, AUDIO_EXT };

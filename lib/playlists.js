'use strict';
// Playlists are stored in the app's data folder as lists of file paths.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Playlists {
  constructor(file) {
    this.file = file;
    this.items = [];
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(raw.playlists)) this.items = raw.playlists;
      if (!raw.ordered) {
        // Older versions showed most recently changed first: keep that as the starting custom order.
        this.items.sort((a, b) => (b.updated || 0) - (a.updated || 0));
        this.save();
      }
    } catch (_) { /* none yet */ }
    return this;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ordered: true, playlists: this.items }));
    fs.renameSync(tmp, this.file);
  }

  list() { return this.items.map(p => ({ ...p, tracks: p.tracks.slice() })); }

  get(id) {
    const p = this.items.find(x => x.id === id);
    if (!p) throw new Error('Playlist not found');
    return p;
  }

  uniqueName(name) {
    name = String(name || '').trim() || 'New Playlist';
    return name.slice(0, 100);
  }

  create(name, tracks = []) {
    const now = Date.now();
    const p = {
      id: crypto.randomUUID(),
      name: this.uniqueName(name),
      tracks: [...new Set(tracks)],
      created: now,
      updated: now
    };
    this.items.unshift(p); // new playlists appear first
    this.save();
    return p;
  }

  rename(id, name) {
    const p = this.get(id);
    p.name = this.uniqueName(name);
    p.updated = Date.now();
    this.save();
    return p;
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter(x => x.id !== id);
    if (this.items.length === before) throw new Error('Playlist not found');
    this.save();
  }

  addTracks(id, tracks) {
    const p = this.get(id);
    const have = new Set(p.tracks);
    let added = 0;
    for (const t of tracks) if (!have.has(t)) { p.tracks.push(t); have.add(t); added++; }
    p.updated = Date.now();
    this.save();
    return { playlist: p, added };
  }

  removeTracks(id, tracks) {
    const p = this.get(id);
    const drop = new Set(tracks);
    const before = p.tracks.length;
    p.tracks = p.tracks.filter(t => !drop.has(t));
    p.updated = Date.now();
    this.save();
    return { playlist: p, removed: before - p.tracks.length };
  }

  // Put playlists in the given order (ids not listed keep their place at the end)
  reorder(ids) {
    const pos = new Map((ids || []).map((id, i) => [id, i]));
    this.items.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
    this.save();
  }

  setTracks(id, tracks) {
    const p = this.get(id);
    p.tracks = [...new Set(tracks)];
    p.updated = Date.now();
    this.save();
    return p;
  }
}

module.exports = { Playlists };

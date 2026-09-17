const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Simple JSON-file backed store for account records.
// Each account = { id, name, color, startUrl, partition, createdAt }
// "partition" is the Electron session partition name that gives each
// account its own isolated cookies/localStorage/cache — this is what
// lets two Google accounts stay logged in side by side.

class AccountStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'accounts.json');
    this.accounts = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }

  _save() {
    fs.writeFileSync(this.filePath, JSON.stringify(this.accounts, null, 2), 'utf-8');
  }

  list() {
    return this.accounts;
  }

  get(id) {
    return this.accounts.find((a) => a.id === id) || null;
  }

  create({ name, color, startUrl, group, autoRefreshMinutes }) {
    const id = crypto.randomUUID();
    const account = {
      id,
      name: name && name.trim() ? name.trim() : 'New Account',
      color: color || randomColor(),
      startUrl: startUrl && startUrl.trim() ? normalizeUrl(startUrl.trim()) : 'https://accounts.google.com',
      group: group && group.trim() ? group.trim() : '',
      pinned: false,
      zoomFactor: 1,
      autoRefreshMinutes: Math.max(0, parseInt(autoRefreshMinutes, 10) || 0),
      partition: `persist:acct-${id}`,
      createdAt: Date.now()
    };
    this.accounts.push(account);
    this._save();
    return account;
  }

  update(id, patch) {
    const account = this.get(id);
    if (!account) return null;
    if (patch.name !== undefined) account.name = patch.name.trim() || account.name;
    if (patch.color !== undefined) account.color = patch.color;
    if (patch.group !== undefined) account.group = patch.group.trim();
    if (patch.pinned !== undefined) account.pinned = !!patch.pinned;
    if (patch.zoomFactor !== undefined) account.zoomFactor = patch.zoomFactor;
    if (patch.autoRefreshMinutes !== undefined) account.autoRefreshMinutes = patch.autoRefreshMinutes;
    if (patch.startUrl !== undefined && patch.startUrl.trim()) {
      account.startUrl = normalizeUrl(patch.startUrl.trim());
    }
    this._save();
    return account;
  }

  // Used by import: re-adds a previously exported record as-is (same id
  // and partition) so it can reconnect to session data still on disk,
  // rather than minting a brand new, logged-out account.
  restore(raw) {
    if (!raw || !raw.id || this.get(raw.id)) return null;
    const account = {
      id: raw.id,
      name: raw.name || 'Restored account',
      color: raw.color || randomColor(),
      startUrl: raw.startUrl ? normalizeUrl(raw.startUrl) : 'https://accounts.google.com',
      group: raw.group || '',
      pinned: !!raw.pinned,
      zoomFactor: raw.zoomFactor || 1,
      autoRefreshMinutes: raw.autoRefreshMinutes || 0,
      partition: raw.partition || `persist:acct-${raw.id}`,
      createdAt: raw.createdAt || Date.now()
    };
    this.accounts.push(account);
    this._save();
    return account;
  }

  // Persists a full drag-and-drop reorder from the launcher. orderedIds is
  // every account id in its new display order; anything missing (should
  // never happen, but defensive) is appended at the end so nothing is lost.
  reorder(orderedIds) {
    const byId = new Map(this.accounts.map((a) => [a.id, a]));
    const next = [];
    for (const id of orderedIds) {
      const acc = byId.get(id);
      if (acc) {
        next.push(acc);
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) next.push(leftover);
    this.accounts = next;
    this._save();
    return this.accounts;
  }

  remove(id) {
    const idx = this.accounts.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    this.accounts.splice(idx, 1);
    this._save();
    return true;
  }
}

function normalizeUrl(url) {
  if (!/^https?:\/\//i.test(url)) return `https://${url}`;
  return url;
}

function randomColor() {
  const palette = ['#FFB454', '#7C6FE0', '#4FD1C5', '#E0668F', '#7FB88A', '#5B9BD5'];
  return palette[Math.floor(Math.random() * palette.length)];
}

module.exports = AccountStore;

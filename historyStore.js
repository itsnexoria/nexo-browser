const fs = require('fs');
const path = require('path');

const MAX_ENTRIES_PER_ACCOUNT = 300;

// accountId -> [{ url, title, visitedAt }], most recent last

class HistoryStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'history.json');
    this.data = this._load();
  }

  _load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  _save() {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (err) {
      // best-effort
    }
  }

  record(accountId, url, title) {
    if (!url || url.startsWith('about:blank')) return;
    if (!this.data[accountId]) this.data[accountId] = [];
    const list = this.data[accountId];
    // collapse consecutive duplicate visits (e.g. re-renders of the same URL)
    if (list.length && list[list.length - 1].url === url) {
      list[list.length - 1].visitedAt = Date.now();
      list[list.length - 1].title = title || list[list.length - 1].title;
    } else {
      list.push({ url, title: title || url, visitedAt: Date.now() });
    }
    if (list.length > MAX_ENTRIES_PER_ACCOUNT) list.splice(0, list.length - MAX_ENTRIES_PER_ACCOUNT);
    this._save();
  }

  get(accountId) {
    return [...(this.data[accountId] || [])].reverse(); // most recent first
  }

  clear(accountId) {
    delete this.data[accountId];
    this._save();
  }
}

module.exports = HistoryStore;

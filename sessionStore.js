const fs = require('fs');
const path = require('path');

// Remembers which tabs were open, which was active, and whether the
// browser window was on screen — so a restart can put things back the
// way you left them instead of starting from a blank dashboard.

class SessionStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'session.json');
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return {
        openTabIds: Array.isArray(parsed.openTabIds) ? parsed.openTabIds : [],
        activeTabId: parsed.activeTabId || null,
        wasVisible: !!parsed.wasVisible
      };
    } catch (err) {
      return { openTabIds: [], activeTabId: null, wasVisible: false };
    }
  }

  save(state) {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(state, null, 2), 'utf-8');
    } catch (err) {
      // best-effort — losing the session snapshot just means a fresh start next time
    }
  }
}

module.exports = SessionStore;

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  idleTimeoutMinutes: 15,
  hotkey: 'Control+Alt+N',
  launchAtLogin: false,
  notificationsEnabled: true,
  theme: 'dark', // 'dark' | 'light'
  onboardingSeen: false,
  lastBackupAt: null
};

class SettingsStore {
  constructor(userDataPath) {
    this.filePath = path.join(userDataPath, 'settings.json');
    this.settings = { ...DEFAULTS, ...this._load() };
  }

  _load() {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
    } catch (err) {
      return {};
    }
  }

  _save() {
    fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf-8');
  }

  get() {
    return { ...this.settings };
  }

  update(patch) {
    this.settings = { ...this.settings, ...patch };
    this._save();
    return this.get();
  }
}

module.exports = SettingsStore;

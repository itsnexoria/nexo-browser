// This preload does exactly one thing: tells the main process "the user
// touched this tab" so idle auto-pause can reset its clock. It never reads,
// stores, or forwards any page content — just a timestamp ping, throttled
// so it doesn't fire on every single mouse pixel.

const { ipcRenderer } = require('electron');

let lastPing = 0;
const THROTTLE_MS = 8000;

function ping() {
  const now = Date.now();
  if (now - lastPing < THROTTLE_MS) return;
  lastPing = now;
  ipcRenderer.send('nexo:tab-activity');
}

for (const evt of ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart']) {
  document.addEventListener(evt, ping, { passive: true, capture: true });
}

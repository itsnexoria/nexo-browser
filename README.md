# Nexo Browser

A small Electron shell for running several Google (or any) accounts side by
side, each fully isolated, without the RAM/CPU cost of keeping every account
fully "live."

## How it works

- **Isolation** — each account gets its own Electron `session` partition
  (`persist:acct-<id>`), so cookies, localStorage and cached logins never mix
  between accounts. This is what lets two Google accounts stay signed in at
  once, exactly like separate Chrome profiles.
- **One browser window, many tabs** — instead of a separate OS window per
  account, every open account lands as a tab in a single "Nexo Browser"
  window, each backed by its own `WebContentsView`. Only the active tab's
  view is attached to the window; switching tabs detaches the old one.
  A detached view isn't painted and Chromium backgrounds it — that's what
  keeps every tab you're not looking at cheap, without losing its session.
- **Dashboard** — a separate window for managing accounts: a tile per
  account with a live-ish preview, refreshed every few seconds while that
  account's tab is the active one.
- **Click a tile → open as a tab** — opens (or switches to) that account's
  tab in the browser window.
- **Bulk launch** — the dashboard's "Select" button turns on checkboxes;
  pick several accounts and hit "Launch selected" to open all of them as
  tabs in one go (the last one becomes active, the rest land straight into
  the paused/background state).
- **Minimize the browser window → pause everything** — hides the window
  and stops the active tab's preview loop; every open tab's session and
  in-page state stay exactly as they were, they just aren't rendering.
- **Create / edit / remove** — the `+ Add account` tile and the pencil/✕
  icons on hover let you add, rename, recolor, or fully delete an account.
  Removing offers an optional checkbox to also wipe that account's stored
  login data (`session.clearStorageData()`); otherwise the account record
  disappears but nothing about a re-added account with the same login is
  affected.
- **System tray** — closing the dashboard or the browser window never
  quits the app; it tucks into the tray instead. The tray menu lists every
  account for a one-click open, plus "Pause browser" and a real
  "Quit Nexo Browser" when you actually want to close everything.
- **Export / Import** — the dashboard's Export button saves your account
  list (names, colors, start URLs) to a JSON file; Import re-adds them. On
  the *same machine*, importing an account that still has its original
  session folder on disk reconnects it fully signed in. On a different
  machine, it recreates the tiles but you'll need to log in again — the
  export is a config backup, not a credentials export.

- **Reopens your last session** — whatever tabs were open (and whichever
  one was active, and whether the browser window was on screen) gets
  restored on the next launch, so you're not starting from a blank
  dashboard every time.
- **Unread/activity badges** — while a tab isn't the one you're looking
  at, its title changing shows up as a small dot on that tab and on its
  dashboard tile. If the page's title starts with something like
  `(3) Inbox`, that number is shown instead of just a dot. On Windows this
  also sets a small overlay icon on the taskbar. Switching to the tab
  clears it. Nothing about a page's content is read for this — only its
  title, which Electron already exposes natively.
- **Groups & search** — give an account a group name (Work, Personal,
  Clients, whatever) when creating or editing it, and the dashboard
  clusters tiles under that heading. The search box above the grid filters
  by name or group as you type.
- **Idle auto-pause** — if the active tab sits untouched for 15 minutes,
  the browser window hides itself automatically (same effect as a manual
  minimize). This is driven by a tiny preload script injected into each
  tab that only detects generic mouse/keyboard/scroll activity to reset an
  idle clock — it doesn't read, store, or transmit anything about the
  page itself.

- **Auto-muted background tabs** — a tab that isn't on screen (or the
  whole window is hidden) has its audio muted automatically; switching to
  it unmutes. No more surprise sound from a tab you forgot was open.
- **Real favicons** — tabs and dashboard tiles show each account's actual
  site favicon once the page reports one, falling back to the color dot
  until then (or if a favicon fails to load).
- **Right-click a tab** for Pin/Unpin, Duplicate account (spins up a new,
  blank account with the same color/URL/group — not a second view of the
  same login), Close, and Close other tabs (pinned tabs are skipped by
  "close others").
- **List view** — the dashboard's "List view" button switches tiles from
  a card grid to compact rows; the choice is remembered locally between
  launches.
- **Full backup / restore** — separate from Export/Import (which only
  save names/colors/URLs), "Full backup" copies each account's actual
  session data into a folder you choose. "Restore backup" reads that
  folder back — including the session data — so restored accounts come
  back still signed in, not just re-added as empty tiles.

- **Drag to reorder tabs** — click and drag any tab to a new position in
  the strip; pinned tabs stay grouped at the front regardless.
- **Keyboard shortcuts** — `Ctrl+Tab` / `Ctrl+Shift+Tab` to move to the
  next/previous tab, `Ctrl+W` to close the active one, `Ctrl+1`–`Ctrl+9` to
  jump straight to a tab by position. These work everywhere in the browser
  window, including while a tab itself has focus.
- **Per-tab mute control** — since background tabs are always muted
  automatically, the speaker icon only ever shows up on the active tab
  when it's making sound (or when you've muted it yourself) — click it to
  toggle. Switching away still silences a tab regardless of this setting;
  it only overrides the default while a tab is the one on screen.
- **Auto-update** — wired up via `electron-updater`, checking on launch
  and offering to restart when a new version has downloaded. This one
  needs a bit of setup before it does anything (see below).

## Setting up auto-update

`electron-updater` is already wired into `main.js` and safely does nothing
if it isn't configured — but to actually publish updates:

1. In `package.json`, under `build.publish`, replace
   `REPLACE_WITH_GITHUB_USERNAME` and `REPLACE_WITH_REPO_NAME` with your
   actual GitHub username and a repo you push this project to.
2. Create a GitHub personal access token with `repo` scope, and set it as
   an environment variable before releasing:
   ```
   set GH_TOKEN=ghp_yourtokenhere
   ```
3. Bump the `version` in `package.json`, then run:
   ```
   npm run release
   ```
   This builds the installer *and* uploads it as a GitHub Release.
   Anyone already running an older build will be offered the update
   automatically the next time they launch (or via the tray's
   "Check for updates").
4. `npm run dist` (no publish) still works exactly as before for local
   testing builds.

- **Global hotkey** — `Ctrl+Alt+N` brings the dashboard to the front from
  anywhere, even if Nexo Browser isn't the focused app. Change
  `SHOW_DASHBOARD_HOTKEY` in `main.js` if that combo collides with
  something else on your machine.
- **Reopen closed tabs** — `Ctrl+Shift+T` (or the tray's "Reopen last
  closed tab") brings back the most recently closed tab, walking backward
  through the last 15 if you've closed several — skipping any account
  that's been deleted since.
- **Per-group bulk launch + collapsible groups** — each group heading in
  the dashboard now has a "Launch all (N)" button, and clicking the
  heading itself collapses/expands that group (remembered locally).
- **Auto-recovery for crashed/hung tabs** — if a tab's renderer actually
  crashes, it's reloaded automatically. If a tab stops responding for more
  than 20 seconds, it's force-reloaded rather than sitting frozen.
- **Real toast notifications** — export/import/backup/restore now show
  an actual toast in the corner instead of a title-bar flash, including
  error messages when something goes wrong.

- **Launch on Windows startup** — toggle it in Settings; Nexo Browser then
  starts hidden (to tray) when Windows boots, so session-restore brings
  your tabs back without ever flashing a window on screen.
- **Native desktop notifications** — when a background tab's title
  changes from quiet to active, you get an actual OS notification (not
  just the in-app badge), once per quiet-to-active transition. Toggle in
  Settings; clicking a notification opens that tab.
- **In-app Settings panel** — idle auto-pause timeout, the dashboard
  hotkey, launch-at-login, notifications, and theme are all editable from
  the dashboard's "Settings" button now — no more hand-editing `main.js`
  for these.
- **Find-in-page** — `Ctrl+F` opens a find bar in the browser window
  (match count, next/previous, Escape to close) that searches the active
  tab's page.
- **Address bar** — back/forward/reload buttons plus an editable URL
  field now sit under the tab strip; typing something without a domain
  runs it as a Google search instead.
- **Per-tab auto-refresh** — the dropdown next to the address bar sets
  how often the active tab reloads itself (off, 1/5/15/30/60 minutes) —
  handy for dashboards or monitoring pages you want to keep current.
- **Per-tab zoom** — `Ctrl+=`/`Ctrl+-`/`Ctrl+0` zoom the active tab in,
  out, and back to 100%; the level is remembered per account.
- **Browsing history per account** — the clock icon on each dashboard
  tile opens a searchable history list for that account (title, URL,
  visit time); clicking an entry opens the account and navigates there.
  Capped at the most recent 300 visits per account.
- **Light theme** — Settings has a Dark/Light toggle affecting both the
  dashboard and the browser window.

- **Themed everything, no native leftovers** — scrollbars, checkboxes,
  dropdowns, and number-input spinners are all custom-styled to match the
  dashboard/browser theme instead of falling back to OS defaults. Text
  selection color is themed too. One thing that's a genuine Chromium
  limitation, not an oversight: the `<datalist>` autocomplete popup for
  the group field can't be restyled — that one dropdown stays native.

- **Resource usage panel** — the dashboard's "Resources" button shows
  live CPU% and memory per open tab (refreshing every 3 seconds while
  open), sorted heaviest-first, using Electron's own per-process metrics.
- **Detach a tab into its own window** — right-click a tab → "Detach
  into new window" pops it out of the shared browser into a standalone
  window (same isolated session, just its own window). The dashboard
  tile shows "OWN WINDOW" for it; closing that window is the same as
  closing the tab — reopening it from the dashboard creates a fresh tab.
- **First-launch walkthrough** — a short multi-step intro shown once on
  first run, explaining isolation, tabs-not-windows, the tray, shortcuts,
  and Settings. The `?` button in the header replays it anytime.
- **Middle-click a tab to close it** — same convention as most browsers.

- **Real branding** — the app icon, tray icon, and dashboard header now
  use your actual Nexo Browser logo instead of the placeholder monitor
  glyph. The full logo (with wordmark) lives at `assets/logo-full.png`
  if you want it elsewhere later.

## A few things I added without being asked

- **Lazy session restore** — this was a real gap: restoring last
  session's tabs used to load *every* one of them immediately on launch,
  which worked against the whole point of this app. Now only the
  previously-active tab loads at startup; every other restored tab shows
  up in the strip immediately but doesn't actually load anything until
  you click it.
- **Backup reminder** — a one-time toast nudges you to run a full backup
  if it's been 14+ days since your last one (or you've never made one)
  and you have at least one account. Doesn't nag — one toast per launch,
  at most.

## Build a Windows .exe

```bash
npm install
npm run dist
```

This runs `electron-builder` with the config already in `package.json` and
produces an NSIS installer at `dist/Nexo Browser Setup <version>.exe` —
a normal Windows installer (lets the user pick the install directory, adds
a desktop shortcut). electron-builder can also target macOS/Linux later;
ask if you want a `dist:mac` / `dist:linux` script added, or auto-update
wired up via `electron-updater`.

## Run it in development

```bash
npm install
npm start
```

Requires Node.js. `npm install` pulls in Electron itself (declared in
`package.json`), so nothing else needs to be installed globally.

## Project layout

```
main.js                     — main process: dashboard + tabbed browser window + tray, IPC
preload.js                  — safe bridge exposing window.nexo to the dashboard UI
accountStore.js             — JSON-file persistence for account records
sessionStore.js             — JSON-file persistence for "what was open last time"
settingsStore.js            — JSON-file persistence for app settings
historyStore.js             — JSON-file persistence for per-account browsing history
src/launcher.html/.css/.js  — dashboard window (account tiles, groups, search, list view, select/launch, CRUD, backup, settings, history)
src/browser.html/.css/.js   — the tabbed browser window (tab strip, address bar, find bar)
src/browserChromePreload.js — safe bridge exposing window.nexoTabs to the browser window
src/tabActivityPreload.js   — per-tab preload that only pings on generic input, for idle auto-pause
assets/                     — app icon, tray icon, and the taskbar overlay dot
```

Account records are stored in Electron's per-OS user data folder as
`accounts.json`, alongside each account's own persisted session data —
nothing is bundled into the app folder, so updates won't wipe your logins.
Last-session tab state lives alongside it in `session.json`.

## Notes / things you may want to extend

- The start URL defaults to `https://accounts.google.com` for new accounts;
  edit any account to point it at `mail.google.com`, `drive.google.com`, etc.
- Requires Electron 30+ (already pinned in `package.json`) for the
  `WebContentsView` API the tab strip is built on.
- Thumbnails are captured via `webContents.capturePage()` on an interval —
  cheap, but if you want zero background work at all even while a tab is
  open, that loop is the first thing to trim.
- The idle-pause timeout (`IDLE_TIMEOUT_MS` in `main.js`, default 15
  minutes) and the unread-title pattern (`handleTitleUpdate`, default
  matches a leading `(3)`-style count) are both easy to tweak if the
  defaults aren't right for you.
- Ideas not built yet, if useful: a lock screen / PIN before the browser
  window shows anything; cloud sync of the account list; password-
  protecting individual accounts; macOS/Linux installers.

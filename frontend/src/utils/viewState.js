// Per-file cursor and scroll position, ported from the TUI's session restore (tui/src/session.rs).
// Monaco's saveViewState() output is stored per user in localStorage so reopening a tab,
// or reloading the app, puts the cursor and scroll back where they were.

const MAX_FILES = 200;

const keyFor = (uid) => `quantum_view_state_${uid || 'guest'}`;

function readAll(uid) {
  try {
    const parsed = JSON.parse(localStorage.getItem(keyFor(uid)) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeAll(uid, states) {
  try {
    const names = Object.keys(states);
    if (names.length > MAX_FILES) {
      names
        .sort((a, b) => (states[a].at || 0) - (states[b].at || 0))
        .slice(0, names.length - MAX_FILES)
        .forEach((name) => delete states[name]);
    }
    localStorage.setItem(keyFor(uid), JSON.stringify(states));
  } catch (_) {
    // Storage full or unavailable: restoring the cursor is a convenience, so ignore.
  }
}

export function saveViewState(uid, fileName, viewState) {
  if (!fileName || !viewState) return;
  const states = readAll(uid);
  states[fileName] = { view: viewState, at: Date.now() };
  writeAll(uid, states);
}

export function loadViewState(uid, fileName) {
  if (!fileName) return null;
  return readAll(uid)[fileName]?.view || null;
}

export function renameViewState(uid, oldName, newName) {
  const states = readAll(uid);
  if (!states[oldName] || oldName === newName) return;
  states[newName] = states[oldName];
  delete states[oldName];
  writeAll(uid, states);
}

export function forgetViewState(uid, fileName) {
  const states = readAll(uid);
  if (!states[fileName]) return;
  delete states[fileName];
  writeAll(uid, states);
}

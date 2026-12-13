// Globals that Amplify UI expects in a Vite build.
window.global = window;
window.process = { env: { DEBUG: undefined } };
var exports = {};

// A chunk of an earlier deployment that is gone fails to load as a module;
// reloading fetches the current index.html.
window.addEventListener(
  'error',
  (event) => {
    const target = event.target;
    if (target instanceof HTMLScriptElement && target.type === 'module') {
      window.location.reload();
    }
  },
  true
);

// The same for a chunk loaded later by import(); once per page, so that a
// chunk that keeps failing does not reload forever. Storage may be blocked.
const RELOADED_FOR_CHUNK = 'reloadedForChunk';
const session = (action) => {
  try {
    return action(window.sessionStorage);
  } catch {
    return null;
  }
};
window.addEventListener('vite:preloadError', (event) => {
  if (!session((s) => s.getItem(RELOADED_FOR_CHUNK))) {
    event.preventDefault();
    session((s) => s.setItem(RELOADED_FOR_CHUNK, '1'));
    window.location.reload();
  }
});
window.addEventListener('load', () => {
  setTimeout(() => session((s) => s.removeItem(RELOADED_FOR_CHUNK)), 10000);
});

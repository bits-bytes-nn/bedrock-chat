// Globals that Amplify UI expects in a Vite build.
window.global = window;
window.process = { env: { DEBUG: undefined } };
var exports = {};

// A chunk of an earlier deployment that is gone fails to load; reloading fetches
// the current index.html. Once per page, so that a chunk that keeps failing (an
// asset missing during a deployment, or an origin outage) does not reload forever.
// Storage may be blocked.
const RELOADED_FOR_CHUNK = 'reloadedForChunk';
const session = (action) => {
  try {
    return action(window.sessionStorage);
  } catch {
    return null;
  }
};
const reloadOnce = () => {
  if (session((s) => s.getItem(RELOADED_FOR_CHUNK))) {
    return false;
  }
  session((s) => s.setItem(RELOADED_FOR_CHUNK, '1'));
  window.location.reload();
  return true;
};

// The entry module script.
window.addEventListener(
  'error',
  (event) => {
    const target = event.target;
    if (target instanceof HTMLScriptElement && target.type === 'module') {
      reloadOnce();
    }
  },
  true
);
// A chunk loaded later by import().
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnce()) {
    event.preventDefault();
  }
});
window.addEventListener('load', () => {
  setTimeout(() => session((s) => s.removeItem(RELOADED_FOR_CHUNK)), 10000);
});

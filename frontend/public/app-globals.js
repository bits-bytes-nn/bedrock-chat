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

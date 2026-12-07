// Runs in <head>, before the first paint. `data-js` on the root says scripting is on (CSS
// shows the menu button and other script-driven controls only then), and a light or dark
// choice saved on the lab site (localStorage 'omega-theme', same origin) applies here too;
// without one the page follows the system setting. This file comes from the project-page
// template in OMEGA-HKUSTGZ/.github and is the same in every page repository.
(() => {
  const root = document.documentElement;
  root.dataset.js = '';
  let theme = null;
  try {
    theme = localStorage.getItem('omega-theme');
  } catch {}
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
})();

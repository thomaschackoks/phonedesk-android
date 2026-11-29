// Apply the saved theme before first paint.
(() => {
  let pref = 'system';
  try { pref = localStorage.getItem('pd-theme') || 'system'; } catch (e) {}
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.pref = pref;
})();

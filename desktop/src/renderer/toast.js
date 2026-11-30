// The "file received" pop-up. The text and buttons come from the main process through the page address.
(() => {
  const q = new URLSearchParams(location.search);
  document.getElementById('t').textContent = q.get('title') || '';
  document.getElementById('b').textContent = q.get('body') || '';
  const row = document.getElementById('row');
  let buttons = [];
  try { buttons = JSON.parse(q.get('buttons') || '[]'); } catch (e) {}
  buttons.forEach((b, i) => {
    const el = document.createElement('button');
    el.textContent = b.label;
    if (i === 0) el.className = 'main';
    el.addEventListener('click', () => window.pd.send('toast:action', b.action));
    row.appendChild(el);
  });
  document.getElementById('x').addEventListener('click', () => window.pd.send('toast:action', 'dismiss'));
})();

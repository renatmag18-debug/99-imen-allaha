(() => {
  'use strict';
  const root = document.documentElement;
  const toggle = document.getElementById('m3Toggle');
  const modes = document.querySelectorAll('input[name="m3Glass"]');
  function sync() {
    toggle.checked = root.dataset.m3 !== 'off';
    const mode = ['clear', 'matte', 'solid'].includes(root.dataset.m3glass) ? root.dataset.m3glass : 'solid';
    modes.forEach(input => { input.checked = input.value === mode; });
  }
  toggle.addEventListener('change', () => {
    root.dataset.m3 = toggle.checked ? 'on' : 'off';
    try { localStorage.setItem('m3ExpressiveWeb', root.dataset.m3); } catch (_) {}
  });
  modes.forEach(input => input.addEventListener('change', () => {
    if (!input.checked) return;
    root.dataset.m3glass = input.value;
    try { localStorage.setItem('m3GlassWeb', input.value); } catch (_) {}
  }));
  sync();
})();

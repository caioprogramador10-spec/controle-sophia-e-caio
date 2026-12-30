// Carregado antes do CSS para não piscar o tema errado ao abrir.
(function () {
  var saved = 'system';
  try { saved = localStorage.getItem('tema') || 'system'; } catch (e) { /* armazenamento bloqueado */ }
  var dark = saved === 'dark' || (saved === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

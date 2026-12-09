// Thème clair / sombre, appliqué avant l'affichage de la page (pas de flash blanc au démarrage).
// Réglage enregistré sur l'appareil : 'auto' (comme le téléphone ou l'ordinateur), 'light' ou 'dark'.
(function () {
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    var pref = 'auto';
    try { pref = localStorage.getItem('theme') || 'auto'; } catch (e) { /* stockage indisponible */ }
    var dark = pref === 'dark' || (pref === 'auto' && !!(mq && mq.matches));
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#161a26' : '#4527a0';
  }
  window.applyTheme = applyTheme;
  applyTheme();
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
    else if (mq.addListener) mq.addListener(applyTheme);
  }
})();

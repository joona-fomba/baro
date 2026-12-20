// Thème clair / sombre et 🎨 couleur de Baro, appliqués avant l'affichage de la page (pas de flash au démarrage).
// Réglages enregistrés sur l'appareil : thème 'auto' (comme le téléphone ou l'ordinateur), 'light' ou 'dark' ;
// couleur 'violet' (par défaut), 'green', 'blue', 'orange' ou 'pink'.
(function () {
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  // Couleur de la barre du téléphone (en clair) pour chaque couleur
  var BARS = { violet: '#4527a0', green: '#157a51', blue: '#1557b0', orange: '#b05405', pink: '#a8256a' };
  function applyTheme() {
    var pref = 'auto', accent = 'violet';
    try {
      pref = localStorage.getItem('theme') || 'auto';
      accent = localStorage.getItem('accent') || 'violet';
    } catch (e) { /* stockage indisponible */ }
    if (!BARS[accent]) accent = 'violet';
    var dark = pref === 'dark' || (pref === 'auto' && !!(mq && mq.matches));
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (accent === 'violet') delete document.documentElement.dataset.accent;
    else document.documentElement.dataset.accent = accent;
    // 🔤 Taille du texte : 'small', 'normal' (par défaut), 'large' ou 'xlarge' (très grand)
    var size = 'normal';
    try { size = localStorage.getItem('textSize') || 'normal'; } catch (e) { /* stockage indisponible */ }
    if (size === 'small' || size === 'large' || size === 'xlarge') document.documentElement.dataset.textSize = size;
    else delete document.documentElement.dataset.textSize;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#161a26' : BARS[accent];
  }
  window.applyTheme = applyTheme;
  applyTheme();
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
    else if (mq.addListener) mq.addListener(applyTheme);
  }
})();

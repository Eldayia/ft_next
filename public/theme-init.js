// Appliqué avant le premier rendu pour éviter tout flash de thème. Script classique,
// sans module ni code inline : la CSP n'autorise que script-src 'self'.
(function () {
  try {
    var THEMES = {
      'mocha': ['dark', '#1e1e2e'],
      'macchiato': ['dark', '#24273a'],
      'frappe': ['dark', '#303446'],
      'latte': ['light', '#eff1f5'],
      'classic-dark': ['dark', '#090b0f'],
      'neutral-light': ['light', '#f7f8fa']
    };
    var raw = null;
    try { raw = window.localStorage.getItem('ft-next:theme'); } catch (e) { raw = null; }
    var id = 'mocha';
    if (raw === 'system') {
      id = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'latte' : 'mocha';
    } else if (raw && Object.prototype.hasOwnProperty.call(THEMES, raw)) {
      id = raw;
    }
    var root = document.documentElement;
    root.setAttribute('data-theme', id);
    root.style.colorScheme = THEMES[id][0];
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEMES[id][1]);
  } catch (e) { /* le thème par défaut du CSS s'applique */ }
})();

// 🌍 Langues de Baro : français (langue d'origine), anglais, arabe, bambara, wolof.
// Chaque phrase du code est écrite en français et passe par _t('…') (ou _tr`… ${x} …` quand elle contient
// des valeurs) : on cherche sa traduction dans le dictionnaire de la langue choisie (/i18n/<langue>.js).
// Si une phrase manque, elle reste en français : rien ne casse.
// Les messages, les noms et les phrases écrites par les gens ne sont JAMAIS traduits.
var BARO_LANGS = [
  ['fr', 'Français', 'fr-FR', 'fr-FR'],
  ['en', 'English', 'en-GB', 'en-GB'],
  ['ar', 'العربية', 'ar-u-nu-latn', 'ar-SA'],
  ['bm', 'Bamanankan', 'bm', 'fr-FR'],
  ['wo', 'Wolof', 'wo', 'fr-FR'],
];
var I18N = {};
var BARO_LANG = (function () {
  var codes = BARO_LANGS.map(function (l) { return l[0]; });
  var lang = '';
  try { lang = localStorage.getItem('lang') || ''; } catch (e) { /* stockage indisponible */ }
  if (codes.indexOf(lang) < 0) {
    // Première ouverture : la langue du téléphone, si Baro la connaît
    lang = 'fr';
    var wanted = (navigator.languages || [navigator.language || 'fr']);
    for (var i = 0; i < wanted.length; i++) {
      var c = String(wanted[i] || '').slice(0, 2).toLowerCase();
      if (codes.indexOf(c) >= 0) { lang = c; break; }
    }
  }
  return lang;
})();
var BARO_LANG_INFO = BARO_LANGS.filter(function (l) { return l[0] === BARO_LANG; })[0];
// Dates et heures : format de la langue (si le téléphone le connaît ; sinon format français)
var LOCALE = (function () {
  try { return Intl.DateTimeFormat.supportedLocalesOf([BARO_LANG_INFO[2]]).length ? BARO_LANG_INFO[2] : 'fr-FR'; } catch (e) { return 'fr-FR'; }
})();
var SPEECH_LANG = BARO_LANG_INFO[3]; // 🗣️ voix de lecture (pas de voix bambara ou wolof : voix française)
if (typeof document !== 'undefined') { // (pas dans le service worker des notifications : il charge la langue lui-même)
  document.documentElement.lang = BARO_LANG;
  document.documentElement.dir = BARO_LANG === 'ar' ? 'rtl' : 'ltr';
  // Dictionnaire : chargé avant app.js (script bloquant), seulement pour la langue choisie
  if (BARO_LANG !== 'fr') document.write('<script src="/i18n/' + BARO_LANG + '.js"><\/script>');
}

// 'phrase' → traduction
function _t(s) {
  var v = I18N[s];
  return v == null ? s : v;
}
// _tr`… ${x} …` → la clé est « … {0} … » ; la traduction peut déplacer ou retirer les {n}
var _trKeys = new WeakMap();
function _tr(strs) {
  var key = _trKeys.get(strs);
  if (key == null) {
    key = strs[0];
    for (var i = 1; i < strs.length; i++) key += '{' + (i - 1) + '}' + strs[i];
    _trKeys.set(strs, key);
  }
  var vals = arguments;
  var tpl = I18N[key];
  if (tpl == null) { // (pas de traduction : on recolle le texte d'origine)
    var out = strs[0];
    for (var j = 1; j < strs.length; j++) out += String(vals[j]) + strs[j];
    return out;
  }
  return tpl.replace(/\{(\d+)\}/g, function (m, n) { return String(vals[+n + 1]); });
}
// Phrase venue du serveur (erreur, « X a créé le groupe… », notification) : déjà toute faite en français.
// On cherche la phrase exacte, sinon un modèle « {0} a créé le groupe « {1} » » qui lui correspond.
var _txPatterns = null;
function _txCompile() {
  _txPatterns = [];
  Object.keys(I18N).forEach(function (k) {
    if (!/\{\d+\}/.test(k)) return;
    var names = [];
    var re = k.split(/(\{\d+\})/).map(function (part) {
      var m = /^\{(\d+)\}$/.exec(part);
      if (m) { names.push(+m[1]); return '([\\s\\S]+?)'; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
    _txPatterns.push({ re: new RegExp('^' + re + '$'), names: names, tpl: I18N[k], fixed: k.replace(/\{\d+\}/g, '').length });
  });
  _txPatterns.sort(function (a, b) { return b.fixed - a.fixed; }); // le modèle le plus précis d'abord
}
function _tx(s) {
  if (typeof s !== 'string' || BARO_LANG === 'fr') return s;
  if (I18N[s] != null) return I18N[s];
  if (!_txPatterns) _txCompile();
  for (var i = 0; i < _txPatterns.length; i++) {
    var p = _txPatterns[i];
    if (p.fixed < 2) continue;
    var m = p.re.exec(s);
    if (!m) continue;
    var vals = {};
    p.names.forEach(function (n, j) { vals[n] = _t(m[j + 1]); }); // (« 📞 Appel audio » dans la phrase : traduit aussi)
    return p.tpl.replace(/\{(\d+)\}/g, function (all, n) { return vals[n] == null ? all : vals[n]; });
  }
  return s;
}
// Textes écrits directement dans la page (index.html) : traduits une fois au démarrage
function translateDom(root) {
  if (BARO_LANG === 'fr') return;
  var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  var node;
  while ((node = walker.nextNode())) {
    var raw = node.nodeValue;
    var key = raw.trim();
    if (!key || I18N[key] == null) continue;
    node.nodeValue = raw.slice(0, raw.indexOf(key)) + I18N[key] + raw.slice(raw.indexOf(key) + key.length);
  }
  root.querySelectorAll('[title],[placeholder],[aria-label],[alt]').forEach(function (el) {
    ['title', 'placeholder', 'aria-label', 'alt'].forEach(function (a) {
      var v = el.getAttribute(a);
      if (v && I18N[v] != null) el.setAttribute(a, I18N[v]);
    });
  });
}
function setLang(code) {
  try { localStorage.setItem('lang', code); } catch (e) { /* stockage indisponible */ }
}

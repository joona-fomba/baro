// Fusionne tr/*.tsv -> public/i18n/{en,ar,bm,wo}.js
const fs = require('fs'), path = require('path');
const out = process.argv[2];
const cat = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalogue.json'), 'utf8'));
const byId = new Map(cat.map(c => [c.id, c.key]));
const langs = ['en', 'ar', 'bm', 'wo'];
const dict = Object.fromEntries(langs.map(l => [l, {}]));
const seen = new Set(); let errs = 0, warns = 0, skipped = 0;
const dir = path.join(__dirname, 'tr');
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.tsv')).sort()) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const cols = line.split('\t');
    if (cols[0].startsWith('"')) { // phrase ajoutée après le catalogue : la clé française est écrite en 1re colonne
      const k = JSON.parse(cols[0]);
      if (!byId.has(k)) { byId.set(k, k); cat.push({ id: k, key: k }); }
      cols[0] = k;
    }
    const id = typeof cols[0] === 'string' && cols[0].startsWith('"') ? cols[0] : (isNaN(+cols[0]) ? cols[0] : +cols[0]);
    const where = `${f}:${i + 1} (#${id})`;
    if (!byId.has(id)) { console.log('ERR id inconnu', where); errs++; return; }
    if (seen.has(id)) { console.log('ERR doublon', where); errs++; return; }
    seen.add(id);
    const key = byId.get(id);
    if (cols.length === 2 && cols[1] === '-' || cols.slice(1).every(c => c === '-')) { skipped++; return; }
    if (cols.length !== 5) { console.log('ERR colonnes', cols.length, where); errs++; return; }
    const keyPh = new Set(key.match(/\{\d+\}/g) || []);
    langs.forEach((l, j) => {
      let v;
      try { v = JSON.parse(cols[j + 1]); } catch (e) { console.log('ERR JSON', l, where, cols[j + 1]); errs++; return; }
      if (typeof v !== 'string' || !v) { console.log('ERR vide', l, where); errs++; return; }
      for (const p of v.match(/\{\d+\}/g) || []) if (!keyPh.has(p)) { console.log('ERR placeholder', p, l, where); errs++; return; }
      if (/^\s/.test(key) !== /^\s/.test(v) || /\s$/.test(key) !== /\s$/.test(v)) { console.log('WARN espaces', l, where, JSON.stringify(key), JSON.stringify(v)); warns++; }
      if (key.includes('\n') !== v.includes('\n')) { console.log('WARN \\n', l, where); warns++; }
      dict[l][key] = v;
    });
  });
}
const missing = cat.filter(c => !seen.has(c.id)).map(c => c.id);
if (missing.length) { console.log('ERR manquants', missing.join(',')); errs++; }
console.log(`ids: ${seen.size}/${cat.length}, ignorés: ${skipped}, erreurs: ${errs}, avertissements: ${warns}`);
if (errs) process.exit(1);
fs.mkdirSync(out, { recursive: true });
for (const l of langs) {
  fs.writeFileSync(path.join(out, l + '.js'), '/* Baro – traduction ' + l + ' (générée) */\nwindow.I18N = ' + JSON.stringify(dict[l], null, 0) + ';\n');
  console.log(l, Object.keys(dict[l]).length, 'clés');
}

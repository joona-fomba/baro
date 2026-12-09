// Vérifie, depuis ton PC, que Baro peut utiliser ton projet Supabase (avant de le mettre sur Render).
// La clé secrète est tapée ici et n'est enregistrée nulle part.
// usage : verifier-supabase.cmd
const readline = require('readline');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
const ask = async (q) => {
  process.stdout.write(q);
  const { value } = await lines.next();
  return (value || '').trim();
};

(async () => {
  console.log('Vérification de ton projet Supabase pour Baro\n');
  const url = await ask('Project URL (ex. https://abcd1234.supabase.co) : ');
  const key = await ask('Clé secrète (sb_secret_…) : ');
  rl.close();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)) return fail("L'adresse doit ressembler à https://abcd1234.supabase.co");
  if (key.startsWith('sb_publishable_') || /anon/.test(key)) return fail("C'est la clé publique : il faut la clé SECRÈTE (sb_secret_…)");
  process.env.SUPABASE_URL = url;
  process.env.SUPABASE_SECRET_KEY = key;
  const cloud = require('../cloud-storage');
  try {
    const bucket = await cloud.ensureBucket();
    console.log(`✅ Connexion réussie, bucket privé « ${cloud.BUCKET} » ${bucket}`);
    const name = `test/verification-${Date.now()}.txt`;
    await cloud.upload(name, Buffer.from('Baro'));
    const back = await cloud.download(name);
    await cloud.removeMany([name]);
    if (!back || back.toString() !== 'Baro') return fail("Le fichier d'essai n'a pas été relu correctement");
    console.log('✅ Envoi, lecture et suppression d\'un fichier d\'essai : OK');
    const db = await cloud.download('db.json');
    console.log(db ? `ℹ️  Une base Baro existe déjà dans ce projet (${Math.round(db.length / 1024)} Ko).` : 'ℹ️  Projet vide : Baro démarrera avec une base neuve.');
    console.log('\nTout est prêt. Mets ces deux valeurs dans Render (SUPABASE_URL et SUPABASE_SECRET_KEY).');
  } catch (e) {
    fail(e.message);
  }
})();

function fail(msg) {
  console.error('❌ ' + msg);
  process.exitCode = 1;
}

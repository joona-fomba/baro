// Démarrage de Baro avec ses données dans Supabase (hébergeur sans disque permanent, ex. Render).
// Rapatrie la base depuis Supabase, puis lance le serveur habituel. Sans SUPABASE_URL, lance simplement le serveur.
const path = require('path');
const cloud = require('./cloud-storage');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

(async () => {
  if (cloud.enabled) {
    try {
      const { bucket, found } = await cloud.hydrate(DATA_DIR);
      console.log(`☁️  Supabase : bucket « ${cloud.BUCKET} » ${bucket}, ${found.length ? `récupéré : ${found.join(', ')}` : 'aucune donnée (premier démarrage)'}.`);
    } catch (e) {
      console.error(`☁️  Impossible de récupérer les données dans Supabase : ${e.message}`);
      console.error('   Baro ne démarre pas, pour ne pas repartir d\'une base vide. Vérifie SUPABASE_URL, SUPABASE_SECRET_KEY,');
      console.error('   et que le projet Supabase n\'est pas en pause (tableau de bord Supabase → Restore project).');
      process.exit(1);
    }
  }
  // (si server.js a été lancé directement, il est rechargé maintenant que les données sont là)
  delete require.cache[require.resolve('./server')];
  require('./server');
})();

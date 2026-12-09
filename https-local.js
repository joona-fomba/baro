// Baro : HTTPS sur le réseau local (comme l'outil « mkcert »)
//
// Pour que le téléphone accepte la caméra, le chiffrement et les notifications, il faut du HTTPS
// avec un certificat qu'il reconnaît. On crée donc :
//  1. une autorité de certification (CA) locale, à installer UNE fois sur le téléphone ;
//  2. un certificat pour les adresses de cet ordinateur sur le Wi-Fi, signé par cette CA.
//
// Sécurité : la CA est limitée (extension X.509 « name constraints ») aux adresses privées
// (192.168.x.x, 10.x.x.x, 172.16-31.x.x, 127.x.x.x) et aux noms en .local / localhost.
// Même si sa clé fuitait, elle ne pourrait pas servir à imiter un vrai site (banque, etc.).

const forge = require('node-forge');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { asn1, pki } = forge;
const DAY = 86400e3;

// Adresses IPv4 de cet ordinateur sur le réseau local (Wi-Fi, Ethernet), la plus probable en premier
function lanAddresses() {
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 9);
  const all = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)
    // Uniquement les plages privées autorisées par la CA (pas les 169.254.x.x des cartes déconnectées)
    .filter((ip) => rank(ip) < 9);
  return [...new Set(all)].sort((a, b) => rank(a) - rank(b));
}

const localName = () => os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '') + '.local';
const isIp = (h) => /^\d+\.\d+\.\d+\.\d+$/.test(h);
const ipBytes = (ip) => ip.split('.').map((n) => String.fromCharCode(Number(n))).join('');

// Clés RSA générées par Node (rapide), converties pour node-forge
function rsaKeys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' })),
    publicKey: pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })),
  };
}
const serial = () => '01' + crypto.randomBytes(15).toString('hex'); // toujours positif

// Extension « name constraints » : la CA ne peut signer que pour ces adresses et noms
function nameConstraints() {
  const subtree = (tag, value) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, tag, false, value),
  ]);
  const ipRange = (ip, mask) => subtree(7, ipBytes(ip) + ipBytes(mask));
  const permitted = [
    ipRange('10.0.0.0', '255.0.0.0'),
    ipRange('172.16.0.0', '255.240.0.0'),
    ipRange('192.168.0.0', '255.255.0.0'),
    ipRange('127.0.0.0', '255.0.0.0'),
    subtree(2, 'localhost'),
    subtree(2, 'local'), // tous les noms en .local
  ];
  return {
    id: '2.5.29.30',
    critical: true,
    value: asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, permitted),
    ]),
  };
}

function createCA() {
  const keys = rsaKeys();
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * DAY);
  const name = [
    { name: 'commonName', value: `Baro CA locale (${os.hostname()})` },
    { name: 'organizationName', value: 'Baro - developpement local' },
  ];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    nameConstraints(),
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}

// Certificat du serveur : 397 jours max (exigence d'Apple), pour toutes les adresses de l'ordinateur
function createServerCert(ca, hosts) {
  const keys = rsaKeys();
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DAY);
  cert.validity.notAfter = new Date(Date.now() + 397 * DAY);
  cert.setSubject([{ name: 'commonName', value: 'Baro (reseau local)' }]);
  cert.setIssuer(ca.cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: hosts.map((h) => (isIp(h) ? { type: 7, ip: h } : { type: 2, value: h })) },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: ca.cert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  cert.sign(ca.key, forge.md.sha256.create());
  return { cert: pki.certificateToPem(cert), key: pki.privateKeyToPem(keys.privateKey) };
}

// Charge (ou crée) la CA et le certificat serveur dans `dir`.
// Le certificat serveur est refait si l'adresse IP de l'ordinateur a changé ou s'il expire bientôt.
function setupLocalHttps(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const f = (name) => path.join(dir, name);

  let ca;
  if (fs.existsSync(f('ca.key')) && fs.existsSync(f('ca.crt'))) {
    ca = { cert: pki.certificateFromPem(fs.readFileSync(f('ca.crt'), 'utf8')), key: pki.privateKeyFromPem(fs.readFileSync(f('ca.key'), 'utf8')) };
  } else {
    ca = createCA();
    fs.writeFileSync(f('ca.key'), pki.privateKeyToPem(ca.key), { mode: 0o600 });
    fs.writeFileSync(f('ca.crt'), pki.certificateToPem(ca.cert));
  }

  const hosts = ['localhost', '127.0.0.1', localName(), ...lanAddresses()];
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(f('server.json'), 'utf8')); } catch {}
  const stale = !meta || !fs.existsSync(f('server.key')) || !fs.existsSync(f('server.crt'))
    || hosts.some((h) => !meta.hosts.includes(h)) || meta.expires - Date.now() < 30 * DAY;
  if (stale) {
    const s = createServerCert(ca, hosts);
    fs.writeFileSync(f('server.key'), s.key, { mode: 0o600 });
    fs.writeFileSync(f('server.crt'), s.cert);
    fs.writeFileSync(f('server.json'), JSON.stringify({ hosts, expires: Date.now() + 397 * DAY }));
  }

  return {
    key: fs.readFileSync(f('server.key')),
    cert: fs.readFileSync(f('server.crt')),
    caPem: pki.certificateToPem(ca.cert),
    // Format DER : le plus largement accepté par Android et iOS à l'installation
    caDer: Buffer.from(asn1.toDer(pki.certificateToAsn1(ca.cert)).getBytes(), 'binary'),
    caName: ca.cert.subject.getField('CN').value,
    hosts,
    _ca: ca, // pour les tests
  };
}

module.exports = { setupLocalHttps, lanAddresses, createServerCert };

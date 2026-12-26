// Cifra los PDFs (AES-256-GCM, clave PBKDF2-SHA256) y genera docs/downloads/manifest.json.
// En el repositorio solo quedan archivos .pdf.enc; la web los descifra en el navegador.
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');

const { subtle } = webcrypto;
const ENTRADA = process.env.NOMINA_OUTPUT_DIR || './output';
const DESTINO = process.env.NOMINA_PUBLIC_DIR || './docs/downloads';
const MANIFEST = path.join(DESTINO, 'manifest.json');
const ITERACIONES = 600000;
const TEXTO_VERIFICADOR = 'auto-nomina';
const IV_BYTES = 12;

const TIPOS = ['nomina1', 'nomina2', 'prima1', 'prima2', 'retroactivo'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
  'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const deB64 = (texto) => new Uint8Array(Buffer.from(texto, 'base64'));

async function derivarClave(password, salt, iteraciones) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iteraciones },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

// Formato: IV (12 bytes) + contenido cifrado con su etiqueta. El nombre va autenticado.
async function cifrar(clave, nombre, datos) {
  const iv = webcrypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cifrado = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(nombre) }, clave, datos);
  return Buffer.concat([Buffer.from(iv), Buffer.from(cifrado)]);
}

async function descifrar(clave, nombre, datos) {
  return Buffer.from(await subtle.decrypt(
    { name: 'AES-GCM', iv: datos.subarray(0, IV_BYTES), additionalData: new TextEncoder().encode(nombre) },
    clave, datos.subarray(IV_BYTES)));
}

async function abrirClave(password, cifrado) {
  if (!password) return null;
  const clave = await derivarClave(password, deB64(cifrado.salt), cifrado.iteraciones);
  try {
    await descifrar(clave, 'verificador', deB64(cifrado.verificador));
    return clave;
  } catch {
    return null;
  }
}

async function crearClave(password) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const clave = await derivarClave(password, salt, ITERACIONES);
  const verificador = await cifrar(clave, 'verificador', new TextEncoder().encode(TEXTO_VERIFICADOR));
  return { clave, cifrado: { salt: b64(salt), iteraciones: ITERACIONES, verificador: b64(verificador) } };
}

function generarManifest(archivos, cifrado) {
  const porPeriodo = {};
  for (const f of archivos) {
    const m = f.match(/^([a-z0-9]+)-([a-z]+)-(\d{4})\.pdf$/);
    if (!m || !TIPOS.includes(m[1]) || !MESES.includes(m[2])) continue;
    const [, tipo, mes, anio] = m;
    const orden = Number(anio) * 12 + MESES.indexOf(mes);
    porPeriodo[orden] ||= { mes: `${mes[0].toUpperCase()}${mes.slice(1)} ${anio}`, orden };
    porPeriodo[orden][tipo] = f;
  }
  const periodos = Object.values(porPeriodo).sort((a, b) => b.orden - a.orden);
  const ultimo = periodos.find(p => p.nomina1 || p.nomina2) || { mes: '', orden: 0 };

  const actual = { mes: ultimo.mes };
  for (const t of TIPOS) actual[t] = periodos.find(p => p[t])?.[t] || null;

  const historial = periodos
    .filter(p => (p.nomina1 || p.nomina2) && p.orden < ultimo.orden)
    .slice(0, 2)
    .map(p => ({ mes: p.mes, ...Object.fromEntries(TIPOS.map(t => [t, p[t] || null])) }));

  return { cifrado, actual, historial };
}

async function main() {
  const password = process.env.NOMINA_HTML_PASSWORD;
  if (!password) throw new Error('Falta el secret NOMINA_HTML_PASSWORD; no se publica nada sin cifrar.');

  fs.mkdirSync(DESTINO, { recursive: true });
  const listar = (dir, ext) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(ext)) : [];

  const previo = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).cifrado : null;
  const yaCifrados = listar(DESTINO, '.pdf.enc');
  let clave = previo ? await abrirClave(password, previo) : null;
  let cifrado = previo;

  if (!clave) {
    // Primera vez, o cambió la contraseña: hay que volver a cifrar lo existente.
    let anterior = null;
    if (yaCifrados.length) {
      anterior = previo ? await abrirClave(process.env.NOMINA_HTML_PASSWORD_ANTERIOR, previo) : null;
      if (!anterior) {
        throw new Error('La contraseña cambió. Crea el secret NOMINA_HTML_PASSWORD_ANTERIOR con la contraseña previa y vuelve a ejecutar.');
      }
    }
    // Descifrar todo antes de escribir, para no dejar una mezcla de claves si algo falla.
    const abiertos = [];
    for (const f of yaCifrados) {
      const nombre = f.slice(0, -'.enc'.length);
      abiertos.push([nombre, await descifrar(anterior, nombre, fs.readFileSync(path.join(DESTINO, f)))]);
    }
    ({ clave, cifrado } = await crearClave(password));
    for (const [nombre, datos] of abiertos) {
      fs.writeFileSync(path.join(DESTINO, `${nombre}.enc`), await cifrar(clave, nombre, datos));
    }
    if (abiertos.length) console.log(`🔑 Contraseña cambiada: ${abiertos.length} archivos cifrados de nuevo`);
  }

  // PDFs nuevos (output/) y los que aún estén sin cifrar en la carpeta pública
  for (const dir of [DESTINO, ENTRADA]) {
    for (const nombre of listar(dir, '.pdf')) {
      const origen = path.join(dir, nombre);
      const datos = fs.readFileSync(origen);
      if (datos.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${nombre} no es un PDF válido`);
      fs.writeFileSync(path.join(DESTINO, `${nombre}.enc`), await cifrar(clave, nombre, datos));
      fs.unlinkSync(origen);
      console.log(`🔒 Cifrado: ${nombre}`);
    }
  }

  const nombres = listar(DESTINO, '.pdf.enc').map(f => f.slice(0, -'.enc'.length));
  const manifest = generarManifest(nombres, cifrado);
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`✅ Manifest: ${manifest.actual.mes} (${nombres.length} archivos cifrados)`);
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});

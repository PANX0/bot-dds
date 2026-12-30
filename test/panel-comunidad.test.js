// Panel: imagen de bienvenida, prueba de bienvenida, lista del servidor y publicacion de roles.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-com-'));
const dataDir = path.join(raiz, 'data');
const ROL = '890402384923197461';
const CANAL = '1570192447605047367';

const peticionesBot = [];
let respuestaPublicar = { status: 200, cuerpo: { ok: true, mensajeId: '5555555555555555555', canalId: CANAL, errores: [], avisos: [] } };
const botFalso = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => (cuerpo += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    peticionesBot.push({ metodo: req.method, url: req.url, cuerpo: cuerpo ? JSON.parse(cuerpo) : null });
    if (req.url === '/internal/servidor') return res.end(JSON.stringify({ ok: true, nombre: 'Gremio', roles: [{ id: ROL, nombre: 'Guerrero', editable: true }], canales: [{ id: CANAL, nombre: 'roles' }] }));
    if (req.url === '/internal/roles/publicar') { res.statusCode = respuestaPublicar.status; return res.end(JSON.stringify(respuestaPublicar.cuerpo)); }
    if (req.url === '/internal/bienvenida/prueba') return res.end(JSON.stringify({ ok: true }));
    res.end(JSON.stringify({ conectado: true, usuario: 'Bot#1', pingMs: 1, uptimeSeg: 1, version: '1', proximos: { bossMs: 1, recordatorioMs: 2, avisos: [] }, ultimoEnvio: null }));
  });
});

function pedir(puerto, { metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo } = {}) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo === undefined ? null : (Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo));
    const req = http.request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers: { ...(datos ? { 'Content-Length': Buffer.byteLength(datos) } : {}), ...cabeceras } }, (res) => {
      const trozos = [];
      res.on('data', (c) => trozos.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(trozos);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { /* binario */ }
        resolve({ status: res.statusCode, cabeceras: res.headers, buf, json });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
const JSON_OK = { 'Content-Type': 'application/json', 'X-Panel': '1' };
const imagen = (tipo, relleno = 100) => {
  const cab = {
    png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    gif: Buffer.from('GIF89a'),
    webp: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]),
  }[tipo];
  return Buffer.concat([cab, Buffer.alloc(relleno, 7)]);
};
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const subir = (puerto, buf, tipo = 'image/png', extra = {}) => pedir(puerto, { metodo: 'POST', ruta: '/api/bienvenida/imagen', cabeceras: { 'Content-Type': tipo, 'X-Panel': '1', ...extra }, cuerpo: buf });

let servidor, puerto, config;
test.before(async () => {
  await new Promise((r) => botFalso.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { DATA_DIR: dataDir, BOT_API_PORT: String(botFalso.address().port), PANEL_PASSWORD: '' });
  const app = require('../panel/server.js');
  config = require('../lib/config');
  servidor = http.createServer(app);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  puerto = servidor.address().port;
});
test.after(() => { servidor.close(); botFalso.close(); });

test('imagen: se sube un PNG, se guarda en data/ y se puede ver', async () => {
  const buf = imagen('png', 500);
  const r = await subir(puerto, buf);
  assert.equal(r.status, 200);
  assert.equal(r.json.imagen, 'bienvenida.png');
  assert.deepEqual(fs.readFileSync(path.join(dataDir, 'bienvenida.png')), buf);
  assert.equal(config.cargar().bienvenida.imagen, 'bienvenida.png');
  assert.equal(fs.statSync(path.join(dataDir, 'bienvenida.png')).mode & 0o777, 0o600);

  const v = await pedir(puerto, { ruta: '/api/bienvenida/imagen' });
  assert.equal(v.status, 200);
  assert.match(v.cabeceras['content-type'], /image\/png/);
  assert.deepEqual(v.buf, buf);
  assert.equal(v.cabeceras['x-content-type-options'], 'nosniff');
});

test('imagen: el tipo se decide por el contenido, no por lo que diga el navegador', async () => {
  const texto = await subir(puerto, Buffer.from('<script>alert(1)</script> esto no es una imagen'), 'image/png');
  assert.equal(texto.status, 400);
  assert.match(texto.json.error, /no es una imagen/);
  // un JPEG que se anuncia como PNG se guarda como JPG
  const jpg = await subir(puerto, imagen('jpg'), 'image/png');
  assert.equal(jpg.status, 200);
  assert.equal(jpg.json.imagen, 'bienvenida.jpg');
  assert.equal(fs.existsSync(path.join(dataDir, 'bienvenida.png')), false, 'la imagen anterior debe borrarse');
  assert.equal(config.cargar().bienvenida.imagen, 'bienvenida.jpg');
  for (const ext of ['gif', 'webp']) {
    const x = await subir(puerto, imagen(ext), MIME[ext]);
    assert.equal(x.json.imagen, `bienvenida.${ext}`);
  }
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.startsWith('bienvenida.')), ['bienvenida.webp']);
});

test('imagen: SVG, tipos raros, sin encabezado del panel u otro origen se rechazan', async () => {
  const svg = await subir(puerto, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml');
  assert.equal(svg.status, 403);
  const sinCab = await pedir(puerto, { metodo: 'POST', ruta: '/api/bienvenida/imagen', cabeceras: { 'Content-Type': 'image/png' }, cuerpo: imagen('png') });
  assert.equal(sinCab.status, 403);
  const origen = await subir(puerto, imagen('png'), 'image/png', { Origin: 'http://malo.example' });
  assert.equal(origen.status, 403);
  const vacia = await subir(puerto, Buffer.alloc(0));
  assert.equal(vacia.status, 400);
  const corta = await subir(puerto, Buffer.from([0x89, 0x50]));
  assert.equal(corta.status, 400);
});

test('imagen: mas de 8 MB se rechaza con un mensaje claro', async () => {
  const r = await subir(puerto, imagen('png', 8 * 1024 * 1024 + 10));
  assert.equal(r.status, 413);
  assert.match(r.json.error, /8 MB/);
});

test('imagen: quitar la borra y la bienvenida queda sin imagen', async () => {
  await subir(puerto, imagen('png'));
  const q = await pedir(puerto, { metodo: 'POST', ruta: '/api/bienvenida/imagen/quitar', cabeceras: JSON_OK, cuerpo: {} });
  assert.equal(q.status, 200);
  assert.equal(config.cargar().bienvenida.imagen, '');
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.startsWith('bienvenida.')), []);
  assert.equal((await pedir(puerto, { ruta: '/api/bienvenida/imagen' })).status, 404);
});

test('imagen: la configuracion no acepta nombres de archivo distintos', async () => {
  const r = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: { bienvenida: { imagen: '../../etc/passwd' } } });
  assert.equal(r.status, 400);
  assert.match(r.json.errores.join(' '), /imagen/);
});

test('bienvenida: activar/desactivar y editar el mensaje se guarda', async () => {
  const r = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: { bienvenida: { activo: true, titulo: 'Hola {usuario} a {servidor}' } } });
  assert.equal(r.status, 200);
  assert.equal(config.cargar().bienvenida.activo, true);
  assert.equal(config.cargar().bienvenida.titulo, 'Hola {usuario} a {servidor}');
  const off = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: { bienvenida: { activo: false } } });
  assert.equal(off.json.config.bienvenida.activo, false);
});

test('prueba de bienvenida y lista del servidor se reenvian al bot', async () => {
  peticionesBot.length = 0;
  const p = await pedir(puerto, { metodo: 'POST', ruta: '/api/bienvenida/prueba', cabeceras: JSON_OK, cuerpo: { usuarioId: '222222222222222222' } });
  assert.equal(p.status, 200);
  assert.deepEqual(peticionesBot.at(-1), { metodo: 'POST', url: '/internal/bienvenida/prueba', cuerpo: { usuarioId: '222222222222222222' } });
  const s = await pedir(puerto, { ruta: '/api/servidor' });
  assert.equal(s.json.nombre, 'Gremio');
  assert.equal(s.json.roles[0].nombre, 'Guerrero');
});

test('roles: publicar guarda el ID del mensaje que creo el bot', async () => {
  const panel = { id: 'roles', canalId: CANAL, mensajeId: '', titulo: 'Elige tu rol', descripcion: '', color: '#5865f2', entradas: [{ emoji: '⚔️', rolId: ROL }] };
  const g = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: { rolesReaccion: { paneles: [panel] } } });
  assert.equal(g.status, 200);

  peticionesBot.length = 0;
  const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/roles/publicar', cabeceras: JSON_OK, cuerpo: { id: 'roles' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.mensajeId, '5555555555555555555');
  assert.equal(config.cargar().rolesReaccion.paneles[0].mensajeId, '5555555555555555555');
  assert.equal(r.json.config.rolesReaccion.paneles[0].mensajeId, '5555555555555555555');
  assert.equal(peticionesBot[0].cuerpo.titulo, 'Elige tu rol');

  // un segundo "publicar" sobre un mensaje ya existente lo actualiza y no cambia el ID
  const otra = await pedir(puerto, { metodo: 'POST', ruta: '/api/roles/publicar', cabeceras: JSON_OK, cuerpo: { id: 'roles' } });
  assert.equal(otra.status, 200);
  assert.equal(peticionesBot.at(-1).cuerpo.mensajeId, '5555555555555555555');
});

test('roles: publicar un mensaje que no esta guardado, o si el bot falla, informa y no guarda nada raro', async () => {
  const no = await pedir(puerto, { metodo: 'POST', ruta: '/api/roles/publicar', cabeceras: JSON_OK, cuerpo: { id: 'fantasma' } });
  assert.equal(no.status, 404);
  respuestaPublicar = { status: 502, cuerpo: { ok: false, error: 'Missing Access' } };
  const antes = config.cargar().rolesReaccion.paneles[0].mensajeId;
  const mal = await pedir(puerto, { metodo: 'POST', ruta: '/api/roles/publicar', cabeceras: JSON_OK, cuerpo: { id: 'roles' } });
  assert.equal(mal.status, 502);
  assert.equal(mal.json.error, 'Missing Access');
  assert.equal(config.cargar().rolesReaccion.paneles[0].mensajeId, antes);
});

test('roles: la configuracion invalida se rechaza con mensajes claros', async () => {
  const r = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: { rolesReaccion: { paneles: [{ id: 'x', canalId: '', titulo: 'T', color: '#112233', entradas: [{ emoji: 'hola', rolId: '' }] }] } } });
  assert.equal(r.status, 400);
  const t = r.json.errores.join(' | ');
  assert.match(t, /canal/);
  assert.match(t, /emoji no es válido/);
});

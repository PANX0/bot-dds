// Pruebas del panel web: se levanta el servidor real, con "systemctl", "journalctl" y "sudo"
// falsos (que solo registran lo que reciben) y una API de bot falsa.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
const registro = path.join(tmp, 'llamadas.log');

function stub(nombre, cuerpo) {
  const f = path.join(bin, nombre);
  fs.writeFileSync(f, `#!/usr/bin/env bash\necho "${nombre} $*" >> "${registro}"\n${cuerpo}\n`, { mode: 0o755 });
  return f;
}
const systemctl = stub('systemctl', 'case "$1" in is-active) echo active;; show) echo "Mon 2026-12-28 12:00:00 -03";; esac');
stub('journalctl', 'echo "2026-12-28T12:00:00-0300 host node[1]: linea uno"; echo "2026-12-28T12:00:01-0300 host node[1]: linea dos"');
stub('sudo', `if [ -f "${tmp}/sudo-falla" ]; then echo "sudo: a password is required" >&2; exit 1; fi`);

// Bot falso (API interna)
const llamadasBot = [];
let botActivo = true;
const botFalso = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => (cuerpo += c));
  req.on('end', () => {
    if (!botActivo) { req.socket.destroy(); return; }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/internal/status') {
      return res.end(JSON.stringify({ conectado: true, usuario: 'Bot#0001', pingMs: 40, uptimeSeg: 99, version: '1.0.0', proximos: { bossMs: 1, recordatorioMs: 2, avisos: [] }, ultimoEnvio: null }));
    }
    llamadasBot.push({ url: req.url, cuerpo: JSON.parse(cuerpo || '{}') });
    res.end(JSON.stringify({ ok: true }));
  });
});

const baseEnv = {
  DATA_DIR: path.join(tmp, 'data'),
  SYSTEMCTL_BIN: systemctl,
  PATH: `${bin}:${process.env.PATH}`,
};

function cargarPanel(extra = {}) {
  Object.assign(process.env, baseEnv, { PANEL_PASSWORD: '', ...extra });
  for (const k of Object.keys(require.cache)) {
    if (k.includes(`${path.sep}panel${path.sep}server.js`) || k.endsWith(`${path.sep}lib${path.sep}config.js`)) delete require.cache[k];
  }
  return require('../panel/server.js');
}

function pedir(puerto, { metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo } = {}) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo === undefined ? null : (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo));
    const req = http.request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers: { ...(datos ? { 'Content-Length': Buffer.byteLength(datos) } : {}), ...cabeceras } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(t); } catch { /* no es JSON */ }
        resolve({ status: res.statusCode, cabeceras: res.headers, texto: t, json });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
const JSON_OK = { 'Content-Type': 'application/json', 'X-Panel': '1' };

let servidor, puerto;
test.before(async () => {
  await new Promise((r) => botFalso.listen(0, '127.0.0.1', r));
  process.env.BOT_API_PORT = String(botFalso.address().port);
  const app = cargarPanel();
  servidor = http.createServer(app);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  puerto = servidor.address().port;
});
test.after(() => { servidor.close(); botFalso.close(); });

test('GET /api/estado combina el servicio y el bot', async () => {
  const r = await pedir(puerto, { ruta: '/api/estado' });
  assert.equal(r.status, 200);
  assert.equal(r.json.servicio.estado, 'active');
  assert.equal(r.json.servicio.nombre, 'discord-bot');
  assert.equal(r.json.bot.usuario, 'Bot#0001');
  assert.equal(r.json.protegido, false);
});

test('GET /api/estado con el bot caído sigue respondiendo', async () => {
  botActivo = false;
  const r = await pedir(puerto, { ruta: '/api/estado' });
  botActivo = true;
  assert.equal(r.status, 200);
  assert.equal(r.json.bot, null);
  assert.match(r.json.errorBot, /No se pudo hablar con el bot/);
});

test('la pantalla se sirve con cabeceras de seguridad', async () => {
  const r = await pedir(puerto, { ruta: '/' });
  assert.equal(r.status, 200);
  assert.match(r.texto, /Panel del bot/);
  assert.match(r.cabeceras['content-security-policy'], /default-src 'self'/);
  assert.equal(r.cabeceras['x-frame-options'], 'DENY');
  assert.equal(r.cabeceras['x-powered-by'], undefined);
  for (const f of ['/app.js', '/style.css']) assert.equal((await pedir(puerto, { ruta: f })).status, 200);
});

test('no se pueden leer archivos fuera de public/ (el .env no se filtra)', async () => {
  for (const ruta of ['/../../.env', '/%2e%2e/%2e%2e/.env', '/..%2f..%2f.env', '/.env', '/../server.js']) {
    const r = await pedir(puerto, { ruta });
    assert.notEqual(r.status, 200, ruta);
    assert.ok(!/TOKEN=/.test(r.texto), ruta);
  }
});

test('GET /api/config devuelve la configuración y los días', async () => {
  const r = await pedir(puerto, { ruta: '/api/config' });
  assert.equal(r.status, 200);
  assert.equal(r.json.config.boss.hora, '21:30');
  assert.equal(r.json.dias[6], 'Sábado');
});

test('PUT /api/config: guarda lo válido y rechaza lo inválido', async () => {
  const buena = (await pedir(puerto, { ruta: '/api/config' })).json.config;
  buena.boss.hora = '22:15';
  const ok = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: buena });
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'config.json'), 'utf8')).boss.hora, '22:15');

  buena.boss.hora = 'mal';
  const mal = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: buena });
  assert.equal(mal.status, 400);
  assert.ok(mal.json.errores.some((e) => e.includes('boss.hora')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'config.json'), 'utf8')).boss.hora, '22:15');
});

test('protección CSRF: sin encabezado propio, sin JSON o con otro origen se rechaza', async () => {
  const cuerpo = { tipo: 'aviso' };
  const casos = [
    { cabeceras: { 'Content-Type': 'application/json' } },                                            // sin X-Panel
    { cabeceras: { 'Content-Type': 'text/plain', 'X-Panel': '1' } },                                  // no JSON
    { cabeceras: { ...JSON_OK, Origin: 'http://pagina-maliciosa.example' } },                         // otro origen
    { cabeceras: { 'Content-Type': 'application/x-www-form-urlencoded' }, cuerpo: 'tipo=aviso' },     // formulario clásico
  ];
  for (const c of casos) {
    const antes = llamadasBot.length;
    const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/enviar', cuerpo, ...c });
    assert.equal(r.status, 403, JSON.stringify(c.cabeceras));
    assert.equal(llamadasBot.length, antes);
  }
  const reinicios = () => (fs.readFileSync(registro, 'utf8').match(/restart/g) || []).length;
  const antes = reinicios();
  const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/reiniciar', cabeceras: { 'Content-Type': 'application/json' }, cuerpo: {} });
  assert.equal(r.status, 403);
  assert.equal(reinicios(), antes);
});

test('el mismo origen sí está permitido', async () => {
  const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/enviar', cabeceras: { ...JSON_OK, Origin: `http://127.0.0.1:${puerto}` }, cuerpo: { tipo: 'aviso', minutos: 7 } });
  assert.equal(r.status, 200);
  assert.deepEqual(llamadasBot.at(-1).cuerpo.minutos, 7);
});

test('POST /api/enviar reenvía al bot; con el bot caído responde 502', async () => {
  const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/enviar', cabeceras: JSON_OK, cuerpo: { tipo: 'personalizado', texto: 'hola', mencionarRol: true } });
  assert.equal(r.status, 200);
  assert.deepEqual(llamadasBot.at(-1), { url: '/internal/send', cuerpo: { tipo: 'personalizado', texto: 'hola', mencionarRol: true } });
  botActivo = false;
  const caido = await pedir(puerto, { metodo: 'POST', ruta: '/api/enviar', cabeceras: JSON_OK, cuerpo: { tipo: 'aviso' } });
  botActivo = true;
  assert.equal(caido.status, 502);
});

test('GET /api/logs lee el servicio correcto sin pasar por un shell', async () => {
  const r = await pedir(puerto, { ruta: '/api/logs?lineas=50' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.lineas.length, 2);
  assert.match(fs.readFileSync(registro, 'utf8'), /journalctl -u discord-bot -n 50 --no-pager -o short-iso/);
  const raro = await pedir(puerto, { ruta: '/api/logs?lineas=1;rm%20-rf%20/' });
  assert.equal(raro.status, 200); // se interpreta como número (150) o el mínimo, nunca se ejecuta
  assert.match(fs.readFileSync(registro, 'utf8'), /journalctl -u discord-bot -n 10 --no-pager/);
});

test('POST /api/reiniciar usa sudo -n con el comando exacto; sin permiso da un mensaje claro', async () => {
  const r = await pedir(puerto, { metodo: 'POST', ruta: '/api/reiniciar', cabeceras: JSON_OK, cuerpo: {} });
  assert.equal(r.status, 200);
  assert.ok(fs.readFileSync(registro, 'utf8').includes(`sudo -n ${systemctl} restart discord-bot`));

  fs.writeFileSync(path.join(tmp, 'sudo-falla'), '');
  const sinPermiso = await pedir(puerto, { metodo: 'POST', ruta: '/api/reiniciar', cabeceras: JSON_OK, cuerpo: {} });
  fs.unlinkSync(path.join(tmp, 'sudo-falla'));
  assert.equal(sinPermiso.status, 500);
  assert.match(sinPermiso.json.error, /instalar-panel\.sh/);
});

test('límite de reinicios por minuto', async () => {
  let ultimo;
  for (let i = 0; i < 6; i++) {
    ultimo = await pedir(puerto, { metodo: 'POST', ruta: '/api/reiniciar', cabeceras: JSON_OK, cuerpo: {} });
  }
  assert.equal(ultimo.status, 429);
});

test('JSON roto y rutas /api desconocidas', async () => {
  const roto = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: JSON_OK, cuerpo: '{no es json' });
  assert.equal(roto.status, 400);
  const nada = await pedir(puerto, { ruta: '/api/no-existe' });
  assert.equal(nada.status, 404);
});

test('modo con contraseña: exige Basic auth', async () => {
  const app = cargarPanel({ PANEL_PASSWORD: 'secreta' });
  const s = http.createServer(app);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  try {
    const sin = await pedir(p, { ruta: '/api/estado' });
    assert.equal(sin.status, 401);
    assert.match(sin.cabeceras['www-authenticate'], /Basic/);
    const mal = await pedir(p, { ruta: '/api/estado', cabeceras: { Authorization: 'Basic ' + Buffer.from('x:incorrecta').toString('base64') } });
    assert.equal(mal.status, 401);
    const bien = await pedir(p, { ruta: '/api/estado', cabeceras: { Authorization: 'Basic ' + Buffer.from('cualquiera:secreta').toString('base64') } });
    assert.equal(bien.status, 200);
    assert.equal(bien.json.protegido, true);
    assert.equal((await pedir(p, { ruta: '/' })).status, 401);
  } finally {
    s.close();
  }
});

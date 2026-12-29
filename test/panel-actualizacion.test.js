// Endpoints de actualizacion del panel, con un repositorio git temporal como REPO_DIR
// y comandos del sistema falsos (systemctl, sudo, journalctl).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env: GENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-act-'));
const origen = path.join(raiz, 'origen.git');
const dev = path.join(raiz, 'dev');
const maquina = path.join(raiz, 'maquina');
git(raiz, 'init', '-q', '--bare', '-b', 'main', origen);
git(raiz, 'clone', '-q', origen, dev);
fs.writeFileSync(path.join(dev, 'README.md'), 'v1\n');
git(dev, 'add', '-A'); git(dev, 'commit', '-q', '-m', 'v1'); git(dev, 'push', '-q', 'origin', 'HEAD:main');
git(raiz, 'clone', '-q', origen, maquina);

const bin = path.join(raiz, 'bin');
fs.mkdirSync(bin);
const registro = path.join(raiz, 'llamadas.log');
function stub(nombre, cuerpo) {
  const f = path.join(bin, nombre);
  fs.writeFileSync(f, `#!/usr/bin/env bash\necho "${nombre} $*" >> "${registro}"\n${cuerpo}\n`, { mode: 0o755 });
  return f;
}
const systemctl = stub('systemctl', 'case "$1" in is-active) if [ "$2" = "actualizar-bot.timer" ]; then echo active; else echo active; fi;; show) echo "Mon";; esac');
stub('sudo', 'exit 0');
stub('journalctl', 'echo x');

const botFalso = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ conectado: true, usuario: 'Bot#1', pingMs: 1, uptimeSeg: 1, version: '1', proximos: { bossMs: 1, recordatorioMs: 2, avisos: [] }, ultimoEnvio: null }));
});

function pedir(puerto, { metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo } = {}) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo === undefined ? null : JSON.stringify(cuerpo);
    const req = http.request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers: { ...(datos ? { 'Content-Length': Buffer.byteLength(datos) } : {}), ...cabeceras } }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, json, texto: t }); });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
const OK = { 'Content-Type': 'application/json', 'X-Panel': '1' };

let servidor, puerto, app, salidas = 0;
test.before(async () => {
  await new Promise((r) => botFalso.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    DATA_DIR: path.join(raiz, 'data'),
    REPO_DIR: maquina,
    SYSTEMCTL_BIN: systemctl,
    PATH: `${bin}:${process.env.PATH}`,
    BOT_API_PORT: String(botFalso.address().port),
    MOONRAKER_PORT: '1', // nadie escucha: se asume que no imprime
    PANEL_PASSWORD: '',
  });
  app = require('../panel/server.js');
  app.locals.salir = () => { salidas++; };
  servidor = http.createServer(app);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  puerto = servidor.address().port;
});
test.after(() => { servidor.close(); botFalso.close(); });

test('GET /api/actualizacion: estado completo y aviso del actualizador antiguo', async () => {
  const r = await pedir(puerto, { ruta: '/api/actualizacion' });
  assert.equal(r.status, 200);
  assert.equal(r.json.rama, 'main');
  assert.equal(r.json.totalPendientes, 0);
  assert.equal(r.json.timerAntiguo, true);
  assert.equal(r.json.imprimiendo, false);
  assert.equal(r.json.auto, true);
  assert.equal(r.json.hora, '04:00');
  assert.ok(r.json.proximaAutoMs > Date.now());
});

test('las ordenes de actualizacion exigen el encabezado del panel (CSRF)', async () => {
  for (const ruta of ['/api/actualizacion/buscar', '/api/actualizacion/aplicar', '/api/actualizacion/rama']) {
    const r = await pedir(puerto, { metodo: 'POST', ruta, cabeceras: { 'Content-Type': 'application/json' }, cuerpo: {} });
    assert.equal(r.status, 403, ruta);
    const o = await pedir(puerto, { metodo: 'POST', ruta, cabeceras: { ...OK, Origin: 'http://malo.example' }, cuerpo: {} });
    assert.equal(o.status, 403, ruta);
  }
});

test('buscar, aplicar y reiniciar el panel al final', async () => {
  fs.mkdirSync(path.join(dev, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dev, 'lib', 'x.js'), 'module.exports = 1;\n');
  git(dev, 'add', '-A'); git(dev, 'commit', '-q', '-m', 'Nuevo en lib'); git(dev, 'push', '-q', 'origin', 'HEAD:main');
  const nuevo = git(dev, 'rev-parse', 'HEAD');

  const b = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/buscar', cabeceras: OK, cuerpo: {} });
  assert.equal(b.status, 200);
  assert.equal(b.json.totalPendientes, 1);

  const est = await pedir(puerto, { ruta: '/api/estado' });
  assert.equal(est.json.actualizacion.pendientes, 1);

  const a = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/aplicar', cabeceras: OK, cuerpo: {} });
  assert.equal(a.status, 202);
  assert.equal(a.json.commits, 1);
  await app.locals.actualizador.esperar();
  assert.equal(git(maquina, 'rev-parse', 'HEAD'), nuevo);
  assert.match(fs.readFileSync(registro, 'utf8'), /sudo -n .*restart discord-bot/);
  await new Promise((r) => setTimeout(r, 1800)); // el panel se reinicia 1,5 s despues
  assert.equal(salidas, 1);

  const e = await pedir(puerto, { ruta: '/api/actualizacion' });
  assert.equal(e.json.ultimo.ok, true);
  assert.equal(e.json.totalPendientes, 0);
  assert.ok(e.json.pasos.length > 3);

  const otra = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/aplicar', cabeceras: OK, cuerpo: {} });
  assert.equal(otra.status, 409);
  assert.equal(otra.json.codigo, 'al-dia');
});

test('cambio de rama: valida el nombre y rechaza ramas que no existen', async () => {
  const mala = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/rama', cabeceras: OK, cuerpo: { rama: '--delete' } });
  assert.equal(mala.status, 400);
  const noEx = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/rama', cabeceras: OK, cuerpo: { rama: 'fantasma' } });
  assert.equal(noEx.status, 409);
  assert.equal(noEx.json.codigo, 'no-existe');
  const sin = await pedir(puerto, { metodo: 'POST', ruta: '/api/actualizacion/rama', cabeceras: OK, cuerpo: {} });
  assert.equal(sin.status, 400);
});

test('la hora y el modo automatico se guardan en la configuracion y se validan', async () => {
  const bien = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: OK, cuerpo: { actualizacion: { auto: false, hora: '03:15' } } });
  assert.equal(bien.status, 200);
  const e = await pedir(puerto, { ruta: '/api/actualizacion' });
  assert.equal(e.json.auto, false);
  assert.equal(e.json.hora, '03:15');
  assert.equal(e.json.proximaAutoMs, null);
  const mal = await pedir(puerto, { metodo: 'PUT', ruta: '/api/config', cabeceras: OK, cuerpo: { actualizacion: { auto: 'si', hora: '25:99' } } });
  assert.equal(mal.status, 400);
  assert.match(mal.json.errores.join(' '), /actualizacion/);
});

// Pruebas del actualizador con repositorios git reales (origen "bare" + clon de desarrollo + clon de la maquina).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { crearActualizador } = require('../lib/actualizador');

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const escribir = (dir, archivos) => {
  for (const [f, c] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
};

/** Crea origen + dev + maquina, con una primera version en main. */
function entorno() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'act-'));
  const origen = path.join(raiz, 'origen.git');
  const dev = path.join(raiz, 'dev');
  const maquina = path.join(raiz, 'maquina');
  git(raiz, 'init', '-q', '--bare', '-b', 'main', origen);
  git(raiz, 'clone', '-q', origen, dev);
  escribir(dev, {
    'README.md': 'v1\n',
    'package.json': '{"name":"x","version":"1.0.0"}\n',
    'server.js': 'module.exports = 1;\n',
    'lib/a.js': 'module.exports = 1;\n',
    '.gitignore': 'data/\n',
  });
  git(dev, 'add', '-A'); git(dev, 'commit', '-q', '-m', 'v1'); git(dev, 'push', '-q', 'origin', 'HEAD:main');
  git(raiz, 'clone', '-q', origen, maquina);
  return { raiz, origen, dev, maquina, data: path.join(maquina, 'data') };
}

function subir(env, archivos, msg, rama = 'main') {
  escribir(env.dev, archivos);
  git(env.dev, 'add', '-A'); git(env.dev, 'commit', '-q', '-m', msg);
  git(env.dev, 'push', '-q', 'origin', `HEAD:${rama}`);
  return git(env.dev, 'rev-parse', 'HEAD');
}

const T0 = Date.parse('2026-12-29T07:30:00Z'); // 04:30 en Chile (verano, UTC-3)

function crear(env, extra = {}) {
  const sim = { botListo: true, imprimiendo: false, t: T0, cfg: { actualizacion: { auto: true, hora: '04:00' } } };
  const llamadas = { bot: 0, panel: 0, deps: 0 };
  const act = crearActualizador({
    repoDir: env.maquina,
    dataDir: env.data,
    getConfig: () => sim.cfg,
    reiniciarBot: async () => { llamadas.bot++; return { ok: true }; },
    botListo: async () => sim.botListo,
    imprimiendo: async () => sim.imprimiendo,
    reiniciarPanel: () => { llamadas.panel++; },
    instalarDeps: async () => { llamadas.deps++; return { ok: true }; },
    ahora: () => sim.t,
    esperaBotMs: 300,
    intervaloBotMs: 20,
    retardoPanelMs: 20,
    ...extra,
  });
  return { act, sim, llamadas };
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const headMaquina = (env) => git(env.maquina, 'rev-parse', 'HEAD');

test('sin cambios: dice que ya esta al dia', async () => {
  const env = entorno();
  const { act } = crear(env);
  const r = await act.aplicar();
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'al-dia');
});

test('buscar y estado muestran los cambios pendientes', async () => {
  const env = entorno();
  const { act } = crear(env);
  subir(env, { 'README.md': 'v2\n' }, 'Actualizar README');
  const r = await act.buscar();
  assert.equal(r.ok, true);
  assert.equal(r.estado.totalPendientes, 1);
  assert.equal(r.estado.pendientes[0].asunto, 'Actualizar README');
  assert.equal(r.estado.rama, 'main');
  assert.equal(r.estado.upstream, 'origin/main');
  assert.equal(act.resumen().pendientes, 1);
  assert.ok(r.estado.ramas.includes('main'));
});

test('cambio solo de documentacion: no reinicia nada', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  const nuevo = subir(env, { 'README.md': 'v2\n' }, 'Docs');
  const r = await act.aplicar();
  assert.equal(r.ok, true);
  await act.esperar();
  await pausa(60);
  assert.equal(headMaquina(env), nuevo);
  assert.deepEqual(llamadas, { bot: 0, panel: 0, deps: 0 });
  const st = await act.estado();
  assert.equal(st.ultimo.ok, true);
  assert.equal(st.totalPendientes, 0);
});

test('cambio en server.js: reinicia el bot pero no el panel', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.deepEqual(llamadas, { bot: 1, panel: 0, deps: 0 });
});

test('cambio en lib/: reinicia el bot y el panel', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  subir(env, { 'lib/a.js': 'module.exports = 2;\n' }, 'Lib');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.deepEqual(llamadas, { bot: 1, panel: 1, deps: 0 });
  assert.equal(act._guardado().ultimo.reinicioPanel, true);
});

test('cambio solo en panel/: reinicia el panel pero no el bot', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  subir(env, { 'panel/public/app.js': '// nuevo\n' }, 'Panel');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.deepEqual(llamadas, { bot: 0, panel: 1, deps: 0 });
});

test('cambio en package.json: instala dependencias y reinicia ambos', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  subir(env, { 'package.json': '{"name":"x","version":"1.1.0"}\n' }, 'Deps');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.deepEqual(llamadas, { bot: 1, panel: 1, deps: 1 });
});

test('error de sintaxis: no reinicia nada, vuelve a la version anterior y marca la version como fallida', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  const viejo = headMaquina(env);
  const roto = subir(env, { 'lib/a.js': 'module.exports = ;\n' }, 'Roto');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.equal(headMaquina(env), viejo);
  assert.deepEqual(llamadas, { bot: 0, panel: 0, deps: 0 });
  const g = act._guardado();
  assert.equal(g.ultimo.ok, false);
  assert.equal(g.ultimo.revertido, true);
  assert.match(g.ultimo.motivo, /sintaxis/i);
  assert.ok(g.fallidos[roto]);
  const st = await act.estado();
  assert.equal(st.fallido.sha, roto.slice(0, 7));

  // Una correccion posterior si se aplica
  const bueno = subir(env, { 'lib/a.js': 'module.exports = 3;\n' }, 'Arreglo');
  const r = await act.aplicar(); assert.equal(r.ok, true);
  await act.esperar();
  assert.equal(headMaquina(env), bueno);
  assert.equal(act._guardado().ultimo.ok, true);
});

test('el panel nuevo que no carga tambien se revierte', async () => {
  const env = entorno();
  subir(env, { 'panel/server.js': 'module.exports = 1;\n' }, 'Panel base');
  git(env.maquina, 'pull', '-q');
  const { act, llamadas } = crear(env);
  const viejo = headMaquina(env);
  subir(env, { 'panel/server.js': "throw new Error('no arranca');\n" }, 'Panel roto');
  await act.aplicar(); await act.esperar(); await pausa(60);
  assert.equal(headMaquina(env), viejo);
  assert.match(act._guardado().ultimo.motivo, /no carga/i);
  assert.equal(llamadas.bot, 0);
});

test('si el bot no vuelve a conectarse, se revierte y se reinicia con la version anterior', async () => {
  const env = entorno();
  const { act, sim, llamadas } = crear(env);
  const viejo = headMaquina(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot que no conecta');
  sim.botListo = false;
  await act.aplicar();
  await act.esperar();
  assert.equal(headMaquina(env), viejo);
  assert.equal(llamadas.bot, 2); // reinicio con la version nueva + reinicio tras volver atras
  const g = act._guardado();
  assert.equal(g.ultimo.ok, false);
  assert.match(g.ultimo.motivo, /no volvió a conectarse/);
});

test('si falla el reinicio del bot (sin permiso sudo), se revierte con el motivo', async () => {
  const env = entorno();
  const { act } = crear(env, { reiniciarBot: async () => ({ ok: false, error: 'Falta el permiso para reiniciar' }) });
  const viejo = headMaquina(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');
  await act.aplicar(); await act.esperar();
  assert.equal(headMaquina(env), viejo);
  assert.match(act._guardado().ultimo.motivo, /permiso/);
});

test('si falla npm install, se revierte y se reinstalan las dependencias anteriores', async () => {
  const env = entorno();
  let veces = 0;
  const { act } = crear(env, { instalarDeps: async () => { veces++; return veces === 1 ? { ok: false, error: 'ERR npm' } : { ok: true }; } });
  const viejo = headMaquina(env);
  subir(env, { 'package.json': '{"name":"x","version":"2.0.0"}\n' }, 'Deps rotas');
  await act.aplicar(); await act.esperar();
  assert.equal(headMaquina(env), viejo);
  assert.equal(veces, 2);
});

test('cambios locales sin guardar: se niega a actualizar y no toca nada', async () => {
  const env = entorno();
  const { act } = crear(env);
  subir(env, { 'README.md': 'v2\n' }, 'Docs');
  fs.writeFileSync(path.join(env.maquina, 'README.md'), 'editado a mano\n');
  const viejo = headMaquina(env);
  const r = await act.aplicar();
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'sucio');
  assert.equal(headMaquina(env), viejo);
  assert.equal(fs.readFileSync(path.join(env.maquina, 'README.md'), 'utf8'), 'editado a mano\n');
});

test('cambios propios en la maquina (no estan en GitHub): se niega a actualizar', async () => {
  const env = entorno();
  const { act } = crear(env);
  escribir(env.maquina, { 'local.txt': 'mio\n' });
  git(env.maquina, 'add', '-A'); git(env.maquina, 'commit', '-q', '-m', 'local');
  subir(env, { 'README.md': 'v2\n' }, 'Docs');
  const r = await act.aplicar();
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'divergente');
});

test('con la impresora imprimiendo espera, salvo que se fuerce', async () => {
  const env = entorno();
  const { act, sim } = crear(env);
  subir(env, { 'README.md': 'v2\n' }, 'Docs');
  sim.imprimiendo = true;
  const r = await act.aplicar();
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'imprimiendo');
  const f = await act.aplicar({ forzar: true });
  assert.equal(f.ok, true);
  await act.esperar();
});

test('dos actualizaciones a la vez: la segunda se rechaza', async () => {
  const env = entorno();
  const { act } = crear(env);
  subir(env, { 'README.md': 'v2\n' }, 'Docs');
  const [a, b] = await Promise.all([act.aplicar(), act.aplicar()]);
  assert.equal([a, b].filter((x) => x.ok).length, 1);
  assert.match([a, b].find((x) => !x.ok).error, /en curso/);
  await act.esperar();
});

test('sin red: avisa y no cambia nada', async () => {
  const env = entorno();
  const { act } = crear(env);
  git(env.maquina, 'remote', 'set-url', 'origin', path.join(env.raiz, 'no-existe.git'));
  const r = await act.aplicar();
  assert.equal(r.ok, false);
  assert.match(r.error, /GitHub/);
  const b = await act.buscar();
  assert.equal(b.ok, false);
});

test('cambio de rama: cambia, verifica y deja la maquina siguiendo esa rama', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  git(env.dev, 'checkout', '-q', '-b', 'panel-web');
  const nuevo = subir(env, { 'lib/a.js': 'module.exports = 9;\n' }, 'En la rama', 'panel-web');
  const st = await act.buscar();
  assert.ok(st.estado.ramas.includes('panel-web'));

  const r = await act.cambiarRama('panel-web');
  assert.equal(r.ok, true);
  await act.esperar(); await pausa(60);
  assert.equal(headMaquina(env), nuevo);
  assert.equal(git(env.maquina, 'rev-parse', '--abbrev-ref', 'HEAD'), 'panel-web');
  assert.equal(git(env.maquina, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/panel-web');
  assert.deepEqual(llamadas, { bot: 1, panel: 1, deps: 0 });

  // y de vuelta a main
  const v = await act.cambiarRama('main');
  assert.equal(v.ok, true);
  await act.esperar();
  assert.equal(git(env.maquina, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('cambio de rama: nombres invalidos, inexistentes o la misma se rechazan', async () => {
  const env = entorno();
  const { act } = crear(env);
  for (const mala of ['', '../x', 'a b', 'x;rm -rf', '--delete', '-f', 'a..b', 'rama$(id)']) {
    const r = await act.cambiarRama(mala);
    assert.equal(r.ok, false, `debia rechazar ${JSON.stringify(mala)}`);
  }
  assert.equal((await act.cambiarRama('no-existe')).codigo, 'no-existe');
  assert.equal((await act.cambiarRama('main')).codigo, 'misma');
});

test('cambio de rama a una version rota: vuelve a la rama anterior', async () => {
  const env = entorno();
  const { act } = crear(env);
  const viejo = headMaquina(env);
  git(env.dev, 'checkout', '-q', '-b', 'mala');
  subir(env, { 'lib/a.js': 'module.exports = ;\n' }, 'Rota', 'mala');
  const r = await act.cambiarRama('mala');
  assert.equal(r.ok, true);
  await act.esperar();
  assert.equal(git(env.maquina, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(headMaquina(env), viejo);
  assert.equal(act._guardado().ultimo.ok, false);
});

test('modo automatico: aplica a la hora programada, una sola vez por dia', async () => {
  const env = entorno();
  const { act, sim, llamadas } = crear(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');

  sim.t = Date.parse('2026-12-29T05:00:00Z'); // 02:00 Chile: aun no es la hora
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 0);

  sim.t = Date.parse('2026-12-29T07:30:00Z'); // 04:30 Chile
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 1);

  subir(env, { 'server.js': 'module.exports = 3;\n' }, 'Otro cambio');
  sim.t = Date.parse('2026-12-29T07:40:00Z'); // mismo dia, ya se proceso
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 1);

  sim.t = Date.parse('2026-12-30T07:10:00Z'); // al dia siguiente si
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 2);
});

test('modo automatico: fuera de la ventana de 3 horas no actua', async () => {
  const env = entorno();
  const { act, sim, llamadas } = crear(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');
  sim.t = Date.parse('2026-12-29T12:00:00Z'); // 09:00 Chile
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 0);
});

test('modo automatico desactivado: no hace nada', async () => {
  const env = entorno();
  const { act, sim, llamadas } = crear(env);
  sim.cfg = { actualizacion: { auto: false, hora: '04:00' } };
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 0);
  assert.equal((await act.estado()).proximaAutoMs, null);
});

test('modo automatico: si imprime espera y reintenta despues; no repite una version que fallo', async () => {
  const env = entorno();
  const { act, sim, llamadas } = crear(env);
  subir(env, { 'server.js': 'module.exports = 2;\n' }, 'Bot');
  sim.imprimiendo = true;
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 0);

  sim.imprimiendo = false;
  sim.t += 6 * 60 * 1000;
  await act.tick(); await act.esperar();
  assert.equal(llamadas.bot, 1);

  // version rota: falla una vez y al dia siguiente no la reintenta
  const viejo = headMaquina(env);
  subir(env, { 'lib/a.js': 'module.exports = ;\n' }, 'Rota');
  sim.t = Date.parse('2026-12-30T07:10:00Z');
  await act.tick(); await act.esperar();
  assert.equal(headMaquina(env), viejo);
  assert.equal(act._guardado().ultimo.ok, false);
  const fin1 = act._guardado().ultimo.fin;
  sim.t = Date.parse('2026-12-31T07:10:00Z');
  await act.tick(); await act.esperar();
  assert.equal(act._guardado().ultimo.fin, fin1, 'no debia volver a intentarlo');
});

test('modo automatico: cambios locales en la maquina se omiten y se registra', async () => {
  const env = entorno();
  const { act, llamadas } = crear(env);
  subir(env, { 'README.md': 'v2\n' }, 'Docs');
  fs.writeFileSync(path.join(env.maquina, 'README.md'), 'a mano\n');
  await act.tick(); await act.esperar();
  assert.equal(act._guardado().ultimo.omitido, true);
  assert.equal(llamadas.bot, 0);
});

test('el resultado y las versiones fallidas sobreviven a un reinicio del panel', async () => {
  const env = entorno();
  const a = crear(env);
  const roto = subir(env, { 'lib/a.js': 'module.exports = ;\n' }, 'Rota');
  await a.act.aplicar(); await a.act.esperar();
  const b = crear(env); // instancia nueva, mismo dataDir
  assert.equal(b.act._guardado().ultimo.ok, false);
  assert.ok(b.act._guardado().fallidos[roto]);
  const st = await b.act.estado();
  assert.equal(st.ultimo.ok, false);
  assert.equal(fs.statSync(path.join(env.data, 'actualizacion.json')).mode & 0o777, 0o600);
});

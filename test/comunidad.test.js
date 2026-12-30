// Bienvenida por privado y roles por reaccion, con un Discord simulado.

console.log = (...a) => console.error(...a);

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comunidad-'));
process.env.DATA_DIR = dataDir;
const config = require('../lib/config');
const { construir, crearBienvenida } = require('../lib/bienvenida');
const { crearRolesReaccion, buscarRol } = require('../lib/roles-reaccion');
const { analizarEmoji, claveDeReaccion } = require('../lib/emoji');
const { iniciarApiInterna } = require('../lib/api-interna');

const ROL_A = '890402384923197461';
const ROL_B = '890402384923197462';
const CANAL = '1570192447605047367';
const MSG = '1111111111111111111';

function cfgCon(parcial) { return config.validar(parcial).config; }

// ── emoji ─────────────────────────────────────────────────────────
test('emoji: unicode, con selector de variante, banderas, teclas y personalizados', () => {
  for (const ok of ['⚔️', '⚔', '🐉', '👍🏽', '🇨🇱', '1️⃣', '<:logo_bdo:123456789012345678>', '<a:fuego:123456789012345678>']) {
    assert.equal(analizarEmoji(ok).ok, true, ok);
  }
  for (const mal of ['', 'a', 'hola', '12', ':sword:', '<:x:1>', '<:logo:abc>', '⚔️ ⚔️', 5, null, '🐉'.repeat(20)]) {
    assert.equal(analizarEmoji(mal).ok, false, String(mal));
  }
  assert.equal(analizarEmoji('⚔️').clave, analizarEmoji('⚔').clave);
  assert.equal(analizarEmoji('<:logo_bdo:123456789012345678>').clave, '123456789012345678');
  assert.equal(claveDeReaccion({ id: null, name: '⚔️' }), '⚔');
  assert.equal(claveDeReaccion({ id: '123456789012345678', name: 'logo_bdo' }), '123456789012345678');
});

// ── configuracion ─────────────────────────────────────────────────
test('configuracion: la bienvenida viene desactivada y con un saludo listo', () => {
  const c = config.validar({}).config;
  assert.equal(c.bienvenida.activo, false);
  assert.match(c.bienvenida.titulo, /\{servidor\}/);
  assert.match(c.bienvenida.descripcion, /\{miembros\}/);
  assert.equal(c.rolesReaccion.activo, true);
  assert.deepEqual(c.rolesReaccion.paneles, []);
});

test('configuracion: valida la bienvenida y la imagen (sin rutas raras)', () => {
  assert.equal(config.validar({ bienvenida: { imagen: 'bienvenida.png' } }).ok, true);
  for (const mala of ['../../etc/passwd', 'otra.png', 'bienvenida.svg', 'bienvenida.png/../x', '/etc/passwd']) {
    const r = config.validar({ bienvenida: { imagen: mala } });
    assert.equal(r.ok, false, mala);
  }
  assert.equal(config.validar({ bienvenida: { titulo: '', color: 'rojo' } }).ok, false);
});

test('configuracion: valida los mensajes de roles', () => {
  const panel = { id: 'roles', canalId: CANAL, mensajeId: '', titulo: 'Elige', descripcion: '', color: '#5865f2', entradas: [{ emoji: '⚔️', rolId: ROL_A }] };
  assert.equal(config.validar({ rolesReaccion: { paneles: [panel] } }).ok, true);
  const falla = (cambio, patron) => {
    const r = config.validar({ rolesReaccion: { paneles: [{ ...panel, ...cambio }] } });
    assert.equal(r.ok, false);
    assert.match(r.errores.join(' | '), patron);
  };
  falla({ entradas: [] }, /al menos un emoji/);
  falla({ entradas: [{ emoji: 'hola', rolId: ROL_A }] }, /emoji no es válido/);
  falla({ entradas: [{ emoji: '⚔️', rolId: 'x' }] }, /elige el rol/);
  falla({ entradas: [{ emoji: '⚔️', rolId: ROL_A }, { emoji: '⚔', rolId: ROL_B }] }, /repetido/);
  falla({ canalId: '' }, /canal/);
  falla({ mensajeId: 'abc' }, /ID del mensaje/);
  falla({ id: 'Mal Id' }, /identificador/);
  falla({ color: 'rojo' }, /color/);
  const dos = config.validar({ rolesReaccion: { paneles: [panel, panel] } });
  assert.match(dos.errores.join(' '), /repetido/);
  assert.equal(config.validar({ rolesReaccion: { paneles: Array.from({ length: 11 }, (_, i) => ({ ...panel, id: `p${i}` })) } }).ok, false);
});

// ── bienvenida ────────────────────────────────────────────────────
test('bienvenida: el mensaje lleva el nombre del servidor, el usuario y el numero de miembro', () => {
  const cfg = cfgCon({});
  const p = construir(cfg, { usuario: 'Ana', id: '222222222222222222', servidor: 'Gremio Dragón', miembros: 57 }, { dataDir });
  const e = p.embeds[0];
  assert.match(e.title, /Gremio Dragón/);
  assert.match(e.title, /Ana/);
  assert.match(e.description, /\*\*Gremio Dragón\*\*/);
  assert.match(e.description, /\*\*57\*\*/);
  assert.match(e.footer.text, /Gremio Dragón/);
  assert.equal(e.color, 0x5865f2);
  assert.equal(p.files, undefined);
  assert.deepEqual(p.allowedMentions, { parse: [] });
});

test('bienvenida: adjunta la imagen subida solo si el archivo existe', () => {
  const cfg = cfgCon({ bienvenida: { imagen: 'bienvenida.png' } });
  const datos = { usuario: 'Ana', id: '222222222222222222', servidor: 'S', miembros: 1 };
  assert.equal(construir(cfg, datos, { dataDir }).files, undefined);
  fs.writeFileSync(path.join(dataDir, 'bienvenida.png'), 'x');
  const p = construir(cfg, datos, { dataDir });
  assert.equal(p.files[0].name, 'bienvenida.png');
  assert.equal(p.files[0].attachment, path.join(dataDir, 'bienvenida.png'));
  assert.equal(p.embeds[0].image.url, 'attachment://bienvenida.png');
});

function miembroFalso({ bot = false, falla = null } = {}) {
  const enviados = [];
  return {
    enviados,
    id: '222222222222222222',
    displayName: 'Ana',
    user: { bot, username: 'ana' },
    guild: { name: 'Gremio Dragón', memberCount: 12 },
    send: async (p) => { if (falla) throw falla; enviados.push(p); },
  };
}

test('bienvenida: desactivada no envia; activada envia por privado; ignora bots', async () => {
  let cfg = cfgCon({});
  const b = crearBienvenida({ getConfig: () => cfg, dataDir });
  const m1 = miembroFalso();
  assert.equal((await b.alEntrar(m1)).omitido, true);
  assert.equal(m1.enviados.length, 0);

  cfg = cfgCon({ bienvenida: { activo: true } });
  assert.equal((await b.alEntrar(m1)).ok, true);
  assert.equal(m1.enviados.length, 1);
  assert.match(m1.enviados[0].embeds[0].title, /Gremio Dragón/);
  assert.equal(b.ultimo().ok, true);

  const bot = miembroFalso({ bot: true });
  assert.equal((await b.alEntrar(bot)).omitido, true);
  assert.equal(bot.enviados.length, 0);
});

test('bienvenida: mensajes privados cerrados se registran sin romper nada', async () => {
  const cfg = cfgCon({ bienvenida: { activo: true } });
  const b = crearBienvenida({ getConfig: () => cfg, dataDir });
  const cerrado = miembroFalso({ falla: Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }) });
  const r = await b.alEntrar(cerrado);
  assert.equal(r.ok, false);
  assert.match(r.error, /privados cerrados/);
  assert.equal(b.ultimo().ok, false);
});

// ── roles por reaccion ────────────────────────────────────────────
function mundo({ cfgParcial, rolesDelBot = 5 } = {}) {
  const panel = { id: 'roles', canalId: CANAL, mensajeId: MSG, titulo: 'Elige tu rol', descripcion: 'Reacciona', color: '#5865f2', entradas: [{ emoji: '⚔️', rolId: ROL_A }, { emoji: '<:logo_bdo:123456789012345678>', rolId: ROL_B }] };
  const cfg = cfgCon({ rolesReaccion: { paneles: [panel], ...(cfgParcial || {}) } });
  const llamadas = [];
  const roles = new Map([[ROL_A, { id: ROL_A, name: 'Guerrero', position: 2 }], [ROL_B, { id: ROL_B, name: 'Mago', position: 9 }]]);
  const miembro = {
    displayName: 'Ana',
    roles: { add: async (r, motivo) => { llamadas.push(['add', r.name, motivo]); }, remove: async (r) => { llamadas.push(['remove', r.name]); } },
  };
  const guild = { members: { fetch: async () => miembro }, roles: { cache: roles, fetch: async (id) => roles.get(id) } };
  const reaccion = (emoji, extra = {}) => ({ partial: false, emoji, message: { id: MSG, partial: false, guild }, ...extra });
  const rr = crearRolesReaccion({ getConfig: () => cfg, pausaEntreReaccionesMs: 0 });
  return { rr, reaccion, llamadas, cfg, guild, miembro, panel };
}
const humano = { id: '222222222222222222', username: 'ana', bot: false };

test('roles: reaccionar da el rol y retirar la reaccion lo quita', async () => {
  const { rr, reaccion, llamadas } = mundo();
  const r1 = await rr.manejar(reaccion({ id: null, name: '⚔️' }), humano, true);
  assert.equal(r1.ok, true);
  assert.deepEqual(llamadas[0].slice(0, 2), ['add', 'Guerrero']);
  const r2 = await rr.manejar(reaccion({ id: '123456789012345678', name: 'logo_bdo' }), humano, true);
  assert.equal(r2.ok, true);
  assert.deepEqual(llamadas[1].slice(0, 2), ['add', 'Mago']);
  await rr.manejar(reaccion({ id: null, name: '⚔️' }), humano, false);
  assert.deepEqual(llamadas[2], ['remove', 'Guerrero']);
  assert.equal(rr.eventos()[0].accion, 'quitó');
});

test('roles: otro emoji, otro mensaje, bots y opciones apagadas no hacen nada', async () => {
  const w = mundo();
  assert.equal((await w.rr.manejar(w.reaccion({ id: null, name: '🔥' }), humano, true)).omitido, true);
  const otroMensaje = { ...w.reaccion({ id: null, name: '⚔️' }), message: { id: '999999999999999999', guild: w.guild } };
  assert.equal((await w.rr.manejar(otroMensaje, humano, true)).omitido, true);
  assert.equal((await w.rr.manejar(w.reaccion({ id: null, name: '⚔️' }), { ...humano, bot: true }, true)).omitido, true);
  assert.equal(w.llamadas.length, 0);

  const apagado = mundo({ cfgParcial: { activo: false } });
  assert.equal((await apagado.rr.manejar(apagado.reaccion({ id: null, name: '⚔️' }), humano, true)).omitido, true);

  const sinQuitar = mundo({ cfgParcial: { quitarAlRetirar: false } });
  assert.equal((await sinQuitar.rr.manejar(sinQuitar.reaccion({ id: null, name: '⚔️' }), humano, false)).omitido, true);
  assert.equal(sinQuitar.llamadas.length, 0);
});

test('roles: reacciones en mensajes que el bot no tenia en memoria (partials) se completan antes', async () => {
  const w = mundo();
  let pedidas = 0;
  const reaccion = { partial: true, emoji: { id: null, name: '⚔️' }, fetch: async () => { pedidas++; }, message: { id: MSG, partial: true, fetch: async () => { pedidas++; }, guild: w.guild } };
  assert.equal((await w.rr.manejar(reaccion, humano, true)).ok, true);
  assert.equal(pedidas, 2);
});

test('roles: falta de permisos se informa sin romper', async () => {
  const w = mundo();
  w.miembro.roles.add = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
  const r = await w.rr.manejar(w.reaccion({ id: null, name: '⚔️' }), humano, true);
  assert.equal(r.ok, false);
  assert.match(r.error, /Gestionar roles/);
  assert.equal(w.rr.eventos()[0].ok, false);
});

test('roles: buscarRol solo responde para el mensaje y emoji configurados', () => {
  const { cfg } = mundo();
  assert.equal(buscarRol(cfg, MSG, '⚔'), ROL_A);
  assert.equal(buscarRol(cfg, MSG, '123456789012345678'), ROL_B);
  assert.equal(buscarRol(cfg, '1', '⚔'), null);
  assert.equal(buscarRol(cfg, MSG, '🔥'), null);
});

function canalFalso(autorId = 'BOT') {
  const mensajes = new Map();
  const reacciones = [];
  const editados = [];
  const rechazados = new Set(['🛡️']);
  const crear = (id, autor) => ({ id, author: { id: autor }, react: async (e) => { if (rechazados.has(e)) throw Object.assign(new Error('Unknown Emoji'), { code: 10014 }); reacciones.push(e); }, edit: async (p) => { editados.push(p); } });
  return {
    id: CANAL, reacciones, editados, mensajes,
    messages: { fetch: async (id) => { const m = mensajes.get(id); if (!m) throw new Error('no existe'); return m; } },
    send: async (p) => { const m = crear('5555555555555555555', 'BOT'); m.payload = p; mensajes.set(m.id, m); return m; },
    agregarMensaje: (id, autor) => { const m = crear(id, autor); mensajes.set(id, m); return m; },
  };
}

test('roles: publicar crea el mensaje con su lista y le pone las reacciones', async () => {
  const w = mundo();
  const canal = canalFalso();
  const client = { user: { id: 'BOT' }, channels: { fetch: async () => canal } };
  const r = await w.rr.publicar(client, { ...w.panel, mensajeId: '' });
  assert.equal(r.mensajeId, '5555555555555555555');
  assert.deepEqual(canal.reacciones, ['⚔️', '<:logo_bdo:123456789012345678>']);
  const emb = canal.mensajes.get(r.mensajeId).payload.embeds[0];
  assert.equal(emb.title, 'Elige tu rol');
  assert.match(emb.description, /⚔️  →  <@&890402384923197461>/);
  assert.deepEqual(canal.mensajes.get(r.mensajeId).payload.allowedMentions, { parse: [] });
  assert.deepEqual(r.errores, []);
});

test('roles: publicar sobre un mensaje del bot lo edita; sobre uno ajeno solo agrega reacciones', async () => {
  const w = mundo();
  const canal = canalFalso();
  const propio = canal.agregarMensaje(MSG, 'BOT');
  const client = { user: { id: 'BOT' }, channels: { fetch: async () => canal } };
  await w.rr.publicar(client, w.panel);
  assert.equal(canal.editados.length, 1);
  assert.equal(canal.reacciones.length, 2);

  const canal2 = canalFalso();
  canal2.agregarMensaje(MSG, 'OTRA_PERSONA');
  await w.rr.publicar({ user: { id: 'BOT' }, channels: { fetch: async () => canal2 } }, w.panel);
  assert.equal(canal2.editados.length, 0);
  assert.equal(canal2.reacciones.length, 2);
  assert.ok(propio);
});

test('roles: publicar informa los emojis que Discord rechaza y los mensajes que ya no existen', async () => {
  const w = mundo();
  const canal = canalFalso();
  const client = { user: { id: 'BOT' }, channels: { fetch: async () => canal } };
  const r = await w.rr.publicar(client, { ...w.panel, mensajeId: '', entradas: [{ emoji: '⚔️', rolId: ROL_A }, { emoji: '🛡️', rolId: ROL_B }] });
  assert.deepEqual(canal.reacciones, ['⚔️']);
  assert.equal(r.errores.length, 1);
  assert.match(r.errores[0], /🛡️.*no reconoce ese emoji/);
  await assert.rejects(() => w.rr.publicar(client, { ...w.panel, mensajeId: '7777777777777777777' }), /No se encontró ese mensaje/);
  await assert.rejects(() => w.rr.publicar({ channels: { fetch: async () => ({ id: '1' }) } }, w.panel), /no es de texto/);
});

// ── API interna ───────────────────────────────────────────────────
function puertoLibre() {
  return new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}
function pedir(puerto, metodo, ruta, cuerpo) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo ? JSON.stringify(cuerpo) : null;
    const req = http.request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta, headers: datos ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(datos) } : {} }, (res) => {
      let t = '';
      res.on('data', (c) => (t += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t || '{}') }));
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

test('API interna: servidor, prueba de bienvenida y publicacion de roles', async () => {
  const enviadosPrueba = [];
  const roles = new Map([
    ['111111111111111111', { id: '111111111111111111', name: '@everyone', position: 0, managed: false, hexColor: '#000000' }],
    [ROL_A, { id: ROL_A, name: 'Guerrero', position: 2, managed: false, hexColor: '#ff0000' }],
    [ROL_B, { id: ROL_B, name: 'Admin', position: 9, managed: false, hexColor: '#00ff00' }],
    ['333333333333333333', { id: '333333333333333333', name: 'Bot role', position: 3, managed: true, hexColor: '#000000' }],
  ]);
  const guild = {
    id: '111111111111111111', name: 'Gremio Dragón', memberCount: 12,
    roles: { cache: roles, fetch: async () => {} },
    members: { me: { roles: { highest: { position: 5 } }, permissions: { has: () => true } } },
    channels: { cache: new Map([[CANAL, { id: CANAL, name: 'avisos', rawPosition: 1, isTextBased: () => true, isThread: () => false, isVoiceBased: () => false }], ['444444444444444444', { id: '444444444444444444', name: 'voz', rawPosition: 2, isTextBased: () => true, isThread: () => false, isVoiceBased: () => true }]]) },
  };
  const canal = canalFalso();
  const cliente = {
    isReady: () => true, user: { tag: 'Bot#1', id: 'BOT' }, ws: { ping: 10 },
    channels: { cache: new Map([[CANAL, { guild }]]), fetch: async () => canal },
    guilds: { cache: new Map([[guild.id, guild]]) },
    users: { fetch: async (id) => { if (id === '999999999999999999') throw new Error('no'); return { id, username: 'ana', send: async (p) => { enviadosPrueba.push(p); } }; } },
  };
  cliente.guilds.cache.first = () => guild;
  const cfg = cfgCon({ canalId: CANAL });
  const bienvenida = crearBienvenida({ getConfig: () => cfg, dataDir });
  const rr = crearRolesReaccion({ getConfig: () => cfg, pausaEntreReaccionesMs: 0 });
  const puerto = await puertoLibre();
  const srv = iniciarApiInterna({ getClient: () => cliente, programador: { proximos: () => ({}), ultimo: () => null }, puerto, version: 't', bienvenida, rolesReaccion: rr, getConfig: () => cfg, miembrosIntent: () => false });
  srv.unref();
  await new Promise((r) => setTimeout(r, 100));

  const st = await pedir(puerto, 'GET', '/internal/status');
  assert.equal(st.json.servidor.nombre, 'Gremio Dragón');
  assert.equal(st.json.miembrosIntent, false);

  const sv = await pedir(puerto, 'GET', '/internal/servidor');
  assert.equal(sv.json.nombre, 'Gremio Dragón');
  assert.deepEqual(sv.json.roles.map((r) => [r.nombre, r.editable]), [['Admin', false], ['Guerrero', true]]); // sin @everyone ni roles de bots
  assert.deepEqual(sv.json.canales.map((c) => c.nombre), ['avisos']); // sin canales de voz
  assert.equal(sv.json.puedeGestionarRoles, true);

  const mal = await pedir(puerto, 'POST', '/internal/bienvenida/prueba', { usuarioId: 'abc' });
  assert.equal(mal.status, 400);
  const noEx = await pedir(puerto, 'POST', '/internal/bienvenida/prueba', { usuarioId: '999999999999999999' });
  assert.equal(noEx.status, 404);
  const ok = await pedir(puerto, 'POST', '/internal/bienvenida/prueba', { usuarioId: '222222222222222222' });
  assert.equal(ok.status, 200);
  assert.match(enviadosPrueba[0].embeds[0].title, /Gremio Dragón/);

  const panel = { id: 'roles', canalId: CANAL, mensajeId: '', titulo: 'Elige', descripcion: '', color: '#5865f2', entradas: [{ emoji: '⚔️', rolId: ROL_A }, { emoji: '🛡️', rolId: ROL_B }] };
  const pub = await pedir(puerto, 'POST', '/internal/roles/publicar', panel);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.mensajeId, '5555555555555555555');
  assert.equal(pub.json.avisos.length, 1);
  assert.match(pub.json.avisos[0], /Admin.*por encima del rol del bot/);
  const invalido = await pedir(puerto, 'POST', '/internal/roles/publicar', { ...panel, entradas: [] });
  assert.equal(invalido.status, 400);
});

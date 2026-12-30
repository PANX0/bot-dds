// Prueba el server.js real del bot reemplazando discord.js por una versión falsa,
// para comprobar que todo está bien conectado (eventos, comandos, API interna, envío al canal).

// Los console.log del codigo bajo prueba se mandan a stderr: en stdout se mezclan con los mensajes
// internos del ejecutor de pruebas de Node y, a veces, lo corrompen ("Unable to deserialize cloned data").
console.log = (...a) => console.error(...a);

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-'));
process.env.TOKEN = 'token-falso';

const enviados = [];
const instancias = [];

class EmbedFalso {
  constructor() { this.datos = {}; }
  setColor(c) { this.datos.color = c; return this; }
  setTitle(t) { this.datos.title = t; return this; }
  setDescription(d) { this.datos.description = d; return this; }
  addFields(...f) { this.datos.fields = f; return this; }
  setFooter(f) { this.datos.footer = f; return this; }
  setTimestamp() { return this; }
}
class ClienteFalso extends EventEmitter {
  constructor(opciones) {
    super();
    this.opciones = opciones;
    this.ws = { ping: 42.4 };
    this.listo = false;
    this.user = { tag: 'BotPrueba#0001', setPresence: () => {} };
    this.channels = { fetch: async (id) => ({ send: async (payload) => { enviados.push({ id, payload }); } }) };
    instancias.push(this);
  }
  isReady() { return this.listo; }
  login() { setTimeout(() => { this.listo = true; this.emit('clientReady'); }, 10); return Promise.resolve('ok'); }
}
const discordFalso = {
  Client: ClienteFalso,
  EmbedBuilder: EmbedFalso,
  Events: { ClientReady: 'clientReady', GuildMemberAdd: 'guildMemberAdd', MessageReactionAdd: 'messageReactionAdd', MessageReactionRemove: 'messageReactionRemove' },
  Partials: new Proxy({}, { get: (_, k) => String(k) }),
  GatewayIntentBits: new Proxy({}, { get: (_, k) => String(k) }),
};
const cargarOriginal = Module._load;
Module._load = function (request, ...resto) {
  if (request === 'discord.js') return discordFalso;
  return cargarOriginal.call(this, request, ...resto);
};

// Que ningún temporizador ni servidor mantenga vivo el proceso al terminar
const si = global.setInterval;
global.setInterval = (...a) => { const h = si(...a); h.unref(); return h; };
const apiInterna = require('../lib/api-interna');
const original = apiInterna.iniciarApiInterna;
apiInterna.iniciarApiInterna = (o) => { const s = original(o); s.unref(); return s; };

function puertoLibre() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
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
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let puerto, cliente;
test.before(async () => {
  puerto = await puertoLibre();
  process.env.BOT_API_PORT = String(puerto);
  require('../server.js');
  cliente = instancias[0];
  await esperar(150);
});

async function comando(texto, esBot = false) {
  const respuestas = [];
  await cliente.emit('messageCreate', { author: { bot: esBot }, content: texto, reply: async (x) => { respuestas.push(x); } });
  await esperar(20);
  return respuestas;
}

test('arranca con los intents necesarios y queda conectado', () => {
  assert.equal(instancias.length, 1);
  assert.deepEqual(instancias[0].opciones.intents, ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMessageReactions', 'GuildMembers']);
  assert.equal(cliente.isReady(), true);
});

test('API interna: estado del bot', async () => {
  const r = await pedir(puerto, 'GET', '/internal/status');
  assert.equal(r.status, 200);
  assert.equal(r.json.conectado, true);
  assert.equal(r.json.usuario, 'BotPrueba#0001');
  assert.equal(r.json.pingMs, 42);
  assert.equal(typeof r.json.proximos.bossMs, 'number');
  assert.equal(r.json.proximos.avisos.length, 3);
});

test('API interna: aviso de prueba llega al canal configurado mencionando solo al rol', async () => {
  const antes = enviados.length;
  const r = await pedir(puerto, 'POST', '/internal/send', { tipo: 'aviso', minutos: 12 });
  assert.equal(r.status, 200);
  const e = enviados[antes];
  assert.equal(e.id, '1570192447605047367');
  assert.equal(e.payload.content, '<@&890402384923197461>');
  assert.match(e.payload.embeds[0].description, /12 minutos/);
  assert.deepEqual(e.payload.allowedMentions, { parse: [], roles: ['890402384923197461'] });
  assert.ok(!JSON.stringify(e.payload).includes('@everyone'));
});

test('API interna: recordatorio de prueba y mensaje personalizado', async () => {
  const antes = enviados.length;
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'recordatorio' })).status, 200);
  assert.match(enviados[antes].payload.embeds[0].title, /Sábado/);
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'personalizado', texto: 'hola a todos @everyone', mencionarRol: false })).status, 200);
  assert.deepEqual(enviados[antes + 1].payload.allowedMentions, { parse: [] });
});

test('API interna: valida los datos de entrada', async () => {
  const antes = enviados.length;
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'otro' })).status, 400);
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'personalizado', texto: '   ' })).status, 400);
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'personalizado', texto: 'x'.repeat(2000) })).status, 400);
  assert.equal((await pedir(puerto, 'POST', '/internal/send', { tipo: 'aviso', minutos: -5 })).status, 400);
  assert.equal(enviados.length, antes);
});

test('API interna: sin conexión a Discord responde 503', async () => {
  cliente.listo = false;
  const r = await pedir(puerto, 'POST', '/internal/send', { tipo: 'aviso' });
  cliente.listo = true;
  assert.equal(r.status, 503);
});

test('comando !ping', async () => {
  const r = await comando('!ping');
  assert.match(r[0], /42ms/);
});

test('comando !boss usa la configuración (día y hora) y muestra los avisos', async () => {
  const r = await comando('!BOSS');
  const e = r[0].embeds[0].datos;
  assert.match(e.title, /Sábado 21:30/);
  assert.match(e.description, /<t:\d+:F>/);
  assert.equal(e.fields[0].value, '20 min · 10 min · 5 min antes');
});

test('comando !boss refleja cambios hechos desde el panel sin reiniciar', async () => {
  const config = require('../lib/config');
  config.guardar({ boss: { dia: 0, hora: '18:00', avisosMinutos: [15] } });
  const r = await comando('!boss');
  assert.match(r[0].embeds[0].datos.title, /Domingo 18:00/);
  assert.equal(r[0].embeds[0].datos.fields[0].value, '15 min antes');
});

test('comando !test y mensajes de otros bots se ignoran', async () => {
  assert.match((await comando('!test'))[0], /funcionando/);
  assert.equal((await comando('!ping', true)).length, 0);
  assert.equal((await comando('hola')).length, 0);
});


test('eventos: miembro nuevo recibe la bienvenida y las reacciones dan roles (segun la configuracion)', async () => {
  const cfgPath = path.join(process.env.DATA_DIR, 'config.json');
  const base = require('../lib/config').validar({
    bienvenida: { activo: true },
    rolesReaccion: { paneles: [{ id: 'roles', canalId: '1570192447605047367', mensajeId: '1111111111111111111', titulo: 'Roles', color: '#5865f2', entradas: [{ emoji: '⚔️', rolId: '890402384923197461' }] }] },
  }).config;
  fs.writeFileSync(cfgPath, JSON.stringify(base));

  const privados = [];
  await cliente.emit('guildMemberAdd', { id: '222222222222222222', displayName: 'Ana', user: { bot: false, username: 'ana' }, guild: { name: 'Gremio', memberCount: 3 }, send: async (p) => { privados.push(p); } });
  await esperar(30);
  assert.equal(privados.length, 1);
  assert.match(privados[0].embeds[0].title, /Gremio/);

  const llamadas = [];
  const rol = { id: '890402384923197461', name: 'Guerrero' };
  const guild = { members: { fetch: async () => ({ displayName: 'Ana', roles: { add: async (r) => llamadas.push(['add', r.name]), remove: async (r) => llamadas.push(['remove', r.name]) } }) }, roles: { cache: new Map([[rol.id, rol]]) } };
  const reaccion = { partial: false, emoji: { id: null, name: '⚔️' }, message: { id: '1111111111111111111', partial: false, guild } };
  const usuario = { id: '222222222222222222', username: 'ana', bot: false };
  await cliente.emit('messageReactionAdd', reaccion, usuario);
  await cliente.emit('messageReactionRemove', reaccion, usuario);
  await esperar(30);
  assert.deepEqual(llamadas, [['add', 'Guerrero'], ['remove', 'Guerrero']]);
});

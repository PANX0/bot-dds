// Si "Server Members Intent" no esta activado en el Developer Portal, Discord rechaza el inicio
// de sesion. El bot debe arrancar igual, sin ese permiso (y sin bienvenida).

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

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-intents-'));
process.env.TOKEN = 'token-falso';

const instancias = [];
let modo = 'sin-intent'; // 'sin-intent' | 'token-malo'
class ClienteFalso extends EventEmitter {
  constructor(opciones) {
    super();
    this.opciones = opciones;
    this.ws = { ping: 1 };
    this.listo = false;
    this.destruido = false;
    this.user = { tag: 'Bot#0001', setPresence: () => {} };
    this.channels = { fetch: async () => ({}), cache: new Map() };
    this.guilds = { cache: new Map() };
    instancias.push(this);
  }
  isReady() { return this.listo; }
  destroy() { this.destruido = true; }
  login() {
    const conMiembros = this.opciones.intents.includes('GuildMembers');
    if (modo === 'token-malo') return Promise.reject(Object.assign(new Error('An invalid token was provided.'), { code: 'TokenInvalid' }));
    if (conMiembros) return Promise.reject(Object.assign(new Error('Privileged intent provided is not enabled or whitelisted.'), { code: 'DisallowedIntents' }));
    setTimeout(() => { this.listo = true; this.emit('clientReady'); }, 10);
    return Promise.resolve('ok');
  }
}
const discordFalso = {
  Client: ClienteFalso,
  EmbedBuilder: class { setColor() { return this; } setTitle() { return this; } setDescription() { return this; } addFields() { return this; } setFooter() { return this; } setTimestamp() { return this; } },
  Events: { ClientReady: 'clientReady', GuildMemberAdd: 'guildMemberAdd', MessageReactionAdd: 'messageReactionAdd', MessageReactionRemove: 'messageReactionRemove' },
  Partials: new Proxy({}, { get: (_, k) => String(k) }),
  GatewayIntentBits: new Proxy({}, { get: (_, k) => String(k) }),
};
const cargarOriginal = Module._load;
Module._load = function (request, ...resto) {
  if (request === 'discord.js') return discordFalso;
  return cargarOriginal.call(this, request, ...resto);
};
const si = global.setInterval;
global.setInterval = (...a) => { const h = si(...a); h.unref(); return h; };
const apiInterna = require('../lib/api-interna');
const original = apiInterna.iniciarApiInterna;
apiInterna.iniciarApiInterna = (o) => { const s = original(o); s.unref(); return s; };

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const puertoLibre = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const estado = (puerto) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: puerto, path: '/internal/status' }, (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve(JSON.parse(t))); }).on('error', reject);
});

test('sin Server Members Intent: reintenta sin ese permiso, queda conectado y lo informa', async () => {
  const puerto = await puertoLibre();
  process.env.BOT_API_PORT = String(puerto);
  require('../server.js');
  await esperar(200);
  assert.equal(instancias.length, 2);
  assert.ok(instancias[0].opciones.intents.includes('GuildMembers'));
  assert.equal(instancias[0].destruido, true);
  assert.ok(!instancias[1].opciones.intents.includes('GuildMembers'));
  assert.ok(instancias[1].opciones.intents.includes('GuildMessageReactions'));
  assert.equal(instancias[1].isReady(), true);
  const st = await estado(puerto);
  assert.equal(st.conectado, true);
  assert.equal(st.miembrosIntent, false);
});

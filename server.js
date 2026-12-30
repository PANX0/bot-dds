require('dotenv').config();
const path = require('node:path');
const { Client, GatewayIntentBits, Partials, EmbedBuilder, Events } = require('discord.js');

const config = require('./lib/config');
const { DIAS, proximaOcurrencia, segundos } = require('./lib/tiempo');
const { crearProgramador } = require('./lib/programador');
const { iniciarApiInterna } = require('./lib/api-interna');
const { crearBienvenida } = require('./lib/bienvenida');
const { crearRolesReaccion } = require('./lib/roles-reaccion');
const { version } = require('./package.json');

// ── Cliente Discord ──────────────────────────────────────────────
// "Server Members Intent" es un permiso especial que se activa a mano en el Developer Portal.
// Se pide para saber cuándo entra alguien (bienvenida). Si no está activado, Discord rechaza el
// inicio de sesión: en ese caso el bot arranca igual, sin bienvenida, y lo avisa en el registro y en el panel.
let miembrosIntent = true;
let client = null;

function crearCliente(conMiembros) {
  const intents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
  ];
  if (conMiembros) intents.push(GatewayIntentBits.GuildMembers);
  // Los "partials" permiten recibir reacciones en mensajes que el bot no tenía en memoria (por ejemplo tras reiniciar)
  const c = new Client({
    intents,
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User, Partials.GuildMember],
  });
  registrarEventos(c);
  return c;
}

/** Manda un mensaje al canal configurado en el panel. */
async function enviarAlCanal(payload, cfg) {
  const canal = await client.channels.fetch(cfg.canalId);
  if (!canal || typeof canal.send !== 'function') throw new Error('El canal configurado no es de texto o no existe');
  await canal.send(payload);
}

// ── Avisos automáticos ───────────────────────────────────────────
// Los horarios, canal, rol y textos se editan desde el panel web (data/config.json).
const programador = crearProgramador({
  getConfig: config.cargar,
  enviar: async (payload, cfg) => {
    if (!client.isReady()) throw new Error('El bot no está conectado a Discord');
    await enviarAlCanal(payload, cfg);
  },
});

const bienvenida = crearBienvenida({ getConfig: config.cargar, dataDir: path.dirname(config.ARCHIVO()) });
const rolesReaccion = crearRolesReaccion({ getConfig: config.cargar });

// API que usa el panel (solo accesible desde esta misma máquina)
iniciarApiInterna({
  getClient: () => client,
  programador,
  puerto: Number(process.env.BOT_API_PORT || 3001),
  version,
  bienvenida,
  rolesReaccion,
  getConfig: config.cargar,
  miembrosIntent: () => miembrosIntent,
});

// ── Eventos del bot ──────────────────────────────────────────────
function registrarEventos(c) {
c.once(Events.ClientReady, () => {
  console.log(`✅ Bot conectado como ${c.user.tag}`);
  c.user.setPresence({
    status: 'online',
    activities: [{ name: 'Black Desert Online', type: 0 }],
  });
  programador.iniciar();
});

c.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  const texto = message.content.toLowerCase();

  // ── !ping ────────────────────────────────────────────────────
  if (texto === '!ping') {
    const ping = Math.round(c.ws.ping);
    await message.reply(`🏓 \`${ping}ms\` desde BDO.`);
    return;
  }

  // ── !boss ────────────────────────────────────────────────────
  if (texto === '!boss') {
    const cfg = config.cargar();
    const bossMs = proximaOcurrencia(cfg.boss.dia, cfg.boss.hora, Date.now());
    const ts = segundos(bossMs);
    const avisos = cfg.boss.avisosMinutos.length
      ? cfg.boss.avisosMinutos.map((m) => `${m} min`).join(' · ') + ' antes'
      : 'sin avisos';

    const embed = new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle(`🐉 Boss Semanal — ${DIAS[cfg.boss.dia]} ${cfg.boss.hora}`)
      .setDescription(
        `> El próximo boss aparece el <t:${ts}:F>\n` +
        `> Faltan: **<t:${ts}:R>**`,
      )
      .addFields(
        { name: '📢 Alertas automáticas', value: cfg.boss.activo ? avisos : 'desactivadas', inline: true },
        { name: '📍 Canal', value: `<#${cfg.canalId}>`, inline: true },
      )
      .setFooter({ text: 'Black Desert Online' })
      .setTimestamp();

    await message.reply({ embeds: [embed] });
    return;
  }

  // ── !test ────────────────────────────────────────────────────
  if (texto === '!test') {
    await message.reply('✅ Bot funcionando correctamente.');
    return;
  }
});

c.on(Events.GuildMemberAdd, (member) => {
  bienvenida.alEntrar(member).catch((err) => console.error('Bienvenida:', err.message));
});
c.on(Events.MessageReactionAdd, (reaction, user) => {
  rolesReaccion.manejar(reaction, user, true).catch((err) => console.error('Roles por reacción:', err.message));
});
c.on(Events.MessageReactionRemove, (reaction, user) => {
  rolesReaccion.manejar(reaction, user, false).catch((err) => console.error('Roles por reacción:', err.message));
});
}

// ── Login ────────────────────────────────────────────────────────
const esIntentNoPermitido = (err) =>
  Boolean(err) && (err.code === 'DisallowedIntents' || /disallowed intents|privileged intent/i.test(err.message || ''));

async function iniciarSesion() {
  client = crearCliente(true);
  try {
    await client.login(process.env.TOKEN);
  } catch (err) {
    if (!esIntentNoPermitido(err)) throw err;
    console.error('⚠️ Falta activar "Server Members Intent" en https://discord.com/developers/applications → tu app → Bot → Privileged Gateway Intents.');
    console.error('   Mientras tanto el bot funciona sin el mensaje de bienvenida.');
    miembrosIntent = false;
    try { client.destroy(); } catch { /* ya estaba cerrado */ }
    client = crearCliente(false);
    await client.login(process.env.TOKEN);
  }
}

iniciarSesion().catch((err) => {
  console.error('No se pudo iniciar sesión en Discord:', err);
  process.exit(1);
});

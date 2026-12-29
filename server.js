require('dotenv').config();
const { Client, GatewayIntentBits, EmbedBuilder, Events } = require('discord.js');

const config = require('./lib/config');
const { DIAS, proximaOcurrencia, segundos } = require('./lib/tiempo');
const { crearProgramador } = require('./lib/programador');
const { iniciarApiInterna } = require('./lib/api-interna');
const { version } = require('./package.json');

// ── Cliente Discord ──────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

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

// API que usa el panel (solo accesible desde esta misma máquina)
iniciarApiInterna({
  client,
  programador,
  puerto: Number(process.env.BOT_API_PORT || 3001),
  version,
});

// ── Eventos del bot ──────────────────────────────────────────────
client.once(Events.ClientReady, () => {
  console.log(`✅ Bot conectado como ${client.user.tag}`);
  client.user.setPresence({
    status: 'online',
    activities: [{ name: 'Black Desert Online', type: 0 }],
  });
  programador.iniciar();
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  const texto = message.content.toLowerCase();

  // ── !ping ────────────────────────────────────────────────────
  if (texto === '!ping') {
    const ping = Math.round(client.ws.ping);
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

// ── Login ────────────────────────────────────────────────────────
client.login(process.env.TOKEN);

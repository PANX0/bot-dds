// Construye los mensajes de Discord a partir de la configuración.

const { DIAS, segundos } = require('./tiempo');

/** Reemplaza {nombre} por su valor; lo desconocido se deja tal cual. */
function render(plantilla, vars) {
  return String(plantilla).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function variables(cfg, { bossMs, minutos } = {}) {
  const ts = segundos(bossMs);
  return {
    rol: `<@&${cfg.rolId}>`,
    relativo: `<t:${ts}:R>`,
    fecha: `<t:${ts}:F>`,
    hora: `<t:${ts}:t>`,
    minutos: minutos ?? '',
    dia: DIAS[cfg.boss.dia],
    horaBoss: cfg.boss.hora,
  };
}

function embed(m, vars, ahoraMs) {
  const e = {
    title: render(m.titulo, vars).slice(0, 256),
    description: render(m.descripcion, vars).slice(0, 4096),
    color: parseInt(m.color.slice(1), 16),
    timestamp: new Date(ahoraMs).toISOString(),
  };
  if (m.pie) e.footer = { text: render(m.pie, vars).slice(0, 2048) };
  return e;
}

/** Solo puede mencionarse el rol del gremio (nunca @everyone ni otros roles). */
const permisos = (cfg) => ({ parse: [], roles: [cfg.rolId] });

function construirAviso(cfg, { bossMs, minutos, ahoraMs }) {
  const vars = variables(cfg, { bossMs, minutos });
  return {
    content: `<@&${cfg.rolId}>`,
    embeds: [embed(cfg.mensajes.aviso, vars, ahoraMs)],
    allowedMentions: permisos(cfg),
  };
}

function construirRecordatorio(cfg, { bossMs, ahoraMs }) {
  const vars = variables(cfg, { bossMs });
  return {
    content: `<@&${cfg.rolId}>`,
    embeds: [embed(cfg.mensajes.recordatorio, vars, ahoraMs)],
    allowedMentions: permisos(cfg),
  };
}

function construirPersonalizado(cfg, { texto, mencionarRol }) {
  return {
    content: (mencionarRol ? `<@&${cfg.rolId}> ` : '') + String(texto).slice(0, 1900),
    allowedMentions: mencionarRol ? permisos(cfg) : { parse: [] },
  };
}

module.exports = { render, variables, construirAviso, construirRecordatorio, construirPersonalizado };

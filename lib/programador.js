// Programador de avisos: decide cuándo mandar cada mensaje.
//  - Avisos del boss: N minutos antes del boss semanal.
//  - Recordatorio: un día y hora fijos de la semana.
// Recuerda lo ya enviado en data/estado.json para no repetir mensajes si el bot se reinicia.

const fs = require('node:fs');
const path = require('node:path');
const { proximaOcurrencia } = require('./tiempo');
const mensajes = require('./mensajes');

const VENTANA_MS = 2 * 60 * 1000; // margen para enviar si el tick llega un poco tarde
const GUARDAR_DIAS = 14;

function crearProgramador({ getConfig, enviar, ahora = Date.now, dataDir }) {
  const archivoEstado = () => path.join(dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'estado.json');

  let enviados = {};
  let ultimo = null; // { tipo, detalle, en, ok, error? }

  try {
    enviados = JSON.parse(fs.readFileSync(archivoEstado(), 'utf8')).enviados || {};
  } catch { /* primera vez */ }

  function guardarEstado() {
    const limite = ahora() - GUARDAR_DIAS * 86400000;
    for (const k of Object.keys(enviados)) if (enviados[k] < limite) delete enviados[k];
    try {
      const f = archivoEstado();
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ enviados }, null, 2));
    } catch (err) {
      console.error('No se pudo guardar el estado:', err.message);
    }
  }

  /** Lista de eventos (con su instante de disparo) calculados para el momento `now`. */
  function eventos(cfg, now) {
    const lista = [];
    const bossMs = proximaOcurrencia(cfg.boss.dia, cfg.boss.hora, now);
    if (cfg.boss.activo && bossMs) {
      for (const min of cfg.boss.avisosMinutos) {
        lista.push({ clave: `aviso-${bossMs}-${min}`, tipo: 'aviso', detalle: `${min} min antes`, disparo: bossMs - min * 60000, bossMs, minutos: min });
      }
    }
    if (cfg.recordatorio.activo) {
      // se busca desde "ahora - ventana" para no perder el recordatorio recién vencido
      const r = proximaOcurrencia(cfg.recordatorio.dia, cfg.recordatorio.hora, now - VENTANA_MS);
      if (r) lista.push({ clave: `recordatorio-${r}`, tipo: 'recordatorio', detalle: 'recordatorio semanal', disparo: r, bossMs });
    }
    return lista;
  }

  function armar(cfg, ev, ahoraMs) {
    if (ev.tipo === 'aviso') return mensajes.construirAviso(cfg, { bossMs: ev.bossMs, minutos: ev.minutos, ahoraMs });
    return mensajes.construirRecordatorio(cfg, { bossMs: ev.bossMs, ahoraMs });
  }

  async function tick() {
    const cfg = getConfig();
    const now = ahora();
    for (const ev of eventos(cfg, now)) {
      if (now < ev.disparo || now >= ev.disparo + VENTANA_MS) continue;
      if (enviados[ev.clave]) continue;
      enviados[ev.clave] = now;
      guardarEstado();
      try {
        await enviar(armar(cfg, ev, now), cfg);
        ultimo = { tipo: ev.tipo, detalle: ev.detalle, en: now, ok: true };
        console.log(`🔔 Enviado (${ev.tipo}): ${ev.detalle}`);
      } catch (err) {
        delete enviados[ev.clave]; // se reintenta en el próximo tick mientras dure la ventana
        guardarEstado();
        ultimo = { tipo: ev.tipo, detalle: ev.detalle, en: now, ok: false, error: err.message };
        console.error(`Error enviando ${ev.tipo}:`, err.message);
      }
    }
  }

  /** Próximos eventos, para mostrarlos en el panel y en !boss. */
  function proximos() {
    const cfg = getConfig();
    const now = ahora();
    const bossMs = proximaOcurrencia(cfg.boss.dia, cfg.boss.hora, now);
    const recMs = proximaOcurrencia(cfg.recordatorio.dia, cfg.recordatorio.hora, now);
    return {
      bossMs,
      recordatorioMs: cfg.recordatorio.activo ? recMs : null,
      avisos: cfg.boss.activo && bossMs
        ? cfg.boss.avisosMinutos.map((min) => ({ minutos: min, disparo: bossMs - min * 60000 }))
        : [],
    };
  }

  async function enviarManual(tipo, opciones = {}) {
    const cfg = getConfig();
    const now = ahora();
    const bossMs = proximaOcurrencia(cfg.boss.dia, cfg.boss.hora, now);
    let payload;
    if (tipo === 'aviso') payload = mensajes.construirAviso(cfg, { bossMs, minutos: opciones.minutos || cfg.boss.avisosMinutos[0] || 10, ahoraMs: now });
    else if (tipo === 'recordatorio') payload = mensajes.construirRecordatorio(cfg, { bossMs, ahoraMs: now });
    else if (tipo === 'personalizado') payload = mensajes.construirPersonalizado(cfg, opciones);
    else throw new Error('Tipo de mensaje desconocido');
    await enviar(payload, cfg);
    ultimo = { tipo: `manual-${tipo}`, detalle: 'enviado desde el panel', en: now, ok: true };
  }

  function iniciar(intervaloMs = 20000) {
    const h = setInterval(() => tick().catch((e) => console.error('Error en el programador:', e)), intervaloMs);
    return h;
  }

  return { tick, proximos, enviarManual, iniciar, ultimo: () => ultimo, _eventos: eventos };
}

module.exports = { crearProgramador, VENTANA_MS };

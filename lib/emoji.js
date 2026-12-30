// Reconoce los emojis que se escriben en el panel (unicode o personalizados del servidor).

const RE_PERSONALIZADO = /^<(a?):([A-Za-z0-9_]{2,32}):(\d{15,25})>$/;
const RE_CARACTERES = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E30-9#*]+$/u;
const RE_TIENE_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u;

/**
 * Devuelve { ok, tipo, clave, mostrar, reaccion } o { ok: false }.
 *  - clave:    lo que se compara con la reaccion recibida (id del emoji personalizado o el emoji sin selector de variante)
 *  - reaccion: lo que se le pasa a message.react()
 */
function analizarEmoji(texto) {
  if (typeof texto !== 'string') return { ok: false };
  const t = texto.trim();
  const p = RE_PERSONALIZADO.exec(t);
  if (p) return { ok: true, tipo: 'personalizado', clave: p[3], mostrar: t, reaccion: t, animado: p[1] === 'a', nombre: p[2] };
  if (t.length === 0 || t.length > 24 || !RE_CARACTERES.test(t) || !RE_TIENE_EMOJI.test(t)) return { ok: false };
  return { ok: true, tipo: 'unicode', clave: t.replace(/\uFE0F/g, ''), mostrar: t, reaccion: t };
}

/** Clave de una reaccion recibida de Discord (objeto emoji con id/name). */
function claveDeReaccion(emoji) {
  if (!emoji) return null;
  if (emoji.id) return String(emoji.id);
  return emoji.name ? String(emoji.name).replace(/\uFE0F/g, '') : null;
}

module.exports = { analizarEmoji, claveDeReaccion };

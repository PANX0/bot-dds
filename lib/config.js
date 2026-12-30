// Configuración editable del bot (la modifica el panel web y el bot la relee sola).
// Se guarda en data/config.json; si no existe, se usan los valores por defecto.

const fs = require('node:fs');
const path = require('node:path');
const { RE_HORA } = require('./tiempo');
const { analizarEmoji } = require('./emoji');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const ARCHIVO = () => path.join(process.env.DATA_DIR || DATA_DIR, 'config.json');

const POR_DEFECTO = Object.freeze({
  canalId: '1570192447605047367',
  rolId: '890402384923197461',
  boss: {
    activo: true,
    dia: 6, // sábado
    hora: '21:30',
    avisosMinutos: [20, 10, 5],
  },
  recordatorio: {
    activo: true,
    dia: 5, // viernes
    hora: '20:00',
  },
  actualizacion: {
    auto: true, // el panel busca y aplica cambios del repositorio solo
    hora: '04:00', // hora de Chile (madrugada)
  },
  bienvenida: {
    activo: false, // se activa desde el panel cuando el mensaje esta listo
    titulo: '🎉 ¡Bienvenido/a a {servidor}, {usuario}!',
    descripcion:
      'Nos alegra muchísimo que te unas a **{servidor}**. Desde hoy eres parte de nuestra familia de aventureros. ⚔️\n\n' +
      '📜 Lee las reglas del servidor para empezar con el pie derecho.\n' +
      '🎭 Elige tus roles reaccionando en el canal de roles.\n' +
      '💬 Preséntate y pregunta lo que necesites: aquí nadie queda atrás.\n\n' +
      'Eres el miembro n.º **{miembros}**. ¡Que tengas grandes aventuras! 🌟',
    pie: 'Con cariño, el equipo de {servidor}',
    color: '#5865f2',
    imagen: '', // nombre del archivo subido desde el panel (en data/); vacio = sin imagen
  },
  rolesReaccion: {
    activo: true,
    quitarAlRetirar: true, // al quitar la reaccion, tambien se quita el rol
    paneles: [], // [{ id, canalId, mensajeId, titulo, descripcion, color, entradas: [{ emoji, rolId }] }]
  },
  mensajes: {
    aviso: {
      titulo: '⚔️ ¡Boss Semanal se acerca!',
      descripcion: 'El boss aparece {relativo} ({hora}).\n\n⏰ Tiempo restante: **{minutos} minutos**',
      pie: 'Black Desert Online • Boss Semanal',
      color: '#e74c3c',
    },
    recordatorio: {
      titulo: '📅 ¡Boss Semanal este {dia}!',
      descripcion: 'El Boss Semanal es el {fecha}.\nFaltan: **{relativo}**\n\n⏰ Hora: {dia} {horaBoss} (hora Chile)',
      pie: 'Black Desert Online • Recordatorio semanal',
      color: '#9b59b6',
    },
  },
});

const clonar = (x) => JSON.parse(JSON.stringify(x));

function esObjeto(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

/** Mezcla `origen` sobre `base` (solo claves que existen en base). */
function mezclar(base, origen) {
  const salida = clonar(base);
  if (!esObjeto(origen)) return salida;
  for (const k of Object.keys(base)) {
    if (!(k in origen)) continue;
    if (esObjeto(base[k])) salida[k] = mezclar(base[k], origen[k]);
    else salida[k] = origen[k];
  }
  return salida;
}

const RE_ID = /^\d{15,25}$/;
const RE_IMAGEN = /^(bienvenida\.(png|jpg|gif|webp))?$/;
const RE_PANEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const RE_COLOR = /^#[0-9a-fA-F]{6}$/;

function texto(errores, valor, nombre, max, { vacio = false } = {}) {
  if (typeof valor !== 'string') { errores.push(`${nombre}: debe ser texto`); return ''; }
  const v = valor.replace(/\r\n/g, '\n');
  if (!vacio && v.trim() === '') errores.push(`${nombre}: no puede estar vacío`);
  if (v.length > max) errores.push(`${nombre}: máximo ${max} caracteres`);
  return v;
}

/**
 * Valida una configuración completa o parcial. Devuelve { ok, errores, config }
 * donde config ya viene normalizada y completa (con los valores por defecto).
 */
function validar(entrada) {
  const cfg = mezclar(POR_DEFECTO, entrada);
  const e = [];

  if (!RE_ID.test(String(cfg.canalId))) e.push('canalId: debe ser el ID numérico del canal');
  if (!RE_ID.test(String(cfg.rolId))) e.push('rolId: debe ser el ID numérico del rol');
  cfg.canalId = String(cfg.canalId);
  cfg.rolId = String(cfg.rolId);

  for (const [nombre, bloque] of [['boss', cfg.boss], ['recordatorio', cfg.recordatorio]]) {
    if (typeof bloque.activo !== 'boolean') e.push(`${nombre}.activo: debe ser verdadero o falso`);
    if (!Number.isInteger(bloque.dia) || bloque.dia < 0 || bloque.dia > 6) e.push(`${nombre}.dia: debe ser un número de 0 (domingo) a 6 (sábado)`);
    if (typeof bloque.hora !== 'string' || !RE_HORA.test(bloque.hora)) e.push(`${nombre}.hora: formato HH:MM (ej. 21:30)`);
  }

  // Bienvenida por mensaje privado
  const b = cfg.bienvenida;
  if (typeof b.activo !== 'boolean') e.push('bienvenida.activo: debe ser verdadero o falso');
  b.titulo = texto(e, b.titulo, 'bienvenida.titulo', 256);
  b.descripcion = texto(e, b.descripcion, 'bienvenida.descripcion', 4000);
  b.pie = texto(e, b.pie, 'bienvenida.pie', 256, { vacio: true });
  if (typeof b.color !== 'string' || !RE_COLOR.test(b.color)) e.push('bienvenida.color: formato #rrggbb');
  if (typeof b.imagen !== 'string' || !RE_IMAGEN.test(b.imagen)) e.push('bienvenida.imagen: nombre de archivo no permitido');

  // Roles por reaccion
  const rr = cfg.rolesReaccion;
  if (typeof rr.activo !== 'boolean') e.push('rolesReaccion.activo: debe ser verdadero o falso');
  if (typeof rr.quitarAlRetirar !== 'boolean') e.push('rolesReaccion.quitarAlRetirar: debe ser verdadero o falso');
  if (!Array.isArray(rr.paneles)) {
    e.push('rolesReaccion.paneles: debe ser una lista');
    rr.paneles = [];
  } else if (rr.paneles.length > 10) {
    e.push('rolesReaccion.paneles: máximo 10 mensajes');
  } else {
    const ids = new Set();
    rr.paneles = rr.paneles.map((crudo, i) => {
      const n = `Mensaje de roles ${i + 1}`;
      const p = esObjeto(crudo) ? crudo : {};
      const limpio = {
        id: typeof p.id === 'string' ? p.id : '',
        canalId: String(p.canalId ?? ''),
        mensajeId: p.mensajeId === undefined || p.mensajeId === null ? '' : String(p.mensajeId),
        titulo: texto(e, p.titulo, `${n}: título`, 256),
        descripcion: texto(e, p.descripcion ?? '', `${n}: descripción`, 2000, { vacio: true }),
        color: p.color,
        entradas: [],
      };
      if (!RE_PANEL_ID.test(limpio.id)) e.push(`${n}: identificador inválido`);
      else if (ids.has(limpio.id)) e.push(`${n}: identificador repetido`);
      ids.add(limpio.id);
      if (!RE_ID.test(limpio.canalId)) e.push(`${n}: elige el canal donde va el mensaje`);
      if (limpio.mensajeId !== '' && !RE_ID.test(limpio.mensajeId)) e.push(`${n}: el ID del mensaje debe ser numérico`);
      if (typeof limpio.color !== 'string' || !RE_COLOR.test(limpio.color)) e.push(`${n}: color con formato #rrggbb`);
      if (!Array.isArray(p.entradas) || p.entradas.length < 1) e.push(`${n}: agrega al menos un emoji con su rol`);
      else if (p.entradas.length > 20) e.push(`${n}: máximo 20 emojis`);
      else {
        const claves = new Set();
        p.entradas.forEach((en, j) => {
          const a = analizarEmoji(en && en.emoji);
          if (!a.ok) { e.push(`${n}, fila ${j + 1}: el emoji no es válido`); return; }
          if (claves.has(a.clave)) e.push(`${n}, fila ${j + 1}: el emoji está repetido`);
          claves.add(a.clave);
          const rolId = String((en && en.rolId) ?? '');
          if (!RE_ID.test(rolId)) e.push(`${n}, fila ${j + 1}: elige el rol`);
          limpio.entradas.push({ emoji: a.mostrar, rolId });
        });
      }
      return limpio;
    });
  }

  if (typeof cfg.actualizacion.auto !== 'boolean') e.push('actualizacion.auto: debe ser verdadero o falso');
  if (typeof cfg.actualizacion.hora !== 'string' || !RE_HORA.test(cfg.actualizacion.hora)) e.push('actualizacion.hora: formato HH:MM (ej. 04:00)');

  if (!Array.isArray(cfg.boss.avisosMinutos)) {
    e.push('boss.avisosMinutos: debe ser una lista de minutos');
  } else {
    const lista = cfg.boss.avisosMinutos;
    if (lista.length > 10) e.push('boss.avisosMinutos: máximo 10 avisos');
    if (lista.some((n) => !Number.isInteger(n) || n < 1 || n > 720)) {
      e.push('boss.avisosMinutos: cada valor debe ser un entero entre 1 y 720');
    } else {
      cfg.boss.avisosMinutos = [...new Set(lista)].sort((a, b) => b - a);
    }
  }

  for (const [nombre, m] of [['aviso', cfg.mensajes.aviso], ['recordatorio', cfg.mensajes.recordatorio]]) {
    m.titulo = texto(e, m.titulo, `mensajes.${nombre}.titulo`, 256);
    m.descripcion = texto(e, m.descripcion, `mensajes.${nombre}.descripcion`, 2000);
    m.pie = texto(e, m.pie, `mensajes.${nombre}.pie`, 256, { vacio: true });
    if (typeof m.color !== 'string' || !RE_COLOR.test(m.color)) e.push(`mensajes.${nombre}.color: formato #rrggbb`);
  }

  return { ok: e.length === 0, errores: e, config: cfg };
}

let cache = { mtime: -1, config: clonar(POR_DEFECTO), error: null };

/** Lee la configuración (con caché: solo vuelve a leer el archivo si cambió). */
function cargar() {
  const archivo = ARCHIVO();
  let stat;
  try {
    stat = fs.statSync(archivo);
  } catch {
    if (cache.mtime !== 0) cache = { mtime: 0, config: validar({}).config, error: null };
    return cache.config;
  }
  if (stat.mtimeMs === cache.mtime) return cache.config;
  try {
    const crudo = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    const r = validar(crudo);
    if (r.ok) {
      cache = { mtime: stat.mtimeMs, config: r.config, error: null };
    } else {
      console.error('⚠️ config.json inválido, se mantiene la configuración anterior:', r.errores.join('; '));
      cache = { ...cache, mtime: stat.mtimeMs, error: r.errores.join('; ') };
    }
  } catch (err) {
    console.error('⚠️ No se pudo leer config.json, se mantiene la configuración anterior:', err.message);
    cache = { ...cache, mtime: stat.mtimeMs, error: err.message };
  }
  return cache.config;
}

/** Valida y guarda. Devuelve { ok, errores, config }. */
function guardar(entrada) {
  const r = validar(entrada);
  if (!r.ok) return r;
  const archivo = ARCHIVO();
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(r.config, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, archivo);
  cache = { mtime: -1, config: r.config, error: null };
  return r;
}

module.exports = { POR_DEFECTO, validar, cargar, guardar, ARCHIVO };

// Panel web para administrar el bot. Corre como programa aparte del bot.
//
// Variables de entorno (todas opcionales):
//   PANEL_PORT      puerto del panel (8080)
//   PANEL_HOST      direccion en la que escucha (0.0.0.0 = toda la red local)
//   PANEL_PASSWORD  si se define, el panel pide usuario/contrasena (cualquier usuario + esta clave)
//   BOT_API_PORT    puerto de la API interna del bot (3001)
//   BOT_SERVICE     nombre del servicio systemd del bot (discord-bot)
//   SYSTEMCTL_BIN   ruta absoluta de systemctl (/usr/bin/systemctl)
//   REPO_DIR        carpeta del repositorio git que actualiza el panel (la carpeta del bot)
//   MOONRAKER_PORT  puerto de Moonraker, para no actualizar mientras la impresora imprime (7125)

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const express = require('express');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const config = require('../lib/config');
const { DIAS, ZONA } = require('../lib/tiempo');
const { crearActualizador, RE_RAMA } = require('../lib/actualizador');
const { tipoDeImagen, TIPOS, MIME_PERMITIDOS, MAX_BYTES } = require('../lib/imagen');

const PORT = Number(process.env.PANEL_PORT || 8080);
const HOST = process.env.PANEL_HOST || '0.0.0.0';
const BOT_API = `http://127.0.0.1:${process.env.BOT_API_PORT || 3001}`;
const SERVICIO = process.env.BOT_SERVICE || 'discord-bot';
const SYSTEMCTL = process.env.SYSTEMCTL_BIN || '/usr/bin/systemctl';
const CLAVE = process.env.PANEL_PASSWORD || '';
const REPO_DIR = process.env.REPO_DIR || path.join(__dirname, '..');
const MOONRAKER = `http://127.0.0.1:${process.env.MOONRAKER_PORT || 7125}`;

if (!/^[A-Za-z0-9_.@-]+$/.test(SERVICIO)) {
  console.error('BOT_SERVICE tiene caracteres no permitidos');
  process.exit(1);
}

/** Ejecuta un comando SIN shell y devuelve { ok, salida, error }. */
function ejecutar(cmd, args, { timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      resolve({ ok: !err, salida: (stdout || '').trim(), error: (stderr || (err && err.message) || '').trim() });
    });
  });
}

const app = express();
app.disable('x-powered-by');

// ── Cabeceras de seguridad ───────────────────────────────────────
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});

// ── Contrasena opcional (HTTP Basic) ─────────────────────────────
function iguales(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

if (CLAVE) {
  app.use((req, res, next) => {
    const h = req.headers.authorization || '';
    if (h.startsWith('Basic ')) {
      const decod = Buffer.from(h.slice(6), 'base64').toString('utf8');
      const clave = decod.slice(decod.indexOf(':') + 1);
      if (iguales(clave, CLAVE)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Panel del bot", charset="UTF-8"');
    res.status(401).send('Se requiere contraseña');
  });
}

// ── Proteccion contra ordenes enviadas desde otras paginas web (CSRF) ──
// Sin contrasena, cualquier pagina abierta en un navegador de la red podria intentar
// mandar peticiones al panel. Se exige un encabezado propio, JSON y origen igual al panel.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origen = req.headers.origin;
  if (origen) {
    let host = '';
    try { host = new URL(origen).host; } catch { /* inválido */ }
    if (host !== req.headers.host) return res.status(403).json({ ok: false, error: 'Origen no permitido' });
  }
  const subeImagen = req.path === '/api/bienvenida/imagen' && req.is(MIME_PERMITIDOS);
  if (req.headers['x-panel'] !== '1' || !(req.is('application/json') || subeImagen)) {
    return res.status(403).json({ ok: false, error: 'Petición no permitida' });
  }
  next();
});

app.use(express.json({ limit: '50kb' }));

// ── Limite simple de ordenes por minuto ──────────────────────────
const ventana = new Map();
function limitar(max) {
  return (req, res, next) => {
    const ahora = Date.now();
    const clave = `${req.ip}|${req.path}`;
    const recientes = (ventana.get(clave) || []).filter((t) => ahora - t < 60000);
    if (recientes.length >= max) return res.status(429).json({ ok: false, error: 'Demasiadas peticiones, espera un minuto' });
    recientes.push(ahora);
    ventana.set(clave, recientes);
    next();
  };
}

async function llamarBot(ruta, { timeoutMs = 4000, ...opciones } = {}) {
  const r = await fetch(`${BOT_API}${ruta}`, {
    ...opciones,
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const cuerpo = await r.json().catch(() => ({}));
  return { status: r.status, cuerpo };
}

async function reiniciarBot() {
  const r = await ejecutar('sudo', ['-n', SYSTEMCTL, 'restart', SERVICIO], { timeout: 20000 });
  if (r.ok) return { ok: true };
  const sinPermiso = /password|contrase|a terminal is required/i.test(r.error);
  return {
    ok: false,
    error: sinPermiso
      ? 'Falta el permiso para reiniciar. Ejecuta instalar-panel.sh en la máquina para crearlo.'
      : (r.error || 'No se pudo reiniciar el bot'),
  };
}

async function botListo() {
  try {
    const r = await llamarBot('/internal/status');
    return r.status === 200 && Boolean(r.cuerpo && r.cuerpo.conectado);
  } catch {
    return false;
  }
}

/** true si Klipper esta imprimiendo (si Moonraker no responde, se asume que no). */
async function imprimiendo() {
  try {
    const r = await fetch(`${MOONRAKER}/printer/objects/query?print_stats`, { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    return j && j.result && j.result.status && j.result.status.print_stats && j.result.status.print_stats.state === 'printing';
  } catch {
    return false;
  }
}

const actualizador = crearActualizador({
  repoDir: REPO_DIR,
  dataDir: path.dirname(config.ARCHIVO()),
  getConfig: () => config.cargar(),
  reiniciarBot,
  botListo,
  imprimiendo,
  reiniciarPanel: () => (app.locals.salir || (() => process.exit(0)))(),
});
app.locals.actualizador = actualizador;

// ── API ──────────────────────────────────────────────────────────
app.get('/api/estado', async (req, res) => {
  const [activo, desde] = await Promise.all([
    ejecutar(SYSTEMCTL, ['is-active', SERVICIO]),
    ejecutar(SYSTEMCTL, ['show', '-p', 'ActiveEnterTimestamp', '--value', SERVICIO]),
  ]);
  let bot = null;
  let errorBot = null;
  try {
    const r = await llamarBot('/internal/status');
    if (r.status === 200) bot = r.cuerpo; else errorBot = `El bot respondió ${r.status}`;
  } catch {
    errorBot = 'No se pudo hablar con el bot (¿está apagado o reiniciándose?)';
  }
  res.json({
    ahora: Date.now(),
    zona: ZONA,
    servicio: { nombre: SERVICIO, estado: activo.salida || 'desconocido', desde: desde.salida || null },
    bot,
    errorBot,
    protegido: Boolean(CLAVE),
    actualizacion: actualizador.resumen(),
  });
});

app.get('/api/config', (req, res) => {
  res.json({ config: config.cargar(), porDefecto: config.POR_DEFECTO, dias: DIAS });
});

app.put('/api/config', limitar(30), (req, res) => {
  const r = config.guardar(req.body);
  if (!r.ok) return res.status(400).json({ ok: false, errores: r.errores });
  res.json({ ok: true, config: r.config });
});

app.get('/api/logs', async (req, res) => {
  const n = Math.min(500, Math.max(10, parseInt(req.query.lineas, 10) || 150));
  const r = await ejecutar('journalctl', ['-u', SERVICIO, '-n', String(n), '--no-pager', '-o', 'short-iso'], { timeout: 8000 });
  if (!r.ok) return res.status(500).json({ ok: false, error: r.error || 'No se pudieron leer los registros' });
  res.json({ ok: true, lineas: r.salida.split('\n') });
});

app.post('/api/reiniciar', limitar(5), async (req, res) => {
  const r = await reiniciarBot();
  if (!r.ok) return res.status(500).json({ ok: false, error: r.error });
  res.json({ ok: true });
});

app.post('/api/enviar', limitar(10), async (req, res) => {
  const { tipo, minutos, texto, mencionarRol } = req.body || {};
  try {
    const r = await llamarBot('/internal/send', {
      method: 'POST',
      body: JSON.stringify({ tipo, minutos, texto, mencionarRol }),
    });
    res.status(r.status).json(r.cuerpo);
  } catch {
    res.status(502).json({ ok: false, error: 'No se pudo hablar con el bot (¿está apagado?)' });
  }
});

// ── Bienvenida por privado y roles por reaccion ──────────────────
const DATA_DIR_PANEL = path.dirname(config.ARCHIVO());

function guardarCambio(modificar) {
  const actual = JSON.parse(JSON.stringify(config.cargar()));
  modificar(actual);
  return config.guardar(actual);
}

function borrarImagenes(excepto) {
  for (const ext of Object.keys(TIPOS)) {
    const nombre = `bienvenida.${ext}`;
    if (nombre === excepto) continue;
    try { fs.unlinkSync(path.join(DATA_DIR_PANEL, nombre)); } catch { /* no existia */ }
  }
}

/** Respuesta del bot reenviada tal cual; si no responde, error claro. */
async function reenviarAlBot(res, ruta, cuerpo, timeoutMs) {
  try {
    const r = await llamarBot(ruta, { method: cuerpo === undefined ? 'GET' : 'POST', body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), timeoutMs });
    res.status(r.status).json(r.cuerpo);
  } catch {
    res.status(502).json({ ok: false, error: 'No se pudo hablar con el bot (¿está apagado o reiniciándose?)' });
  }
}

// Roles y canales del servidor, para elegirlos en listas en vez de copiar IDs
app.get('/api/servidor', (req, res) => reenviarAlBot(res, '/internal/servidor'));

app.post('/api/bienvenida/prueba', limitar(10), (req, res) => {
  reenviarAlBot(res, '/internal/bienvenida/prueba', { usuarioId: String((req.body && req.body.usuarioId) || '') });
});

app.get('/api/bienvenida/imagen', (req, res) => {
  const nombre = config.cargar().bienvenida.imagen;
  if (!nombre || !fs.existsSync(path.join(DATA_DIR_PANEL, nombre))) return res.status(404).json({ ok: false, error: 'No hay imagen' });
  res.sendFile(nombre, { root: DATA_DIR_PANEL, dotfiles: 'deny', cacheControl: false });
});

app.post('/api/bienvenida/imagen', limitar(10), express.raw({ type: MIME_PERMITIDOS, limit: MAX_BYTES }), (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return res.status(400).json({ ok: false, error: 'No llegó ninguna imagen' });
  const ext = tipoDeImagen(buf);
  if (!ext) return res.status(400).json({ ok: false, error: 'El archivo no es una imagen PNG, JPG, GIF o WebP válida' });
  const nombre = `bienvenida.${ext}`;
  try {
    fs.mkdirSync(DATA_DIR_PANEL, { recursive: true });
    const tmp = path.join(DATA_DIR_PANEL, `.subida-${process.pid}.tmp`);
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, path.join(DATA_DIR_PANEL, nombre));
    borrarImagenes(nombre);
    const r = guardarCambio((c) => { c.bienvenida.imagen = nombre; });
    if (!r.ok) return res.status(400).json({ ok: false, errores: r.errores });
    res.json({ ok: true, imagen: nombre, bytes: buf.length, config: r.config });
  } catch (err) {
    console.error('No se pudo guardar la imagen:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudo guardar la imagen en la máquina' });
  }
});

app.post('/api/bienvenida/imagen/quitar', limitar(10), (req, res) => {
  borrarImagenes(null);
  const r = guardarCambio((c) => { c.bienvenida.imagen = ''; });
  if (!r.ok) return res.status(400).json({ ok: false, errores: r.errores });
  res.json({ ok: true, config: r.config });
});

app.post('/api/roles/publicar', limitar(10), async (req, res) => {
  const id = String((req.body && req.body.id) || '');
  const panel = config.cargar().rolesReaccion.paneles.find((p) => p.id === id);
  if (!panel) return res.status(404).json({ ok: false, error: 'Guarda los cambios antes de publicar este mensaje' });
  try {
    const r = await llamarBot('/internal/roles/publicar', { method: 'POST', body: JSON.stringify(panel), timeoutMs: 60000 });
    if (r.status === 200 && r.cuerpo.mensajeId && r.cuerpo.mensajeId !== panel.mensajeId) {
      const g = guardarCambio((c) => {
        const p = c.rolesReaccion.paneles.find((x) => x.id === id);
        if (p) p.mensajeId = r.cuerpo.mensajeId;
      });
      if (g.ok) r.cuerpo.config = g.config;
    }
    res.status(r.status).json(r.cuerpo);
  } catch {
    res.status(502).json({ ok: false, error: 'No se pudo hablar con el bot (¿está apagado o reiniciándose?)' });
  }
});

// ── Actualizaciones (panel + bot, desde el repositorio de GitHub) ──
app.get('/api/actualizacion', async (req, res) => {
  const [est, timer, imp] = await Promise.all([
    actualizador.estado(),
    ejecutar(SYSTEMCTL, ['is-active', 'actualizar-bot.timer']),
    imprimiendo(),
  ]);
  res.json({ ok: true, ...est, timerAntiguo: timer.salida === 'active', imprimiendo: Boolean(imp) });
});

app.post('/api/actualizacion/buscar', limitar(12), async (req, res) => {
  const r = await actualizador.buscar();
  if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
  res.json({ ok: true, ...r.estado });
});

function responderTrabajo(res, r) {
  if (r.ok) return res.status(202).json(r);
  res.status(r.error === 'Nombre de rama inválido' ? 400 : 409).json(r);
}

app.post('/api/actualizacion/aplicar', limitar(6), async (req, res) => {
  const forzar = Boolean(req.body && req.body.forzar === true);
  responderTrabajo(res, await actualizador.aplicar({ forzar, origen: 'manual' }));
});

app.post('/api/actualizacion/rama', limitar(6), async (req, res) => {
  const { rama, forzar } = req.body || {};
  if (typeof rama !== 'string' || !RE_RAMA.test(rama)) return res.status(400).json({ ok: false, error: 'Nombre de rama inválido' });
  responderTrabajo(res, await actualizador.cambiarRama(rama, { forzar: forzar === true }));
});

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'No existe' }));

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: 'JSON inválido' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ ok: false, error: 'El archivo es demasiado grande (máximo 8 MB)' });
  console.error('Error:', err.message);
  res.status(500).json({ ok: false, error: 'Error interno' });
});

if (require.main === module) {
  actualizador.iniciar();
  app.listen(PORT, HOST, () => {
    console.log(`✅ Panel en http://${HOST}:${PORT} (servicio: ${SERVICIO}${CLAVE ? ', con contraseña' : ', SIN contraseña'})`);
  });
}

module.exports = app;

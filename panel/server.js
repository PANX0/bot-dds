// Panel web para administrar el bot. Corre como programa aparte del bot.
//
// Variables de entorno (todas opcionales):
//   PANEL_PORT      puerto del panel (8080)
//   PANEL_HOST      direccion en la que escucha (0.0.0.0 = toda la red local)
//   PANEL_PASSWORD  si se define, el panel pide usuario/contrasena (cualquier usuario + esta clave)
//   BOT_API_PORT    puerto de la API interna del bot (3001)
//   BOT_SERVICE     nombre del servicio systemd del bot (discord-bot)
//   SYSTEMCTL_BIN   ruta absoluta de systemctl (/usr/bin/systemctl)

const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const express = require('express');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const config = require('../lib/config');
const { DIAS, ZONA } = require('../lib/tiempo');

const PORT = Number(process.env.PANEL_PORT || 8080);
const HOST = process.env.PANEL_HOST || '0.0.0.0';
const BOT_API = `http://127.0.0.1:${process.env.BOT_API_PORT || 3001}`;
const SERVICIO = process.env.BOT_SERVICE || 'discord-bot';
const SYSTEMCTL = process.env.SYSTEMCTL_BIN || '/usr/bin/systemctl';
const CLAVE = process.env.PANEL_PASSWORD || '';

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
  if (req.headers['x-panel'] !== '1' || !req.is('application/json')) {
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

async function llamarBot(ruta, opciones = {}) {
  const r = await fetch(`${BOT_API}${ruta}`, {
    ...opciones,
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(4000),
  });
  const cuerpo = await r.json().catch(() => ({}));
  return { status: r.status, cuerpo };
}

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
  const r = await ejecutar('sudo', ['-n', SYSTEMCTL, 'restart', SERVICIO], { timeout: 20000 });
  if (!r.ok) {
    const sinPermiso = /password|contrase|a terminal is required/i.test(r.error);
    return res.status(500).json({
      ok: false,
      error: sinPermiso
        ? 'Falta el permiso para reiniciar. Ejecuta instalar-panel.sh en la máquina para crearlo.'
        : (r.error || 'No se pudo reiniciar el bot'),
    });
  }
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

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'No existe' }));

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: 'JSON inválido' });
  console.error('Error:', err.message);
  res.status(500).json({ ok: false, error: 'Error interno' });
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`✅ Panel en http://${HOST}:${PORT} (servicio: ${SERVICIO}${CLAVE ? ', con contraseña' : ', SIN contraseña'})`);
  });
}

module.exports = app;

// API interna del bot: solo escucha en 127.0.0.1 (nada accesible desde la red).
// La usa el panel web (otro proceso) para consultar el estado y mandar mensajes.

const express = require('express');
const config = require('./config');

const RE_ID = /^\d{15,25}$/;

function iniciarApiInterna({ client, getClient, programador, puerto, version, bienvenida, rolesReaccion, getConfig = config.cargar, miembrosIntent = () => true }) {
  const cli = getClient || (() => client);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));

  /** Servidor con el que trabaja el bot: el del canal de avisos o, si no, el primero al que pertenece. */
  function servidor() {
    const c = cli();
    const canal = c.channels && c.channels.cache && c.channels.cache.get(getConfig().canalId);
    if (canal && canal.guild) return canal.guild;
    const todos = c.guilds && c.guilds.cache ? [...c.guilds.cache.values()] : [];
    return todos[0] || null;
  }

  app.get('/internal/status', (req, res) => {
    const c = cli();
    const listo = c.isReady();
    const g = listo ? servidor() : null;
    res.json({
      conectado: listo,
      usuario: listo ? c.user.tag : null,
      pingMs: listo ? Math.round(c.ws.ping) : null,
      uptimeSeg: Math.round(process.uptime()),
      version,
      proximos: programador.proximos(),
      ultimoEnvio: programador.ultimo(),
      servidor: g ? { nombre: g.name, miembros: g.memberCount } : null,
      miembrosIntent: Boolean(miembrosIntent()),
      bienvenida: { ultimo: bienvenida ? bienvenida.ultimo() : null },
      rolesReaccion: { eventos: rolesReaccion ? rolesReaccion.eventos() : [] },
    });
  });

  app.get('/internal/servidor', async (req, res) => {
    const c = cli();
    if (!c.isReady()) return res.status(503).json({ ok: false, error: 'El bot no está conectado a Discord' });
    const g = servidor();
    if (!g) return res.status(404).json({ ok: false, error: 'El bot no está en ningún servidor' });
    try {
      await g.roles.fetch();
      const yo = g.members && g.members.me;
      const tope = yo ? yo.roles.highest.position : 0;
      const roles = [...g.roles.cache.values()]
        .filter((r) => r.id !== g.id && !r.managed)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, nombre: r.name, color: r.hexColor, editable: r.position < tope }));
      const canales = [...g.channels.cache.values()]
        .filter((ch) => typeof ch.isTextBased === 'function' && ch.isTextBased() && !(typeof ch.isThread === 'function' && ch.isThread()) && !(typeof ch.isVoiceBased === 'function' && ch.isVoiceBased()))
        .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
        .map((ch) => ({ id: ch.id, nombre: ch.name }));
      res.json({
        ok: true,
        nombre: g.name,
        miembros: g.memberCount,
        roles,
        canales,
        puedeGestionarRoles: yo ? yo.permissions.has('ManageRoles') : null,
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  app.post('/internal/send', async (req, res) => {
    const { tipo, minutos, texto, mencionarRol } = req.body || {};
    if (!cli().isReady()) return res.status(503).json({ ok: false, error: 'El bot no está conectado a Discord' });
    if (!['aviso', 'recordatorio', 'personalizado'].includes(tipo)) {
      return res.status(400).json({ ok: false, error: 'Tipo de mensaje inválido' });
    }
    if (tipo === 'personalizado' && (typeof texto !== 'string' || texto.trim() === '' || texto.length > 1900)) {
      return res.status(400).json({ ok: false, error: 'El texto es obligatorio (máximo 1900 caracteres)' });
    }
    if (minutos !== undefined && (!Number.isInteger(minutos) || minutos < 1 || minutos > 720)) {
      return res.status(400).json({ ok: false, error: 'Minutos inválidos' });
    }
    try {
      await programador.enviarManual(tipo, { minutos, texto, mencionarRol: mencionarRol === true });
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  app.post('/internal/bienvenida/prueba', async (req, res) => {
    const c = cli();
    if (!bienvenida) return res.status(404).json({ ok: false, error: 'No disponible' });
    if (!c.isReady()) return res.status(503).json({ ok: false, error: 'El bot no está conectado a Discord' });
    const { usuarioId } = req.body || {};
    if (typeof usuarioId !== 'string' || !RE_ID.test(usuarioId)) return res.status(400).json({ ok: false, error: 'Escribe el ID numérico del usuario que recibirá la prueba' });
    let usuario;
    try { usuario = await c.users.fetch(usuarioId); } catch { return res.status(404).json({ ok: false, error: 'No existe un usuario de Discord con ese ID' }); }
    try {
      await bienvenida.prueba(usuario, servidor());
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  app.post('/internal/roles/publicar', async (req, res) => {
    const c = cli();
    if (!rolesReaccion) return res.status(404).json({ ok: false, error: 'No disponible' });
    if (!c.isReady()) return res.status(503).json({ ok: false, error: 'El bot no está conectado a Discord' });
    const v = config.validar({ rolesReaccion: { paneles: [req.body] } });
    if (!v.ok) return res.status(400).json({ ok: false, errores: v.errores });
    const panel = v.config.rolesReaccion.paneles[0];
    try {
      const r = await rolesReaccion.publicar(c, panel);
      const avisos = [];
      const g = servidor();
      if (g) {
        await g.roles.fetch().catch(() => {});
        const yo = g.members && g.members.me;
        const tope = yo ? yo.roles.highest.position : 0;
        if (yo && !yo.permissions.has('ManageRoles')) avisos.push('Al bot le falta el permiso "Gestionar roles": no podrá entregar roles.');
        for (const en of panel.entradas) {
          const rol = g.roles.cache.get(en.rolId);
          if (!rol) avisos.push(`El rol de ${en.emoji} no existe en el servidor.`);
          else if (yo && rol.position >= tope) avisos.push(`El rol "${rol.name}" (${en.emoji}) está por encima del rol del bot: súbelo en Ajustes del servidor → Roles.`);
        }
      }
      res.json({ ok: true, ...r, avisos });
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  const srv = app.listen(puerto, '127.0.0.1', () => {
    console.log(`✅ API interna en 127.0.0.1:${puerto}`);
  });
  srv.on('error', (err) => console.error('No se pudo abrir la API interna:', err.message));
  return srv;
}

module.exports = { iniciarApiInterna };

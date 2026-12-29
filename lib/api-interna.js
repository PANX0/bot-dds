// API interna del bot: solo escucha en 127.0.0.1 (nada accesible desde la red).
// La usa el panel web (otro proceso) para consultar el estado y mandar mensajes.

const express = require('express');

function iniciarApiInterna({ client, programador, puerto, version }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  app.get('/internal/status', (req, res) => {
    const listo = client.isReady();
    res.json({
      conectado: listo,
      usuario: listo ? client.user.tag : null,
      pingMs: listo ? Math.round(client.ws.ping) : null,
      uptimeSeg: Math.round(process.uptime()),
      version,
      proximos: programador.proximos(),
      ultimoEnvio: programador.ultimo(),
    });
  });

  app.post('/internal/send', async (req, res) => {
    const { tipo, minutos, texto, mencionarRol } = req.body || {};
    if (!client.isReady()) return res.status(503).json({ ok: false, error: 'El bot no está conectado a Discord' });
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

  const servidor = app.listen(puerto, '127.0.0.1', () => {
    console.log(`✅ API interna en 127.0.0.1:${puerto}`);
  });
  servidor.on('error', (err) => console.error('No se pudo abrir la API interna:', err.message));
  return servidor;
}

module.exports = { iniciarApiInterna };

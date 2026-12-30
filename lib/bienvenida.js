// Mensaje de bienvenida por privado a quien entra al servidor.

const fs = require('node:fs');
const path = require('node:path');
const { render } = require('./mensajes');

function variables({ usuario, id, servidor, miembros }) {
  return { usuario, mencion: `<@${id}>`, servidor, miembros: miembros ?? '' };
}

/** Arma lo que se envia por privado: un embed y, si hay, la imagen subida desde el panel. */
function construir(cfg, datos, { dataDir, ahoraMs = Date.now() } = {}) {
  const b = cfg.bienvenida;
  const v = variables(datos);
  const embed = {
    title: render(b.titulo, v).slice(0, 256),
    description: render(b.descripcion, v).slice(0, 4096),
    color: parseInt(b.color.slice(1), 16),
    timestamp: new Date(ahoraMs).toISOString(),
  };
  if (b.pie) embed.footer = { text: render(b.pie, v).slice(0, 2048) };
  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (b.imagen && dataDir) {
    const ruta = path.join(dataDir, b.imagen);
    if (fs.existsSync(ruta)) {
      payload.files = [{ attachment: ruta, name: b.imagen }];
      embed.image = { url: `attachment://${b.imagen}` };
    }
  }
  return payload;
}

function textoError(err) {
  if (err && err.code === 50007) return 'La persona tiene los mensajes privados cerrados';
  return (err && err.message) || 'Error desconocido';
}

function crearBienvenida({ getConfig, dataDir, ahora = () => Date.now() }) {
  let ultimo = null;
  const registrar = (r) => { ultimo = { ...r, en: ahora() }; };

  return {
    /** Evento de miembro nuevo. */
    async alEntrar(member) {
      const cfg = getConfig();
      if (!cfg.bienvenida.activo || !member || (member.user && member.user.bot)) return { omitido: true };
      const nombre = member.displayName || (member.user && (member.user.globalName || member.user.username)) || 'aventurero';
      try {
        const payload = construir(cfg, { usuario: nombre, id: member.id, servidor: member.guild.name, miembros: member.guild.memberCount }, { dataDir, ahoraMs: ahora() });
        await member.send(payload);
        registrar({ ok: true, usuario: nombre });
        return { ok: true };
      } catch (err) {
        registrar({ ok: false, usuario: nombre, error: textoError(err) });
        console.error(`⚠️ No se pudo enviar la bienvenida a ${nombre}: ${textoError(err)}`);
        return { ok: false, error: textoError(err) };
      }
    },

    /** Prueba desde el panel: se envia aunque la bienvenida este desactivada. */
    async prueba(usuario, guild) {
      const cfg = getConfig();
      const nombre = usuario.globalName || usuario.username || 'aventurero';
      const payload = construir(cfg, { usuario: nombre, id: usuario.id, servidor: guild ? guild.name : 'tu servidor', miembros: guild ? guild.memberCount : '' }, { dataDir, ahoraMs: ahora() });
      try {
        await usuario.send(payload);
      } catch (err) {
        throw new Error(textoError(err));
      }
    },

    ultimo: () => ultimo,
  };
}

module.exports = { crearBienvenida, construir, textoError };

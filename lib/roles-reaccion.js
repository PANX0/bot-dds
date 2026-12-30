// Roles por reaccion: al reaccionar a un mensaje con cierto emoji se da un rol
// (y, si esta activado, se quita al retirar la reaccion).

const { analizarEmoji, claveDeReaccion } = require('./emoji');
const { render } = require('./mensajes');

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/** Busca en la configuracion el rol que corresponde a (mensaje, emoji). */
function buscarRol(cfg, mensajeId, clave) {
  if (!clave) return null;
  for (const panel of cfg.rolesReaccion.paneles) {
    if (!panel.mensajeId || panel.mensajeId !== String(mensajeId)) continue;
    for (const en of panel.entradas) {
      const a = analizarEmoji(en.emoji);
      if (a.ok && a.clave === clave) return en.rolId;
    }
  }
  return null;
}

function descripcionPanel(panel) {
  const lista = panel.entradas.map((en) => `${en.emoji}  →  <@&${en.rolId}>`).join('\n');
  const base = panel.descripcion || '';
  return (base.includes('{lista}') ? render(base, { lista }) : (base ? `${base}\n\n${lista}` : lista)).slice(0, 4096);
}

function textoError(err) {
  if (err && err.code === 50013) return 'Al bot le faltan permisos (revisa "Gestionar roles" y que su rol esté por encima del rol a entregar)';
  if (err && err.code === 10011) return 'El rol ya no existe en el servidor';
  if (err && err.code === 10014) return 'Discord no reconoce ese emoji';
  return (err && err.message) || 'Error desconocido';
}

function crearRolesReaccion({ getConfig, ahora = () => Date.now(), pausaEntreReaccionesMs = 400 }) {
  const eventos = [];
  const anotar = (e) => { eventos.unshift({ ...e, en: ahora() }); eventos.length = Math.min(eventos.length, 10); };

  /** Reaccion agregada (agregar = true) o retirada (false). */
  async function manejar(reaction, user, agregar) {
    try {
      if (!user || user.bot) return { omitido: true };
      const cfg = getConfig();
      if (!cfg.rolesReaccion.activo) return { omitido: true };
      if (reaction.partial) await reaction.fetch();
      if (reaction.message.partial) await reaction.message.fetch();
      const guild = reaction.message.guild;
      if (!guild) return { omitido: true };
      const rolId = buscarRol(cfg, reaction.message.id, claveDeReaccion(reaction.emoji));
      if (!rolId) return { omitido: true };
      if (!agregar && !cfg.rolesReaccion.quitarAlRetirar) return { omitido: true };

      const miembro = await guild.members.fetch(user.id);
      const rol = guild.roles.cache.get(rolId) || await guild.roles.fetch(rolId);
      if (!rol) throw Object.assign(new Error('rol'), { code: 10011 });
      if (agregar) await miembro.roles.add(rol, 'Rol por reacción');
      else await miembro.roles.remove(rol, 'Reacción retirada');
      anotar({ ok: true, accion: agregar ? 'dio' : 'quitó', usuario: miembro.displayName || user.username, rol: rol.name });
      return { ok: true, accion: agregar ? 'dio' : 'quitó', rolId };
    } catch (err) {
      const msg = textoError(err);
      anotar({ ok: false, error: msg, usuario: user && user.username });
      console.error(`⚠️ Rol por reacción: ${msg}`);
      return { ok: false, error: msg };
    }
  }

  /**
   * Publica (o actualiza) el mensaje de un panel y le pone sus reacciones.
   * Devuelve { mensajeId, canalId, errores[] }.
   */
  async function publicar(client, panel) {
    const canal = await client.channels.fetch(panel.canalId);
    if (!canal || typeof canal.send !== 'function' || !canal.messages) throw new Error('El canal elegido no es de texto o no existe');
    const embed = { title: panel.titulo.slice(0, 256), description: descripcionPanel(panel), color: parseInt(panel.color.slice(1), 16) };
    const permisos = { parse: [] };

    let mensaje = null;
    if (panel.mensajeId) {
      try { mensaje = await canal.messages.fetch(panel.mensajeId); } catch { mensaje = null; }
      if (!mensaje) throw new Error('No se encontró ese mensaje en el canal elegido (¿se borró?). Quita el ID para publicar uno nuevo.');
      if (mensaje.author && client.user && mensaje.author.id === client.user.id) {
        await mensaje.edit({ content: '', embeds: [embed], allowedMentions: permisos });
      }
    } else {
      mensaje = await canal.send({ embeds: [embed], allowedMentions: permisos });
    }

    const errores = [];
    for (const en of panel.entradas) {
      const a = analizarEmoji(en.emoji);
      try {
        await mensaje.react(a.reaccion);
      } catch (err) {
        errores.push(`${en.emoji}: ${textoError(err)}`);
      }
      if (pausaEntreReaccionesMs) await pausa(pausaEntreReaccionesMs);
    }
    return { mensajeId: mensaje.id, canalId: canal.id, errores };
  }

  return { manejar, publicar, eventos: () => eventos };
}

module.exports = { crearRolesReaccion, buscarRol, descripcionPanel, textoError };

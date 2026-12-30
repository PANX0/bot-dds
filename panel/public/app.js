(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const ZONA = 'America/Santiago';

  let cfg = null;
  let porDefecto = null;
  let dias = [];

  // ── Utilidades ─────────────────────────────────────────────────
  let toastTimer = null;
  function aviso(msg, tipo = 'ok') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast ${tipo}`;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, tipo === 'ok' ? 3500 : 7000);
  }

  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'X-Panel': '1' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(j.errores ? j.errores.join('\n') : (j.error || `Error ${r.status}`));
      err.codigo = j.codigo;
      throw err;
    }
    return j;
  }

  const fFecha = new Intl.DateTimeFormat('es-CL', {
    timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const fHora = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  const fechaChile = (ms) => (ms ? fFecha.format(new Date(ms)) : '—');

  function duracion(seg) {
    seg = Math.max(0, Math.round(seg));
    const d = Math.floor(seg / 86400), h = Math.floor((seg % 86400) / 3600), m = Math.floor((seg % 3600) / 60);
    if (d) return `${d} d ${h} h`;
    if (h) return `${h} h ${m} min`;
    return `${m} min ${seg % 60} s`;
  }
  function relativo(ms, ahora) {
    if (!ms) return '';
    const dif = (ms - ahora) / 1000;
    return dif >= 0 ? `en ${duracion(dif)}` : `hace ${duracion(-dif)}`;
  }

  function el(tag, props = {}, ...hijos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else e.setAttribute(k, v);
    }
    for (const h of hijos) e.append(h);
    return e;
  }

  // ── Pestañas ───────────────────────────────────────────────────
  let pestanaActual = 'estado';
  function irA(nombre) {
    pestanaActual = nombre;
    document.querySelectorAll('#pestanas button').forEach((b) => b.classList.toggle('activa', b.dataset.tab === nombre));
    document.querySelectorAll('main .panel').forEach((p) => { p.hidden = p.id !== `tab-${nombre}`; });
    if (nombre === 'estado') cargarEstado();
    if (nombre === 'logs') cargarLogs();
    if (nombre === 'actualizaciones') cargarAct();
    if (nombre === 'bienvenida') { pintarAvisosBienvenida(); pintarVistaBienvenida(); }
    if (nombre === 'roles') { pintarAvisosRoles(); cargarServidor().then(renderRoles); }
    programarLogs();
    programarAct();
  }
  $('#pestanas').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-tab]');
    if (b) irA(b.dataset.tab);
  });

  // ── Estado ─────────────────────────────────────────────────────
  function tarjeta(titulo, valor, sub, clase = '') {
    const v = el('div', { class: `v ${clase}` }, valor);
    const t = el('div', { class: 't' }, titulo);
    const caja = el('div', { class: 'tarjeta' }, t, v);
    if (sub) caja.append(el('div', { class: 's' }, sub));
    return caja;
  }

  async function cargarEstado() {
    const pastilla = $('#pastilla');
    let e;
    try {
      e = await api('GET', '/api/estado');
    } catch (err) {
      pastilla.textContent = 'Panel sin conexión';
      pastilla.className = 'pastilla mal';
      return;
    }
    $('#aviso-clave').hidden = e.protegido;
    const pend = e.actualizacion ? e.actualizacion.pendientes : 0;
    const btnAct = $('#tab-btn-act');
    btnAct.classList.toggle('pendiente', pend > 0);
    if (pend > 0) btnAct.dataset.n = String(pend); else delete btnAct.dataset.n;

    const activo = e.servicio.estado === 'active';
    const conectado = Boolean(e.bot && e.bot.conectado);
    pastilla.textContent = conectado ? 'Bot conectado' : (activo ? 'Bot sin respuesta' : 'Bot detenido');
    pastilla.className = `pastilla ${conectado ? 'ok' : 'mal'}`;

    estadoBot = e.bot;
    pintarAvisosBienvenida();
    pintarAvisosRoles();
    pintarVistaBienvenida();
    const t = $('#tarjetas');
    t.replaceChildren();
    t.append(tarjeta('Servicio', activo ? 'Activo' : e.servicio.estado, e.servicio.desde ? `desde ${e.servicio.desde}` : '', activo ? 'ok' : 'mal'));
    if (e.bot) {
      t.append(tarjeta('Discord', conectado ? 'Conectado' : 'Sin conexión', conectado ? `${e.bot.usuario} · ${e.bot.pingMs} ms` : '', conectado ? 'ok' : 'mal'));
      t.append(tarjeta('Encendido hace', duracion(e.bot.uptimeSeg), `versión ${e.bot.version}`));
      t.append(tarjeta('Próximo boss', fechaChile(e.bot.proximos.bossMs), relativo(e.bot.proximos.bossMs, e.ahora)));
      t.append(tarjeta('Próximo recordatorio', e.bot.proximos.recordatorioMs ? fechaChile(e.bot.proximos.recordatorioMs) : 'Desactivado', relativo(e.bot.proximos.recordatorioMs, e.ahora)));
      const u = e.bot.ultimoEnvio;
      t.append(tarjeta('Último envío', u ? `${u.tipo}` : 'Ninguno desde el último inicio', u ? `${fHora.format(new Date(u.en))}${u.ok ? '' : ' · falló: ' + u.error}` : '', u && !u.ok ? 'mal' : ''));

      const lista = $('#lista-avisos');
      lista.replaceChildren();
      if (!e.bot.proximos.avisos.length) lista.append(el('li', {}, 'No hay avisos programados'));
      for (const a of e.bot.proximos.avisos) {
        lista.append(el('li', {}, el('span', {}, `${a.minutos} minutos antes del boss`), el('span', { class: 'suave' }, `${fechaChile(a.disparo)} · ${relativo(a.disparo, e.ahora)}`)));
      }
    } else {
      $('#lista-avisos').replaceChildren(el('li', {}, 'Sin datos: el bot no responde'));
    }
    $('#error-bot').textContent = e.errorBot || '';
  }

  $('#btn-actualizar').addEventListener('click', cargarEstado);
  $('#btn-reiniciar').addEventListener('click', async (ev) => {
    if (!confirm('¿Reiniciar el bot? Se desconectará unos segundos.')) return;
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      await api('POST', '/api/reiniciar', {});
      aviso('Reiniciando el bot…');
      setTimeout(cargarEstado, 6000);
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      setTimeout(() => { b.disabled = false; }, 4000);
    }
  });

  // ── Configuración: avisos ──────────────────────────────────────
  function llenarSelectDias(sel) {
    sel.replaceChildren(...dias.map((d, i) => el('option', { value: String(i) }, d)));
  }

  function llenarAvisos() {
    llenarSelectDias($('#f-boss-dia'));
    llenarSelectDias($('#f-rec-dia'));
    $('#f-canal').value = cfg.canalId;
    $('#f-rol').value = cfg.rolId;
    $('#f-boss-activo').checked = cfg.boss.activo;
    $('#f-boss-dia').value = String(cfg.boss.dia);
    $('#f-boss-hora').value = cfg.boss.hora;
    $('#f-boss-avisos').value = cfg.boss.avisosMinutos.join(', ');
    $('#f-rec-activo').checked = cfg.recordatorio.activo;
    $('#f-rec-dia').value = String(cfg.recordatorio.dia);
    $('#f-rec-hora').value = cfg.recordatorio.hora;
  }

  function leerAvisos() {
    cfg.canalId = $('#f-canal').value.trim();
    cfg.rolId = $('#f-rol').value.trim();
    cfg.boss.activo = $('#f-boss-activo').checked;
    cfg.boss.dia = Number($('#f-boss-dia').value);
    cfg.boss.hora = $('#f-boss-hora').value;
    cfg.boss.avisosMinutos = $('#f-boss-avisos').value.split(/[,\s]+/).filter(Boolean).map(Number);
    cfg.recordatorio.activo = $('#f-rec-activo').checked;
    cfg.recordatorio.dia = Number($('#f-rec-dia').value);
    cfg.recordatorio.hora = $('#f-rec-hora').value;
  }

  // ── Configuración: mensajes ────────────────────────────────────
  const BLOQUES = [
    { clave: 'aviso', titulo: 'Aviso antes del boss' },
    { clave: 'recordatorio', titulo: 'Recordatorio semanal' },
  ];

  function ejemplo() {
    return {
      rol: '@BDO GREMIO', relativo: 'en 20 minutos', fecha: 'sábado, 20 de diciembre de 2026 21:30',
      hora: '21:30', minutos: '20', dia: dias[cfg.boss.dia] || '', horaBoss: cfg.boss.hora,
    };
  }
  const sustituir = (p, vars) => String(p).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  function conNegrita(texto) {
    const frag = document.createDocumentFragment();
    texto.split(/(\*\*[^*]+\*\*)/).forEach((trozo) => {
      if (/^\*\*[^*]+\*\*$/.test(trozo)) frag.append(el('strong', {}, trozo.slice(2, -2)));
      else frag.append(trozo);
    });
    return frag;
  }

  function pintarVista(clave) {
    const m = cfg.mensajes[clave];
    const v = ejemplo();
    const caja = $(`#vista-${clave}`);
    caja.style.borderLeftColor = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '';
    caja.replaceChildren(
      el('div', { class: 'vt' }, sustituir(m.titulo, v)),
      el('div', {}, conNegrita(sustituir(m.descripcion, v))),
    );
    if (m.pie) caja.append(el('div', { class: 'vp' }, sustituir(m.pie, v)));
  }

  function campo(clave, nombre, etiqueta, tipo) {
    const id = `m-${clave}-${nombre}`;
    const ctl = tipo === 'area' ? el('textarea', { id, rows: '4' }) : el('input', { id, type: tipo === 'color' ? 'color' : 'text', autocomplete: 'off' });
    ctl.value = cfg.mensajes[clave][nombre];
    ctl.addEventListener('input', () => { cfg.mensajes[clave][nombre] = ctl.value; pintarVista(clave); });
    return el('label', {}, etiqueta, ctl);
  }

  function renderMensajes() {
    const cont = $('#editores-mensajes');
    cont.replaceChildren();
    for (const { clave, titulo } of BLOQUES) {
      const restaurar = el('button', { class: 'secundario', type: 'button' }, 'Restaurar texto original');
      restaurar.addEventListener('click', () => {
        cfg.mensajes[clave] = JSON.parse(JSON.stringify(porDefecto.mensajes[clave]));
        renderMensajes();
        aviso('Texto original restaurado (falta guardar)');
      });
      cont.append(el('div', { class: 'bloque' },
        el('h3', {}, titulo),
        campo(clave, 'titulo', 'Título', 'texto'),
        campo(clave, 'descripcion', 'Descripción', 'area'),
        campo(clave, 'pie', 'Texto del pie', 'texto'),
        campo(clave, 'color', 'Color de la barra', 'color'),
        el('div', { class: 'nota' }, 'Vista previa (con datos de ejemplo):'),
        el('div', { class: 'vista', id: `vista-${clave}` }),
        el('div', { class: 'acciones' }, restaurar),
      ));
      pintarVista(clave);
    }
  }

  /** Lee todas las pestañas y guarda la configuración completa. */
  async function guardarTodo() {
    leerAvisos();
    leerBienvenida();
    leerRoles();
    const r = await api('PUT', '/api/config', cfg);
    cfg = r.config;
    llenarAvisos();
    llenarBienvenida();
    renderRoles();
    renderMensajes();
  }

  document.querySelectorAll('[data-guardar]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await guardarTodo();
      aviso('Cambios guardados. El bot los aplica solo en unos segundos.');
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  }));

  // ── Enviar ─────────────────────────────────────────────────────
  function ajustarEnviar() {
    const t = $('#e-tipo').value;
    $('#e-personalizado').hidden = t !== 'personalizado';
    $('#e-minutos-caja').hidden = t !== 'aviso';
  }
  $('#e-tipo').addEventListener('change', ajustarEnviar);

  $('#btn-enviar').addEventListener('click', async (ev) => {
    const tipo = $('#e-tipo').value;
    const cuerpo = { tipo };
    if (tipo === 'aviso') cuerpo.minutos = Number($('#e-minutos').value);
    if (tipo === 'personalizado') {
      cuerpo.texto = $('#e-texto').value;
      cuerpo.mencionarRol = $('#e-mencion').checked;
    }
    if (!confirm('Se publicará ahora mismo en el canal de Discord. ¿Continuar?')) return;
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      await api('POST', '/api/enviar', cuerpo);
      aviso('Mensaje enviado');
      if (tipo === 'personalizado') $('#e-texto').value = '';
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  });

  // ── Registro ───────────────────────────────────────────────────
  async function cargarLogs() {
    try {
      const r = await api('GET', `/api/logs?lineas=${encodeURIComponent($('#l-lineas').value)}`);
      const caja = $('#logs');
      const alFondo = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 40;
      caja.textContent = r.lineas.join('\n');
      if (alFondo || !caja.dataset.listo) { caja.scrollTop = caja.scrollHeight; caja.dataset.listo = '1'; }
    } catch (err) {
      $('#logs').textContent = err.message;
    }
  }
  let timerLogs = null;
  function programarLogs() {
    clearInterval(timerLogs);
    if (pestanaActual === 'logs' && $('#l-auto').checked) timerLogs = setInterval(cargarLogs, 5000);
  }
  $('#btn-logs').addEventListener('click', cargarLogs);
  $('#l-lineas').addEventListener('change', cargarLogs);
  $('#l-auto').addEventListener('change', programarLogs);

  // ── Bienvenida por privado ─────────────────────────────────────
  let estadoBot = null;
  let servidor = null;
  let versionImagen = Date.now();
  let avisosPublicacion = [];

  function nombreServidor() { return (estadoBot && estadoBot.servidor && estadoBot.servidor.nombre) || 'Tu servidor'; }

  function llenarBienvenida() {
    const b = cfg.bienvenida;
    $('#bv-activo').checked = b.activo;
    $('#bv-titulo').value = b.titulo;
    $('#bv-descripcion').value = b.descripcion;
    $('#bv-pie').value = b.pie;
    $('#bv-color').value = b.color;
    $('#bv-quitar').hidden = !b.imagen;
    pintarVistaBienvenida();
  }

  function leerBienvenida() {
    const b = cfg.bienvenida;
    b.activo = $('#bv-activo').checked;
    b.titulo = $('#bv-titulo').value;
    b.descripcion = $('#bv-descripcion').value;
    b.pie = $('#bv-pie').value;
    b.color = $('#bv-color').value;
  }

  function pintarVistaBienvenida() {
    if (!cfg) return;
    leerBienvenida();
    const b = cfg.bienvenida;
    const v = {
      usuario: 'Ana', mencion: '@Ana', servidor: nombreServidor(),
      miembros: (estadoBot && estadoBot.servidor && estadoBot.servidor.miembros) || 128,
    };
    const caja = $('#bv-vista');
    caja.style.borderLeftColor = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '';
    caja.replaceChildren(
      el('div', { class: 'vt' }, sustituir(b.titulo, v)),
      el('div', {}, conNegrita(sustituir(b.descripcion, v))),
    );
    if (b.imagen) caja.append(el('img', { src: `/api/bienvenida/imagen?v=${versionImagen}`, alt: 'Imagen de la bienvenida' }));
    if (b.pie) caja.append(el('div', { class: 'vp' }, sustituir(b.pie, v)));
    $('#bv-quitar').hidden = !b.imagen;
  }

  ['#bv-activo', '#bv-titulo', '#bv-descripcion', '#bv-pie', '#bv-color'].forEach((sel) => {
    $(sel).addEventListener('input', pintarVistaBienvenida);
  });

  function pintarAvisosBienvenida() {
    const caja = $('#bv-avisos');
    caja.replaceChildren();
    if (!estadoBot) {
      caja.append(avisoAct('El bot no responde ahora: puedes editar el mensaje, pero no enviar pruebas.', 'mal'));
      return;
    }
    if (estadoBot.miembrosIntent === false) {
      caja.append(avisoAct('El bot no puede ver a quienes entran al servidor porque falta activar «Server Members Intent». Entra a discord.com/developers/applications → tu aplicación → Bot → Privileged Gateway Intents, activa «Server Members Intent», guarda y reinicia el bot desde la pestaña Estado.', 'mal'));
    }
    const u = estadoBot.bienvenida && estadoBot.bienvenida.ultimo;
    if (u) {
      caja.append(avisoAct(u.ok
        ? `Último mensaje de bienvenida enviado a ${u.usuario} ${relativo(u.en, Date.now())}.`
        : `El último envío falló (${u.usuario}): ${u.error}.`, u.ok ? '' : 'mal'));
    }
  }

  $('#bv-restaurar').addEventListener('click', () => {
    const { activo, imagen } = cfg.bienvenida;
    cfg.bienvenida = { ...JSON.parse(JSON.stringify(porDefecto.bienvenida)), activo, imagen };
    llenarBienvenida();
    aviso('Saludo original restaurado (falta guardar)');
  });

  $('#bv-subir').addEventListener('click', async (ev) => {
    const archivo = $('#bv-archivo').files[0];
    if (!archivo) return aviso('Primero elige una imagen', 'mal');
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(archivo.type)) return aviso('Solo se admiten imágenes PNG, JPG, GIF o WebP', 'mal');
    if (archivo.size > 8 * 1024 * 1024) return aviso('La imagen pesa más de 8 MB', 'mal');
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      const r = await fetch('/api/bienvenida/imagen', { method: 'POST', headers: { 'Content-Type': archivo.type, 'X-Panel': '1' }, body: archivo });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.errores ? j.errores.join('\n') : (j.error || `Error ${r.status}`));
      cfg.bienvenida.imagen = j.imagen;
      versionImagen = Date.now();
      $('#bv-archivo').value = '';
      pintarVistaBienvenida();
      aviso('Imagen subida');
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  });

  $('#bv-quitar').addEventListener('click', async () => {
    if (!confirm('¿Quitar la imagen del mensaje de bienvenida?')) return;
    try {
      await api('POST', '/api/bienvenida/imagen/quitar', {});
      cfg.bienvenida.imagen = '';
      pintarVistaBienvenida();
      aviso('Imagen quitada');
    } catch (err) {
      aviso(err.message, 'mal');
    }
  });

  try { $('#bv-usuario').value = localStorage.getItem('bv-usuario') || ''; } catch { /* sin almacenamiento */ }
  $('#bv-probar').addEventListener('click', async (ev) => {
    const usuarioId = $('#bv-usuario').value.trim();
    if (!/^\d{15,25}$/.test(usuarioId)) return aviso('Escribe el ID numérico de tu usuario de Discord', 'mal');
    try { localStorage.setItem('bv-usuario', usuarioId); } catch { /* sin almacenamiento */ }
    // La prueba usa el mensaje guardado: se guarda primero lo que estás editando
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      await guardarTodo();
      await api('POST', '/api/bienvenida/prueba', { usuarioId });
      aviso('Prueba enviada: revisa tus mensajes privados de Discord');
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  });

  // ── Roles por reacción ─────────────────────────────────────────
  async function cargarServidor() {
    try { servidor = await api('GET', '/api/servidor'); } catch { servidor = null; }
  }

  /** Lista desplegable con los roles o canales del servidor; si el bot no responde, un campo para el ID. */
  function campoServidor(tipo, valor, alCambiar) {
    const lista = servidor ? (tipo === 'rol' ? servidor.roles : servidor.canales) : null;
    if (!lista) {
      const i = el('input', { inputmode: 'numeric', autocomplete: 'off', placeholder: tipo === 'rol' ? 'ID del rol' : 'ID del canal' });
      i.value = valor || '';
      i.addEventListener('input', () => alCambiar(i.value.trim()));
      return i;
    }
    const sel = el('select');
    sel.append(el('option', { value: '' }, tipo === 'rol' ? 'Elige un rol…' : 'Elige un canal…'));
    for (const o of lista) {
      sel.append(el('option', { value: o.id }, tipo === 'rol' ? `${o.nombre}${o.editable ? '' : '  ⚠ por encima del bot'}` : `#${o.nombre}`));
    }
    if (valor && !lista.some((o) => o.id === valor)) sel.append(el('option', { value: valor }, `ID ${valor} (no está en la lista)`));
    sel.value = valor || '';
    sel.addEventListener('change', () => alCambiar(sel.value));
    return sel;
  }

  function leerRoles() {
    cfg.rolesReaccion.activo = $('#rl-activo').checked;
    cfg.rolesReaccion.quitarAlRetirar = $('#rl-quitar').checked;
  }

  function pintarAvisosRoles() {
    const caja = $('#rl-avisos');
    caja.replaceChildren();
    if (!estadoBot) caja.append(avisoAct('El bot no responde ahora: puedes editar, pero no publicar.', 'mal'));
    if (servidor && servidor.puedeGestionarRoles === false) caja.append(avisoAct('Al bot le falta el permiso «Gestionar roles»: no podrá entregar roles. Dáselo en Ajustes del servidor → Roles.', 'mal'));
    for (const a of avisosPublicacion) caja.append(avisoAct(a, 'mal'));
    const ev = $('#rl-eventos');
    ev.replaceChildren();
    const lista = (estadoBot && estadoBot.rolesReaccion && estadoBot.rolesReaccion.eventos) || [];
    if (!lista.length) ev.append(el('li', {}, 'Sin movimientos desde el último inicio del bot'));
    for (const x of lista) {
      const texto = x.ok ? `${x.usuario}: se le ${x.accion === 'dio' ? 'dio' : 'quitó'} el rol «${x.rol}»` : `Falló${x.usuario ? ` (${x.usuario})` : ''}: ${x.error}`;
      ev.append(el('li', {}, el('span', {}, texto), el('span', { class: 'suave' }, relativo(x.en, Date.now()))));
    }
  }

  function panelNuevo() {
    return {
      id: `roles-${Date.now().toString(36)}`, canalId: '', mensajeId: '',
      titulo: '🎭 Elige tus roles', descripcion: 'Reacciona con el emoji de tu rol para recibirlo. Si quitas la reacción, se te quita el rol.',
      color: '#5865f2', entradas: [{ emoji: '', rolId: '' }],
    };
  }

  function tarjetaPanel(p, idx) {
    const filas = el('div');
    const pintarFilas = () => {
      filas.replaceChildren();
      p.entradas.forEach((en, j) => {
        const emoji = el('input', { class: 'emoji', autocomplete: 'off', placeholder: '😀', maxlength: '40', 'aria-label': 'Emoji' });
        emoji.value = en.emoji;
        emoji.addEventListener('input', () => { en.emoji = emoji.value.trim(); });
        const rol = campoServidor('rol', en.rolId, (v) => { en.rolId = v; });
        rol.setAttribute('aria-label', 'Rol que se entrega');
        const quitar = el('button', { class: 'secundario mini', type: 'button' }, 'Quitar');
        quitar.addEventListener('click', () => { p.entradas.splice(j, 1); pintarFilas(); });
        filas.append(el('div', { class: 'entrada' }, emoji, rol, quitar));
      });
    };
    pintarFilas();

    const titulo = el('input', { autocomplete: 'off' }); titulo.value = p.titulo;
    titulo.addEventListener('input', () => { p.titulo = titulo.value; });
    const desc = el('textarea', { rows: '3' }); desc.value = p.descripcion;
    desc.addEventListener('input', () => { p.descripcion = desc.value; });
    const color = el('input', { type: 'color' }); color.value = p.color;
    color.addEventListener('input', () => { p.color = color.value; });
    const canal = campoServidor('canal', p.canalId, (v) => { p.canalId = v; });
    const msgId = el('input', { inputmode: 'numeric', autocomplete: 'off', placeholder: 'Se llena solo al publicar' }); msgId.value = p.mensajeId;
    msgId.addEventListener('input', () => { p.mensajeId = msgId.value.trim(); });

    const agregar = el('button', { class: 'secundario mini', type: 'button' }, '+ Agregar emoji');
    agregar.addEventListener('click', () => {
      if (p.entradas.length >= 20) return aviso('Máximo 20 emojis por mensaje', 'mal');
      p.entradas.push({ emoji: '', rolId: '' });
      pintarFilas();
    });

    const publicar = el('button', { class: 'primario', type: 'button' }, p.mensajeId ? 'Guardar y actualizar en Discord' : 'Guardar y publicar en Discord');
    publicar.addEventListener('click', () => publicarPanel(p.id, publicar));
    const eliminar = el('button', { class: 'peligro', type: 'button' }, 'Eliminar');
    eliminar.addEventListener('click', () => {
      if (!confirm('¿Quitar este mensaje de roles de la configuración? El mensaje que ya está en Discord no se borra, pero dejará de dar roles.')) return;
      cfg.rolesReaccion.paneles.splice(idx, 1);
      renderRoles();
      aviso('Quitado (falta guardar)');
    });

    return el('div', { class: 'bloque' },
      el('div', { class: 'cabecera' }, el('h3', {}, `Mensaje de roles ${idx + 1}`), p.mensajeId ? el('span', { class: 'estado-msg' }, 'Publicado') : el('span', { class: 'estado-msg' }, 'Aún no publicado')),
      el('label', {}, 'Canal donde se publica', canal),
      el('label', {}, 'Título', titulo),
      el('label', {}, 'Texto (opcional; la lista de emojis y roles se agrega sola, o pon {lista} donde quieras)', desc),
      el('label', {}, 'Color de la barra', color),
      el('h3', {}, 'Emojis y roles'),
      filas,
      el('div', { class: 'acciones' }, agregar),
      el('label', {}, 'ID del mensaje (opcional: pon el de un mensaje que ya exista para usarlo en vez de publicar uno nuevo)', msgId),
      el('div', { class: 'acciones' }, publicar, eliminar),
    );
  }

  function renderRoles() {
    if (!cfg) return;
    $('#rl-activo').checked = cfg.rolesReaccion.activo;
    $('#rl-quitar').checked = cfg.rolesReaccion.quitarAlRetirar;
    const cont = $('#rl-paneles');
    cont.replaceChildren();
    if (!cfg.rolesReaccion.paneles.length) cont.append(el('p', { class: 'nota' }, 'Todavía no hay mensajes de roles. Agrega uno con el botón de abajo.'));
    cfg.rolesReaccion.paneles.forEach((p, i) => cont.append(tarjetaPanel(p, i)));
  }

  $('#rl-agregar').addEventListener('click', () => {
    if (cfg.rolesReaccion.paneles.length >= 10) return aviso('Máximo 10 mensajes de roles', 'mal');
    cfg.rolesReaccion.paneles.push(panelNuevo());
    renderRoles();
  });

  async function publicarPanel(id, boton) {
    boton.disabled = true;
    try {
      await guardarTodo();
      const r = await api('POST', '/api/roles/publicar', { id });
      if (r.config) cfg.rolesReaccion.paneles = r.config.rolesReaccion.paneles;
      avisosPublicacion = [...(r.avisos || []), ...(r.errores || []).map((x) => `No se pudo poner la reacción ${x}`)];
      pintarAvisosRoles();
      renderRoles();
      aviso(avisosPublicacion.length ? 'Publicado, pero hay avisos arriba' : 'Mensaje publicado en Discord');
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      boton.disabled = false;
    }
  }

  // ── Actualizaciones ────────────────────────────────────────────
  let actEstado = null;
  let actCaido = false;
  let actVigilar = false;
  let timerAct = null;

  const horaCorta = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const fechaCorta = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

  function avisoAct(texto, tipo = '') {
    return el('div', { class: `aviso ${tipo}` }, texto);
  }

  function pintarAct(e) {
    actEstado = e;
    const t = $('#act-tarjetas');
    t.replaceChildren();
    const alDia = e.totalPendientes === 0;
    t.append(tarjeta('Rama', e.rama || '—', e.upstream ? `sigue a ${e.upstream}` : 'sin rama en GitHub', e.upstream ? '' : 'mal'));
    t.append(tarjeta('Versión instalada', e.local ? e.local.corto : '—', e.local ? `${e.local.asunto} · ${fechaCorta.format(new Date(e.local.fecha))}` : ''));
    t.append(tarjeta('En GitHub', e.remoto ? e.remoto.corto : '—', alDia ? 'Al día' : `${e.totalPendientes} cambio(s) pendiente(s)`, alDia ? 'ok' : 'alerta'));
    t.append(tarjeta('Última búsqueda', e.revisadoEn ? (Date.now() - e.revisadoEn < 60000 ? 'Hace unos segundos' : relativo(e.revisadoEn, Date.now())) : 'Aún no', e.errorRevision || '', e.errorRevision ? 'mal' : ''));

    const av = $('#act-avisos');
    av.className = 'avisos-act';
    av.replaceChildren();
    if (e.timerAntiguo) av.append(avisoAct('Sigue activo el actualizador antiguo de la madrugada (actualizar-bot.timer). Desactívalo para que no compita con este: sudo systemctl disable --now actualizar-bot.timer (o vuelve a ejecutar instalar-panel.sh).'));
    if (e.sucio) av.append(avisoAct(`Hay cambios locales sin guardar en la máquina (${e.archivosSucios.join(', ')}). Mientras existan, no se puede actualizar.`, 'mal'));
    if (e.adelantados > 0) av.append(avisoAct(`La máquina tiene ${e.adelantados} cambio(s) propio(s) que no están en GitHub. No se puede actualizar sin pisarlos.`, 'mal'));
    if (e.imprimiendo) av.append(avisoAct('La impresora está imprimiendo: la actualización automática espera a que termine.'));
    if (e.fallido) av.append(avisoAct(`La versión ${e.fallido.sha} de GitHub ya falló antes (${e.fallido.motivo}). La actualización automática la omite hasta que haya una corrección.`, 'mal'));
    if (e.error) av.append(avisoAct(e.error, 'mal'));

    const lista = $('#act-pendientes');
    lista.replaceChildren();
    if (!e.pendientes.length) lista.append(el('li', {}, 'No hay cambios pendientes'));
    for (const c of e.pendientes) {
      lista.append(el('li', { class: 'commit' }, el('code', {}, c.corto), el('span', { class: 'asunto' }, c.asunto), el('span', { class: 'suave' }, `${c.autor} · ${fechaCorta.format(new Date(c.fecha))}`)));
    }
    if (e.totalPendientes > e.pendientes.length) lista.append(el('li', {}, `… y ${e.totalPendientes - e.pendientes.length} más`));

    const prog = $('#act-progreso');
    prog.hidden = !e.pasos.length;
    $('#act-pasos').replaceChildren(...e.pasos.map((p) => el('li', { class: p.estado }, el('span', { class: 'h' }, horaCorta.format(new Date(p.t))), p.texto)));

    const u = $('#act-ultimo');
    u.replaceChildren();
    if (!e.ultimo) {
      u.append(el('div', { class: 't' }, 'Todavía no se ha actualizado desde el panel'));
    } else {
      const x = e.ultimo;
      const titulo = x.omitido ? 'Omitida' : (x.ok ? 'Correcta' : (x.revertido ? 'Falló y se revirtió' : 'Falló'));
      u.append(el('div', { class: 't' }, `${fechaChile(x.fin)} · ${x.origen === 'auto' ? 'automática' : (x.origen === 'rama' ? 'cambio de rama' : 'manual')}`));
      u.append(el('div', { class: `v ${x.ok ? 'ok' : 'mal'}` }, titulo));
      u.append(el('div', { class: 's' }, `${x.desde || '?'} → ${x.hasta || '?'}${x.rama ? ` (${x.rama})` : ''}${x.motivo ? ` · ${x.motivo}` : ''}`));
      for (const a of x.advertencias || []) u.append(el('div', { class: 's' }, `⚠ ${a}`));
    }

    $('#act-auto').checked = e.auto;
    if (document.activeElement !== $('#act-hora')) $('#act-hora').value = e.hora || '04:00';
    const sel = $('#act-rama');
    if (document.activeElement !== sel) {
      sel.replaceChildren(...e.ramas.map((r) => el('option', { value: r }, r === e.rama ? `${r} (actual)` : r)));
      sel.value = e.rama;
    }

    $('#act-aplicar').disabled = e.enCurso || alDia || e.sucio || e.adelantados > 0 || !e.upstream;
    $('#act-buscar').disabled = e.enCurso;
    $('#act-cambiar-rama').disabled = e.enCurso;
  }

  async function cargarAct() {
    let e;
    try {
      e = await api('GET', '/api/actualizacion');
    } catch {
      if (actVigilar) actCaido = true; // el panel se está reiniciando: al volver, se recarga la página
      programarAct();
      return;
    }
    if (actCaido) { location.reload(); return; }
    pintarAct(e);
    const reciente = e.ultimo && e.ultimo.reinicioPanel && Date.now() - e.ultimo.fin < 90000;
    actVigilar = e.enCurso || Boolean(reciente);
    programarAct();
  }

  function programarAct() {
    clearTimeout(timerAct);
    if (pestanaActual !== 'actualizaciones') return;
    timerAct = setTimeout(cargarAct, actVigilar ? 1500 : 15000);
  }

  async function lanzarAct(url, cuerpo, mensaje) {
    try {
      const r = await api('POST', url, cuerpo);
      aviso(mensaje(r));
      actVigilar = true;
      cargarAct();
    } catch (err) {
      if (err.codigo === 'imprimiendo' && confirm(`${err.message}\n\n¿Actualizar de todos modos?`)) {
        return lanzarAct(url, { ...cuerpo, forzar: true }, mensaje);
      }
      aviso(err.message, 'mal');
    }
  }

  $('#act-buscar').addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      const r = await api('POST', '/api/actualizacion/buscar', {});
      pintarAct({ ...actEstado, ...r });
      aviso(r.totalPendientes ? `Hay ${r.totalPendientes} cambio(s) nuevo(s) en GitHub` : 'Todo está al día');
      cargarAct();
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  });

  $('#act-aplicar').addEventListener('click', () => {
    const e = actEstado;
    if (!e || !confirm(`Se actualizará de ${e.local.corto} a ${e.remoto.corto}. Si hace falta, se reiniciarán el bot y el panel (el panel se recarga solo). Si algo falla, vuelve a la versión anterior.\n\n¿Continuar?`)) return;
    lanzarAct('/api/actualizacion/aplicar', {}, (r) => `Actualizando a ${r.hasta}…`);
  });

  $('#act-cambiar-rama').addEventListener('click', () => {
    const rama = $('#act-rama').value;
    if (!actEstado || rama === actEstado.rama) return aviso('Ya estás en esa rama');
    if (!confirm(`Se cambiará el repositorio de la máquina a la rama "${rama}" y se reiniciarán el bot y el panel si hace falta. ¿Continuar?`)) return;
    lanzarAct('/api/actualizacion/rama', { rama }, (r) => `Cambiando a la rama ${r.rama}…`);
  });

  $('#act-guardar').addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      // Se parte de la configuración guardada para no grabar ediciones a medias de otras pestañas
      const fresca = (await api('GET', '/api/config')).config;
      fresca.actualizacion = { auto: $('#act-auto').checked, hora: $('#act-hora').value };
      const r = await api('PUT', '/api/config', fresca);
      cfg.actualizacion = r.config.actualizacion;
      aviso('Actualización automática guardada');
      cargarAct();
    } catch (err) {
      aviso(err.message, 'mal');
    } finally {
      b.disabled = false;
    }
  });

  // ── Inicio ─────────────────────────────────────────────────────
  async function iniciar() {
    try {
      const r = await api('GET', '/api/config');
      cfg = r.config;
      porDefecto = r.porDefecto;
      dias = r.dias;
      llenarAvisos();
      renderMensajes();
      llenarBienvenida();
      cargarServidor().then(renderRoles);
      renderRoles();
      ajustarEnviar();
    } catch (err) {
      aviso(`No se pudo cargar la configuración: ${err.message}`, 'mal');
    }
    cargarEstado();
    setInterval(() => { if (document.visibilityState === 'visible') cargarEstado(); }, 10000);
  }
  iniciar();
})();

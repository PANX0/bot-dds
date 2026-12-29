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

  document.querySelectorAll('[data-guardar]').forEach((b) => b.addEventListener('click', async () => {
    leerAvisos();
    b.disabled = true;
    try {
      const r = await api('PUT', '/api/config', cfg);
      cfg = r.config;
      llenarAvisos();
      renderMensajes();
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
      ajustarEnviar();
    } catch (err) {
      aviso(`No se pudo cargar la configuración: ${err.message}`, 'mal');
    }
    cargarEstado();
    setInterval(() => { if (document.visibilityState === 'visible') cargarEstado(); }, 10000);
  }
  iniciar();
})();

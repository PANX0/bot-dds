// Actualizador integrado en el panel: sigue los cambios del repositorio en GitHub y
// actualiza el panel y el bot. Si algo falla, vuelve a la version anterior.
//
// Todo se ejecuta SIN shell (execFile). Las dependencias externas (reiniciar el bot,
// consultar si esta listo, si la impresora imprime...) se inyectan para poder probarlo.

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { proximaDiaria } = require('./tiempo');

const VENTANA_AUTO_MS = 3 * 60 * 60 * 1000; // si la maquina estaba apagada a la hora, aun se aplica dentro de 3 h
const RE_RAMA = /^[A-Za-z0-9._][A-Za-z0-9._/-]{0,99}$/;
const MAX_PASOS = 80;

function correr(cmd, args, { cwd, timeout = 30000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true', LC_ALL: 'C' },
      },
      (err, stdout, stderr) => {
        resolve({ ok: !err, salida: (stdout || '').trim(), error: (stderr || (err && err.message) || '').trim() });
      },
    );
  });
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const corto = (sha) => String(sha || '').slice(0, 7);

function crearActualizador(opciones) {
  const {
    repoDir,
    dataDir,
    getConfig = () => ({ actualizacion: { auto: false, hora: '04:00' } }),
    reiniciarBot = async () => ({ ok: true }),
    botListo = async () => true,
    imprimiendo = async () => false,
    reiniciarPanel = () => {},
    instalarDeps = () => correr('nice', ['-n', '19', 'npm', 'install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: repoDir, timeout: 600000 }),
    ahora = () => Date.now(),
    esperaBotMs = 45000,
    intervaloBotMs = 2000,
    retardoPanelMs = 1500,
    gitBin = 'git',
    nodeBin = process.execPath,
  } = opciones;

  const archivo = path.join(dataDir, 'actualizacion.json');
  const git = (args, o = {}) => correr(gitBin, args, { cwd: repoDir, ...o });

  // ── Estado persistente (sobrevive al reinicio del panel) ───────
  function leer() {
    const base = { fallidos: {}, ultimo: null, autoProcesado: null };
    try { return { ...base, ...JSON.parse(fs.readFileSync(archivo, 'utf8')) }; } catch { return base; }
  }
  let guardado = leer();
  function persistir() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = `${archivo}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(guardado, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, archivo);
    } catch (err) {
      console.error('No se pudo guardar data/actualizacion.json:', err.message);
    }
  }

  // ── Estado en memoria ──────────────────────────────────────────
  let enCurso = false;
  let trabajo = Promise.resolve();
  let pasos = [];
  let resumenCache = { pendientes: 0, rama: null, revisadoEn: null, error: null };
  let ultimoIntentoAuto = 0;

  function paso(texto, estado = 'info') {
    pasos.push({ t: ahora(), texto, estado });
    if (pasos.length > MAX_PASOS) pasos = pasos.slice(-MAX_PASOS);
  }

  // ── Lectura del repositorio ────────────────────────────────────
  async function info() {
    const r = { rama: null, upstream: null, local: null, remoto: null, pendientes: [], totalPendientes: 0, adelantados: 0, sucio: false, archivosSucios: [], ramas: [] };
    const rama = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!rama.ok) { r.error = rama.error || 'No es un repositorio git'; return r; }
    r.rama = rama.salida;

    const sha = await git(['rev-parse', 'HEAD']);
    const ult = await git(['log', '-1', '--format=%H%x1f%at%x1f%an%x1f%s']);
    if (ult.ok) {
      const [h, at, autor, asunto] = ult.salida.split('\x1f');
      r.local = { sha: h || sha.salida, corto: corto(h || sha.salida), fecha: Number(at) * 1000, autor, asunto };
    }

    let up = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    if (!up.ok && r.rama !== 'HEAD') {
      const alt = await git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${r.rama}`]);
      if (alt.ok) up = { ok: true, salida: `origin/${r.rama}` };
    }
    if (up.ok && up.salida) {
      r.upstream = up.salida;
      const rem = await git(['rev-parse', r.upstream]);
      if (rem.ok) r.remoto = { sha: rem.salida, corto: corto(rem.salida) };
      const cuenta = await git(['rev-list', '--count', `HEAD..${r.upstream}`]);
      r.totalPendientes = cuenta.ok ? Number(cuenta.salida) || 0 : 0;
      const ad = await git(['rev-list', '--count', `${r.upstream}..HEAD`]);
      r.adelantados = ad.ok ? Number(ad.salida) || 0 : 0;
      if (r.totalPendientes > 0) {
        const lg = await git(['log', '-n', '30', '--format=%H%x1f%at%x1f%an%x1f%s', `HEAD..${r.upstream}`]);
        if (lg.ok && lg.salida) {
          r.pendientes = lg.salida.split('\n').map((l) => {
            const [h, at, autor, asunto] = l.split('\x1f');
            return { sha: h, corto: corto(h), fecha: Number(at) * 1000, autor, asunto };
          });
        }
      }
    }

    const st = await git(['status', '--porcelain', '--untracked-files=no']);
    if (st.ok && st.salida) {
      r.sucio = true;
      r.archivosSucios = st.salida.split('\n').slice(0, 10).map((l) => l.slice(3));
    }

    const rs = await git(['branch', '-r', '--format=%(refname:short)']);
    if (rs.ok) {
      r.ramas = rs.salida.split('\n')
        .map((x) => x.trim())
        .filter((x) => x.startsWith('origin/') && x !== 'origin/HEAD')
        .map((x) => x.slice(7));
    }
    return r;
  }

  function actualizarResumen(i, error = null) {
    resumenCache = { pendientes: i.totalPendientes, rama: i.rama, revisadoEn: ahora(), error };
  }

  async function traer() {
    const f = await git(['fetch', '--prune', 'origin'], { timeout: 60000 });
    if (!f.ok) {
      resumenCache = { ...resumenCache, revisadoEn: ahora(), error: f.error || 'No se pudo consultar GitHub' };
      return { ok: false, error: f.error || 'No se pudo consultar GitHub' };
    }
    return { ok: true };
  }

  /** Consulta GitHub (git fetch) y devuelve el estado actualizado. */
  async function buscar() {
    if (enCurso) return { ok: false, error: 'Hay una actualización en curso' };
    const f = await traer();
    if (!f.ok) return f;
    const i = await info();
    actualizarResumen(i);
    return { ok: true, estado: await estado(i) };
  }

  async function estado(infoPrevia) {
    const i = infoPrevia || await info();
    const cfg = (getConfig() || {}).actualizacion || { auto: false, hora: '04:00' };
    const proxima = cfg.auto ? proximaDiaria(cfg.hora, ahora()) : null;
    return {
      ...i,
      enCurso,
      pasos,
      ultimo: guardado.ultimo,
      fallido: i.remoto && guardado.fallidos[i.remoto.sha] ? { sha: corto(i.remoto.sha), ...guardado.fallidos[i.remoto.sha] } : null,
      auto: Boolean(cfg.auto),
      hora: cfg.hora,
      proximaAutoMs: proxima,
      revisadoEn: resumenCache.revisadoEn,
      errorRevision: resumenCache.error,
    };
  }

  /** Resumen barato (sin tocar git) para el estado general del panel. */
  function resumen() {
    return { ...resumenCache, enCurso, ultimo: guardado.ultimo ? { ok: guardado.ultimo.ok, fin: guardado.ultimo.fin } : null };
  }

  // ── Aplicar una actualizacion ──────────────────────────────────
  async function esperarBot() {
    const limite = Date.now() + esperaBotMs;
    while (Date.now() < limite) {
      let listo = false;
      try { listo = await botListo(); } catch { listo = false; }
      if (listo) return true;
      await dormir(intervaloBotMs);
    }
    return false;
  }

  async function revertir(plan, ctx) {
    paso('Algo falló: volviendo a la versión anterior…', 'mal');
    if (plan.ramaVieja && plan.ramaVieja !== 'HEAD') {
      await git(['checkout', '-f', plan.ramaVieja]);
      await git(['reset', '--hard', plan.viejo]);
    } else {
      await git(['checkout', '-f', '--detach', plan.viejo]);
    }
    const actual = await git(['rev-parse', 'HEAD']);
    const volvio = actual.ok && actual.salida === plan.viejo;
    paso(volvio ? `Código restaurado (${corto(plan.viejo)})` : 'No se pudo restaurar el código: revisa el repositorio a mano', volvio ? 'ok' : 'mal');
    if (ctx.depsInstaladas) {
      paso('Reinstalando las dependencias anteriores…');
      const d = await instalarDeps();
      paso(d.ok ? 'Dependencias restauradas' : `No se pudieron restaurar las dependencias: ${d.error}`, d.ok ? 'ok' : 'mal');
    }
    if (ctx.botReiniciado) {
      paso('Reiniciando el bot con la versión anterior…');
      const rb = await reiniciarBot();
      const listo = rb.ok && await esperarBot();
      paso(listo ? 'El bot volvió a conectarse' : 'El bot no respondió tras restaurar: revisa el registro', listo ? 'ok' : 'mal');
    }
    return volvio;
  }

  async function ejecutar(plan) {
    const inicio = ahora();
    const ctx = { depsInstaladas: false, botReiniciado: false };
    const advertencias = [];

    const fallar = async (motivo) => {
      paso(motivo, 'mal');
      const revertido = await revertir(plan, ctx);
      guardado.fallidos[plan.nuevo] = { en: ahora(), motivo };
      guardado.ultimo = { ok: false, origen: plan.origen, desde: corto(plan.viejo), hasta: corto(plan.nuevo), rama: plan.ramaDestino || plan.ramaVieja, inicio, fin: ahora(), motivo, revertido, advertencias };
      persistir();
    };

    try {
      paso(`Actualizando ${corto(plan.viejo)} → ${corto(plan.nuevo)}`);
      const dif = await git(['diff', '--name-only', plan.viejo, plan.nuevo]);
      const cambios = dif.ok && dif.salida ? dif.salida.split('\n') : [];
      const toca = (re) => cambios.some((f) => re.test(f));
      const depsCambian = toca(/^package(-lock)?\.json$/);
      const botCambia = depsCambian || toca(/^server\.js$/) || toca(/^lib\//);
      const panelCambia = depsCambian || toca(/^panel\//) || toca(/^lib\//);
      paso(`${cambios.length} archivo(s) distinto(s)`);

      // 1. Bajar los cambios
      paso(plan.ramaDestino ? `Cambiando a la rama ${plan.ramaDestino}…` : 'Descargando cambios…');
      const mv = plan.ramaDestino
        ? await git(['checkout', '-B', plan.ramaDestino, plan.refDestino])
        : await git(['merge', '--ff-only', plan.nuevo]);
      if (!mv.ok) return await fallar(`No se pudieron aplicar los cambios: ${mv.error}`);
      paso('Cambios aplicados', 'ok');

      // 2. Dependencias
      if (depsCambian) {
        paso('Instalando dependencias (puede tardar unos minutos)…');
        ctx.depsInstaladas = true;
        const d = await instalarDeps();
        if (!d.ok) return await fallar(`Falló la instalación de dependencias: ${d.error.split('\n').slice(-3).join(' ')}`);
        paso('Dependencias instaladas', 'ok');
      }

      // 3. Verificar el codigo nuevo antes de reiniciar nada
      paso('Verificando el código nuevo…');
      const js = cambios.filter((f) => /\.(c|m)?js$/.test(f) && fs.existsSync(path.join(repoDir, f)));
      for (const f of js) {
        const c = await correr(nodeBin, ['--check', f], { cwd: repoDir, timeout: 15000 });
        if (!c.ok) return await fallar(`Error de sintaxis en ${f}: ${c.error.split('\n').slice(0, 4).join(' ')}`);
      }
      if (toca(/^package\.json$/)) {
        try { JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8')); } catch (err) { return await fallar(`package.json inválido: ${err.message}`); }
      }
      if (fs.existsSync(path.join(repoDir, 'panel', 'server.js'))) {
        const humo = await correr(nodeBin, ['-e', "require('./panel/server.js'); require('./lib/programador'); require('./lib/config');"], { cwd: repoDir, timeout: 30000 });
        if (!humo.ok) return await fallar(`El panel nuevo no carga: ${humo.error.split('\n').slice(0, 4).join(' ')}`);
      }
      paso('Código verificado', 'ok');

      // 4. Reiniciar el bot si cambio algo suyo
      if (botCambia) {
        paso('Reiniciando el bot…');
        ctx.botReiniciado = true;
        const rb = await reiniciarBot();
        if (!rb.ok) return await fallar(`No se pudo reiniciar el bot: ${rb.error || 'sin detalle'}`);
        if (!await esperarBot()) return await fallar('El bot no volvió a conectarse con la versión nueva');
        paso('El bot se reinició y está conectado', 'ok');
      } else {
        paso('El bot no necesita reiniciarse');
      }

      if (toca(/^instalar-panel\.sh$/)) advertencias.push('Cambió instalar-panel.sh: vuelve a ejecutarlo en la máquina para aplicar cambios del servicio.');
      if (toca(/^\.env\.example$/)) advertencias.push('Cambió .env.example: revisa si hay variables nuevas que agregar a tu .env.');

      guardado.ultimo = { ok: true, origen: plan.origen, desde: corto(plan.viejo), hasta: corto(plan.nuevo), rama: plan.ramaDestino || plan.ramaVieja, inicio, fin: ahora(), reinicioBot: botCambia, reinicioPanel: panelCambia, advertencias };
      delete guardado.fallidos[plan.nuevo];
      persistir();
      paso(`Listo: ahora corre ${corto(plan.nuevo)}`, 'ok');

      // 5. El panel se reinicia al final (systemd lo vuelve a levantar)
      if (panelCambia) {
        paso('Reiniciando el panel para cargar la versión nueva…');
        setTimeout(() => { try { reiniciarPanel(); } catch (err) { console.error(err.message); } }, retardoPanelMs);
      }
    } catch (err) {
      await fallar(`Error inesperado: ${err.message}`);
    }
  }

  /**
   * Aplica lo pendiente de la rama actual. Devuelve enseguida { ok } y sigue trabajando
   * en segundo plano (el avance se ve en estado().pasos; `esperar()` espera el final).
   */
  async function aplicar({ forzar = false, origen = 'manual' } = {}) {
    if (enCurso) return { ok: false, error: 'Ya hay una actualización en curso' };
    enCurso = true;
    const rechazar = (error, codigo) => { enCurso = false; return { ok: false, error, codigo }; };
    try {
      const f = await traer();
      if (!f.ok) return rechazar(`No se pudo consultar GitHub: ${f.error}`, 'red');
      const i = await info();
      actualizarResumen(i);
      if (i.error) return rechazar(i.error, 'git');
      if (!i.upstream || !i.remoto) return rechazar('La rama actual no sigue ninguna rama de GitHub', 'sin-rama');
      if (i.sucio) return rechazar(`Hay cambios locales sin guardar en la máquina (${i.archivosSucios.join(', ')}). Descártalos o súbelos antes de actualizar.`, 'sucio');
      if (i.adelantados > 0) return rechazar(`La máquina tiene ${i.adelantados} cambio(s) propio(s) que no están en GitHub: no se puede actualizar sin pisarlos.`, 'divergente');
      if (i.totalPendientes === 0) return rechazar('Ya está al día', 'al-dia');
      if (origen === 'auto' && guardado.fallidos[i.remoto.sha]) return rechazar('Esa versión ya falló antes; se espera una corrección', 'fallida');
      if (!forzar && await imprimiendo()) return rechazar('La impresora está imprimiendo. Espera a que termine o fuerza la actualización.', 'imprimiendo');

      pasos = [];
      const plan = { origen, viejo: i.local.sha, nuevo: i.remoto.sha, ramaVieja: i.rama, ramaDestino: null, refDestino: i.upstream };
      trabajo = ejecutar(plan).finally(() => { enCurso = false; refrescarResumen(); });
      return { ok: true, desde: i.local.corto, hasta: i.remoto.corto, commits: i.totalPendientes };
    } catch (err) {
      enCurso = false;
      return { ok: false, error: err.message };
    }
  }

  /** Cambia el repositorio de la maquina a otra rama de GitHub (con las mismas verificaciones y marcha atras). */
  async function cambiarRama(rama, { forzar = false } = {}) {
    if (typeof rama !== 'string' || !RE_RAMA.test(rama) || rama.includes('..')) return { ok: false, error: 'Nombre de rama inválido' };
    if (enCurso) return { ok: false, error: 'Ya hay una actualización en curso' };
    enCurso = true;
    const rechazar = (error, codigo) => { enCurso = false; return { ok: false, error, codigo }; };
    try {
      const f = await traer();
      if (!f.ok) return rechazar(`No se pudo consultar GitHub: ${f.error}`, 'red');
      const i = await info();
      if (i.error) return rechazar(i.error, 'git');
      if (!i.ramas.includes(rama)) return rechazar(`La rama ${rama} no existe en GitHub`, 'no-existe');
      if (rama === i.rama) return rechazar('Ya estás en esa rama', 'misma');
      if (i.sucio) return rechazar(`Hay cambios locales sin guardar (${i.archivosSucios.join(', ')}).`, 'sucio');
      if (i.adelantados > 0) return rechazar(`La rama actual tiene ${i.adelantados} cambio(s) que no están en GitHub; se perderían de vista.`, 'divergente');
      const local = await git(['rev-parse', '--verify', '-q', `refs/heads/${rama}`]);
      if (local.ok) {
        const extra = await git(['rev-list', '--count', `origin/${rama}..${rama}`]);
        if (extra.ok && Number(extra.salida) > 0) return rechazar(`La rama local ${rama} tiene cambios que no están en GitHub.`, 'divergente');
      }
      if (!forzar && await imprimiendo()) return rechazar('La impresora está imprimiendo. Espera a que termine o fuerza el cambio.', 'imprimiendo');
      const destino = await git(['rev-parse', `origin/${rama}`]);
      if (!destino.ok) return rechazar('No se pudo leer la rama en GitHub', 'git');

      pasos = [];
      const plan = { origen: 'rama', viejo: i.local.sha, nuevo: destino.salida, ramaVieja: i.rama, ramaDestino: rama, refDestino: `origin/${rama}` };
      trabajo = ejecutar(plan).finally(() => { enCurso = false; refrescarResumen(); });
      return { ok: true, desde: i.local.corto, hasta: corto(destino.salida), rama };
    } catch (err) {
      enCurso = false;
      return { ok: false, error: err.message };
    }
  }

  async function refrescarResumen() {
    try { actualizarResumen(await info(), resumenCache.error); } catch { /* sin datos */ }
  }

  // ── Modo automatico (a la hora configurada, de madrugada) ──────
  async function tick() {
    if (enCurso) return;
    const cfg = (getConfig() || {}).actualizacion;
    if (!cfg || !cfg.auto) return;
    const t = ahora();
    const programada = proximaDiaria(cfg.hora, t - VENTANA_AUTO_MS);
    if (programada === null || programada > t) return;
    const clave = String(programada);
    if (guardado.autoProcesado === clave) return;
    if (t - ultimoIntentoAuto < 5 * 60 * 1000 && ultimoIntentoAuto !== 0) return; // sin red: no insistir cada minuto
    ultimoIntentoAuto = t;

    const f = await traer();
    if (!f.ok) return; // se reintenta mas tarde, dentro de la ventana
    const i = await info();
    actualizarResumen(i);
    const marcar = () => { guardado.autoProcesado = clave; persistir(); };
    if (!i.upstream || !i.remoto || i.totalPendientes === 0) return marcar();
    if (guardado.fallidos[i.remoto.sha]) return marcar();
    if (i.sucio || i.adelantados > 0) {
      guardado.ultimo = { ok: false, origen: 'auto', desde: i.local && i.local.corto, hasta: i.remoto.corto, rama: i.rama, inicio: t, fin: t, omitido: true, motivo: i.sucio ? 'Hay cambios locales sin guardar en la máquina' : 'La máquina tiene cambios propios que no están en GitHub', advertencias: [] };
      return marcar();
    }
    if (await imprimiendo()) return; // reintenta cuando termine, dentro de la ventana
    marcar();
    await aplicar({ origen: 'auto' });
  }

  function iniciar({ revisarCadaMs = 30 * 60 * 1000, tickCadaMs = 60 * 1000 } = {}) {
    const t1 = setTimeout(() => { buscar().catch(() => {}); }, 5000);
    const t2 = setInterval(() => { buscar().catch(() => {}); }, revisarCadaMs);
    const t3 = setInterval(() => { tick().catch((err) => console.error('Actualizador:', err.message)); }, tickCadaMs);
    for (const t of [t1, t2, t3]) if (t.unref) t.unref();
  }

  return {
    estado, resumen, buscar, aplicar, cambiarRama, tick, iniciar,
    esperar: () => trabajo,
    enCurso: () => enCurso,
    _guardado: () => guardado,
  };
}

module.exports = { crearActualizador, RE_RAMA };

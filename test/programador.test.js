// Los console.log del codigo bajo prueba se mandan a stderr: en stdout se mezclan con los mensajes
// internos del ejecutor de pruebas de Node y, a veces, lo corrompen ("Unable to deserialize cloned data").
console.log = (...a) => console.error(...a);

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { crearProgramador } = require('../lib/programador');
const { validar } = require('../lib/config');
const { partesLocales } = require('../lib/tiempo');

const utc = (s) => Date.parse(s);
const cfgBase = () => validar({}).config;

function montar(inicioMs, { cfg = cfgBase(), falla = () => false, dataDir } = {}) {
  const reloj = { t: inicioMs };
  const enviados = [];
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'prog-'));
  const prog = crearProgramador({
    getConfig: () => cfg,
    ahora: () => reloj.t,
    dataDir: dir,
    enviar: async (payload) => {
      if (falla(reloj.t)) throw new Error('Discord caído');
      enviados.push({ en: reloj.t, payload });
    },
  });
  return { prog, reloj, enviados, dir, cfg };
}

async function avanzar(m, hastaMs, paso = 20000) {
  while (m.reloj.t <= hastaMs) {
    await m.prog.tick();
    m.reloj.t += paso;
  }
}

test('sábado en verano: 3 avisos exactos (20, 10 y 5 min) y ninguno repetido', async () => {
  // Sábado 2 ene 2027 20:00 hora Chile (23:00 UTC); boss 21:30 = 00:30 UTC del domingo
  const m = montar(utc('2027-01-02T23:00:00Z'));
  await avanzar(m, utc('2027-01-03T00:45:00Z'));
  const avisos = m.enviados.filter((e) => e.payload.embeds);
  assert.equal(avisos.length, 3);
  const horas = avisos.map((e) => new Date(e.en).toISOString().slice(11, 16));
  assert.deepEqual(horas, ['00:10', '00:20', '00:25']);
  for (const e of avisos) {
    assert.equal(e.payload.content, '<@&890402384923197461>');
    assert.deepEqual(e.payload.allowedMentions, { parse: [], roles: ['890402384923197461'] });
    assert.match(e.payload.embeds[0].description, /<t:\d+:R>/);
  }
  assert.match(avisos[0].payload.embeds[0].description, /20 minutos/);
});

test('sábado en invierno: los avisos salen a la hora local correcta (UTC-4)', async () => {
  // Sábado 4 jul 2026 20:00 hora Chile (UTC-4) = 00:00 UTC del domingo; boss 21:30 = 01:30 UTC
  const m = montar(utc('2026-07-05T00:00:00Z'));
  await avanzar(m, utc('2026-07-05T01:45:00Z'));
  const horasLocales = m.enviados.map((e) => {
    const p = partesLocales(e.en);
    return `${p.weekday} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  });
  assert.deepEqual(horasLocales, ['6 21:10', '6 21:20', '6 21:25']);
});

test('recordatorio: viernes 20:00 hora Chile, una sola vez, mencionando solo al rol', async () => {
  // Viernes 1 ene 2027 19:50 hora Chile = 22:50 UTC
  const m = montar(utc('2027-01-01T22:50:00Z'));
  await avanzar(m, utc('2027-01-01T23:20:00Z'));
  assert.equal(m.enviados.length, 1);
  const e = m.enviados[0];
  assert.equal(new Date(e.en).toISOString().slice(11, 16), '23:00');
  assert.equal(e.payload.content, '<@&890402384923197461>');
  assert.ok(!JSON.stringify(e.payload).includes('@everyone'));
  assert.match(e.payload.embeds[0].title, /Sábado/);
});

test('no envía nada fuera de horario', async () => {
  const m = montar(utc('2027-01-05T15:00:00Z')); // martes
  await avanzar(m, utc('2027-01-06T15:00:00Z'));
  assert.equal(m.enviados.length, 0);
});

test('si el bot se reinicia a mitad de la ventana no repite el aviso', async () => {
  const m1 = montar(utc('2027-01-03T00:09:50Z'));
  await avanzar(m1, utc('2027-01-03T00:10:30Z'));
  assert.equal(m1.enviados.length, 1);
  const m2 = montar(utc('2027-01-03T00:10:40Z'), { dataDir: m1.dir }); // "proceso nuevo", mismo disco
  await avanzar(m2, utc('2027-01-03T00:11:30Z'));
  assert.equal(m2.enviados.length, 0);
});

test('si Discord falla, reintenta dentro de la ventana y luego no insiste', async () => {
  let intentos = 0;
  const m = montar(utc('2027-01-03T00:09:50Z'), { falla: () => ++intentos <= 2 });
  await avanzar(m, utc('2027-01-03T00:14:00Z'));
  assert.equal(m.enviados.filter((e) => /20 minutos/.test(e.payload.embeds[0].description)).length, 1);
  assert.ok(intentos >= 3);
  assert.equal(m.prog.ultimo().ok, true);
});

test('si Discord queda caído toda la ventana, no hay envíos tardíos', async () => {
  const m = montar(utc('2027-01-03T00:09:50Z'), { falla: (t) => t < utc('2027-01-03T00:13:00Z') });
  await avanzar(m, utc('2027-01-03T00:19:00Z'));
  // el aviso de 20 min venció a las 00:12 (ventana de 2 min) y no se manda a las 00:13
  assert.equal(m.enviados.filter((e) => /20 minutos/.test(e.payload.embeds[0].description)).length, 0);
});

test('los cambios de configuración se aplican en caliente', async () => {
  const cfg = cfgBase();
  const m = montar(utc('2027-01-05T22:50:00Z'), { cfg }); // martes 19:50 Chile
  cfg.recordatorio.dia = 2; // martes
  cfg.recordatorio.hora = '20:00';
  await avanzar(m, utc('2027-01-05T23:20:00Z'));
  assert.equal(m.enviados.length, 1);
});

test('avisos y recordatorio desactivados no se envían', async () => {
  const cfg = cfgBase();
  cfg.boss.activo = false;
  cfg.recordatorio.activo = false;
  const m = montar(utc('2027-01-01T22:50:00Z'), { cfg });
  await avanzar(m, utc('2027-01-03T01:00:00Z'), 60000);
  assert.equal(m.enviados.length, 0);
});

test('proximos(): boss, recordatorio y avisos con su hora de disparo', () => {
  const m = montar(utc('2027-01-05T15:00:00Z'));
  const p = m.prog.proximos();
  assert.equal(p.bossMs, utc('2027-01-10T00:30:00Z'));
  assert.equal(p.recordatorioMs, utc('2027-01-08T23:00:00Z'));
  assert.deepEqual(p.avisos.map((a) => a.minutos), [20, 10, 5]);
  assert.equal(p.avisos[0].disparo, utc('2027-01-10T00:10:00Z'));
});

test('envío manual: personalizado solo puede mencionar al rol del gremio', async () => {
  const m = montar(utc('2027-01-05T15:00:00Z'));
  await m.prog.enviarManual('personalizado', { texto: 'hola @everyone', mencionarRol: false });
  assert.deepEqual(m.enviados[0].payload.allowedMentions, { parse: [] });
  await m.prog.enviarManual('personalizado', { texto: 'hola', mencionarRol: true });
  assert.deepEqual(m.enviados[1].payload.allowedMentions, { parse: [], roles: ['890402384923197461'] });
  await assert.rejects(() => m.prog.enviarManual('otro'));
});

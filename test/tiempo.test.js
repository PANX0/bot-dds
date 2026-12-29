const test = require('node:test');
const assert = require('node:assert/strict');
const { partesLocales, localAUtc, proximaOcurrencia } = require('../lib/tiempo');

const utc = (s) => Date.parse(s);

test('localAUtc: verano (UTC-3) e invierno (UTC-4) en Chile', () => {
  // 20 dic 2026: horario de verano => 21:30 locales = 00:30 UTC del día siguiente
  assert.equal(localAUtc({ year: 2026, month: 12, day: 19, hour: 21, minute: 30 }), utc('2026-12-20T00:30:00Z'));
  // 20 jun 2026: horario de invierno => 21:30 locales = 01:30 UTC del día siguiente
  assert.equal(localAUtc({ year: 2026, month: 6, day: 20, hour: 21, minute: 30 }), utc('2026-06-21T01:30:00Z'));
});

test('proximaOcurrencia: sábado 21:30 en verano', () => {
  // Lunes 28 dic 2026 12:00 hora Chile (15:00 UTC)
  const t = proximaOcurrencia(6, '21:30', utc('2026-12-28T15:00:00Z'));
  const p = partesLocales(t);
  assert.deepEqual([p.weekday, p.hour, p.minute], [6, 21, 30]);
  assert.equal(t, utc('2027-01-03T00:30:00Z')); // sábado 2 ene 21:30 CLST
});

test('proximaOcurrencia: sábado 21:30 en invierno cae a otra hora UTC (el código viejo fallaba aquí)', () => {
  const t = proximaOcurrencia(6, '21:30', utc('2026-07-01T15:00:00Z'));
  const p = partesLocales(t);
  assert.deepEqual([p.weekday, p.hour, p.minute], [6, 21, 30]);
  assert.equal(t, utc('2026-07-05T01:30:00Z')); // sábado 4 jul 21:30 CLT (UTC-4)
});

test('proximaOcurrencia: si hoy ya pasó la hora, salta a la semana siguiente', () => {
  // Sábado 2 ene 2027 22:00 hora Chile = 01:00 UTC del domingo 3
  const t = proximaOcurrencia(6, '21:30', utc('2027-01-03T01:00:00Z'));
  assert.equal(t, utc('2027-01-10T00:30:00Z'));
});

test('proximaOcurrencia: es estrictamente posterior al instante dado', () => {
  const justo = utc('2027-01-03T00:30:00Z');
  assert.equal(proximaOcurrencia(6, '21:30', justo), utc('2027-01-10T00:30:00Z'));
  assert.equal(proximaOcurrencia(6, '21:30', justo - 1), justo);
});

test('proximaOcurrencia: cambio de hora (primer sábado de abril 2026 y septiembre 2026) mantiene la hora local', () => {
  for (const desde of ['2026-03-25T12:00:00Z', '2026-04-01T12:00:00Z', '2026-08-30T12:00:00Z', '2026-09-05T12:00:00Z']) {
    for (let i = 0, d = Date.parse(desde); i < 3; i++) {
      const t = proximaOcurrencia(6, '21:30', d);
      const p = partesLocales(t);
      assert.deepEqual([p.weekday, p.hour, p.minute], [6, 21, 30], `falló desde ${desde}`);
      d = t;
    }
  }
});

test('hora inválida lanza error', () => {
  assert.throws(() => proximaOcurrencia(6, '25:00', Date.now()));
});

test('proximaDiaria: la proxima vez que es una hora, cualquier dia (con horario de verano e invierno)', () => {
  const { proximaDiaria, partesLocales } = require('../lib/tiempo');
  // 04:30 en Chile (verano, UTC-3): lo siguiente a las 04:00 es manana
  const manana = proximaDiaria('04:00', Date.parse('2026-12-29T07:30:00Z'));
  assert.deepEqual([partesLocales(manana).day, partesLocales(manana).hour, partesLocales(manana).minute], [30, 4, 0]);
  // 02:00 en Chile: lo siguiente es hoy mismo
  const hoy = proximaDiaria('04:00', Date.parse('2026-12-29T05:00:00Z'));
  assert.equal(partesLocales(hoy).day, 29);
  // en invierno (UTC-4) tambien cae a las 04:00 de Chile
  const inv = proximaDiaria('04:00', Date.parse('2026-07-10T00:00:00Z'));
  assert.equal(partesLocales(inv).hour, 4);
  assert.equal(inv, Date.parse('2026-07-10T08:00:00Z'));
});

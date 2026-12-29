const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));
const config = require('../lib/config');

test('sin archivo: usa los valores por defecto', () => {
  const c = config.cargar();
  assert.equal(c.boss.dia, 6);
  assert.equal(c.boss.hora, '21:30');
  assert.deepEqual(c.boss.avisosMinutos, [20, 10, 5]);
  assert.equal(c.recordatorio.dia, 5);
});

test('validar: acepta lo válido y normaliza los minutos (únicos y de mayor a menor)', () => {
  const r = config.validar({ boss: { avisosMinutos: [5, 20, 10, 10] } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.config.boss.avisosMinutos, [20, 10, 5]);
});

test('validar: rechaza datos inválidos con mensajes claros', () => {
  const r = config.validar({
    canalId: 'abc',
    boss: { dia: 9, hora: '25:61', avisosMinutos: [0, 'x'] },
    recordatorio: { activo: 'si' },
    mensajes: { aviso: { titulo: '', color: 'rojo' } },
  });
  assert.equal(r.ok, false);
  const t = r.errores.join(' | ');
  for (const esperado of ['canalId', 'boss.dia', 'boss.hora', 'boss.avisosMinutos', 'recordatorio.activo', 'titulo', 'color']) {
    assert.ok(t.includes(esperado), `falta el error de ${esperado}: ${t}`);
  }
});

test('validar: ignora claves desconocidas (no se cuelan al archivo)', () => {
  const r = config.validar({ hack: 1, boss: { extra: true } });
  assert.equal(r.ok, true);
  assert.equal('hack' in r.config, false);
  assert.equal('extra' in r.config.boss, false);
});

test('guardar y cargar: ida y vuelta, y recarga al cambiar el archivo', () => {
  const r = config.guardar({ boss: { hora: '22:00', avisosMinutos: [30, 15] }, recordatorio: { dia: 4 } });
  assert.equal(r.ok, true);
  const c = config.cargar();
  assert.equal(c.boss.hora, '22:00');
  assert.deepEqual(c.boss.avisosMinutos, [30, 15]);
  assert.equal(c.recordatorio.dia, 4);
  assert.equal(fs.statSync(config.ARCHIVO()).mode & 0o777, 0o600);

  // editado "a mano" por otro proceso
  const crudo = JSON.parse(fs.readFileSync(config.ARCHIVO(), 'utf8'));
  crudo.boss.hora = '23:15';
  fs.writeFileSync(config.ARCHIVO(), JSON.stringify(crudo));
  const futuro = new Date(Date.now() + 5000);
  fs.utimesSync(config.ARCHIVO(), futuro, futuro);
  assert.equal(config.cargar().boss.hora, '23:15');
});

test('guardar: no escribe nada si hay errores', () => {
  const antes = fs.readFileSync(config.ARCHIVO(), 'utf8');
  const r = config.guardar({ boss: { hora: 'mal' } });
  assert.equal(r.ok, false);
  assert.equal(fs.readFileSync(config.ARCHIVO(), 'utf8'), antes);
});

test('archivo corrupto: se conserva la configuración anterior', () => {
  const buena = config.cargar();
  fs.writeFileSync(config.ARCHIVO(), '{ esto no es json');
  const futuro = new Date(Date.now() + 10000);
  fs.utimesSync(config.ARCHIVO(), futuro, futuro);
  assert.deepEqual(config.cargar(), buena);
});

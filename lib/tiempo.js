// Utilidades de hora para la zona de Chile, respetando el horario de verano.
// (El codigo anterior fijaba UTC-3, que solo es correcto en verano; en invierno Chile es UTC-4.)

const ZONA = 'America/Santiago';

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DIAS_CORTOS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Fecha y hora "de pared" en la zona indicada para un instante dado (ms). */
function partesLocales(ms, zona = ZONA) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    hourCycle: 'h23',
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const p = {};
  for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return {
    year: +p.year,
    month: +p.month,
    day: +p.day,
    hour: +p.hour,
    minute: +p.minute,
    second: +p.second,
    weekday: DIAS_CORTOS[p.weekday],
  };
}

/** Diferencia (hora local - UTC) en ms para un instante dado. */
function desfaseMs(ms, zona = ZONA) {
  const p = partesLocales(ms, zona);
  const comoUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return comoUtc - Math.floor(ms / 1000) * 1000;
}

/** Convierte una hora de pared en la zona (año, mes, día, hora, minuto) al instante UTC en ms. */
function localAUtc({ year, month, day, hour, minute }, zona = ZONA) {
  const base = Date.UTC(year, month - 1, day, hour, minute);
  const primero = base - desfaseMs(base, zona);
  return base - desfaseMs(primero, zona);
}

/**
 * Primer instante (ms) posterior a `desdeMs` en que, en la zona dada,
 * es `diaSemana` (0=domingo ... 6=sábado) a la hora `hhmm` ("HH:MM").
 */
function proximaOcurrencia(diaSemana, hhmm, desdeMs, zona = ZONA) {
  if (!RE_HORA.test(hhmm)) throw new Error(`Hora inválida: ${hhmm}`);
  const [hour, minute] = hhmm.split(':').map(Number);
  const hoy = partesLocales(desdeMs, zona);
  for (let k = 0; k <= 7; k++) {
    const f = new Date(Date.UTC(hoy.year, hoy.month - 1, hoy.day + k));
    if (f.getUTCDay() !== diaSemana) continue;
    const t = localAUtc(
      { year: f.getUTCFullYear(), month: f.getUTCMonth() + 1, day: f.getUTCDate(), hour, minute },
      zona,
    );
    if (t > desdeMs) return t;
  }
  return null;
}

/** Primer instante (ms) posterior a `desdeMs` en que es `hhmm` en la zona dada, cualquier día. */
function proximaDiaria(hhmm, desdeMs, zona = ZONA) {
  let mejor = null;
  for (let d = 0; d <= 6; d++) {
    const t = proximaOcurrencia(d, hhmm, desdeMs, zona);
    if (t !== null && (mejor === null || t < mejor)) mejor = t;
  }
  return mejor;
}

/** Segundos Unix (para las marcas de tiempo de Discord). */
const segundos = (ms) => Math.floor(ms / 1000);

module.exports = { ZONA, DIAS, RE_HORA, partesLocales, localAUtc, proximaOcurrencia, proximaDiaria, segundos };

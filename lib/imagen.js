// Reconoce el tipo real de una imagen por sus primeros bytes (no por lo que diga el navegador).

const TIPOS = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};
const MIME_PERMITIDOS = Object.values(TIPOS);
const MAX_BYTES = 8 * 1024 * 1024;

/** Devuelve 'png' | 'jpg' | 'gif' | 'webp' o null si no es una imagen admitida. */
function tipoDeImagen(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  const cab = buf.subarray(0, 6).toString('latin1');
  if (cab === 'GIF87a' || cab === 'GIF89a') return 'gif';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

module.exports = { TIPOS, MIME_PERMITIDOS, MAX_BYTES, tipoDeImagen };

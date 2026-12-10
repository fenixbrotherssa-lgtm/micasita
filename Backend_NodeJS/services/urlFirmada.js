// ==========================================================
// v4.9.0 (de AMETRA Advanced) — URLs FIRMADAS TEMPORALES para archivos clínicos privados
// Un <img>, un enlace de descarga o la ventana de impresión no pueden enviar el token de sesión;
// por eso el listado (que sí exige sesión y permiso) entrega cada archivo con una firma HMAC-SHA256
// que caduca. Sin firma válida el archivo no se entrega (LOPDP).
// ==========================================================
const crypto = require('crypto');
const SECRETO = process.env.URL_FIRMA_SECRET || process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const VIGENCIA_S = 2 * 60 * 60;   // 2 horas

const firmar = (recurso, exp) => crypto.createHmac('sha256', SECRETO).update(`${recurso}|${exp}`).digest('hex').slice(0, 40);

// recurso: p. ej. "clinico/PAC-1-....jpg"  →  "/api/archivos/clinico/PAC-1-....jpg?exp=...&f=..."
function url(recurso, vigenciaS) {
    const exp = Math.floor(Date.now() / 1000) + (vigenciaS || VIGENCIA_S);
    return `/api/archivos/${recurso.split('/').map(encodeURIComponent).join('/')}?exp=${exp}&f=${firmar(recurso, exp)}`;
}

function valida(recurso, exp, f) {
    const e = parseInt(exp, 10);
    if (!e || e < Math.floor(Date.now() / 1000) || typeof f !== 'string' || f.length !== 40) return false;
    const esperado = firmar(recurso, e);
    return crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(f));
}

module.exports = { url, valida };

// AMETRA OS v4.9.1 (desde AMETRA Advanced): notificaciones Web Push para la app móvil PWA (/app).
// Estándar del navegador (VAPID + cifrado aes128gcm, librería web-push): funciona en Android
// (Chrome/Edge/Firefox/Samsung), en iPhone/iPad con iOS 16.4+ cuando la app está agregada a la
// pantalla de inicio, y en PC. NO usa Firebase.
// Las claves VAPID se generan en el primer uso y quedan en la base de ESTA instalación
// (Push_Web_Config): cada clínica tiene las suyas y no viajan en el instalador.
const crypto = require('crypto');
const webpush = require('web-push');
const { getConnection, sql } = require('../config/db');

// Caché por BASE: en el SaaS cada clínica tiene su base y sus propias claves (en on-premise hay una sola).
const clavesCache = new Map();

async function obtenerClaves() {
    const pool = await getConnection();
    const base = (pool && pool.config && pool.config.database) || '_';
    if (clavesCache.has(base)) return clavesCache.get(base);
    const r = await pool.request().query("SELECT Clave, Valor FROM Push_Web_Config WHERE Clave IN ('VAPID_PUBLICA','VAPID_PRIVADA')");
    const m = Object.fromEntries(r.recordset.map(x => [x.Clave, x.Valor]));
    if (m.VAPID_PUBLICA && m.VAPID_PRIVADA) {
        const claves = { publica: m.VAPID_PUBLICA, privada: m.VAPID_PRIVADA };
        clavesCache.set(base, claves);
        return claves;
    }
    const nuevas = webpush.generateVAPIDKeys();
    // Si dos peticiones llegan a la vez, solo una inserta; la otra relee lo guardado.
    await pool.request()
        .input('pub', sql.NVarChar, nuevas.publicKey)
        .input('priv', sql.NVarChar, nuevas.privateKey)
        .query(`IF NOT EXISTS (SELECT 1 FROM Push_Web_Config WITH (UPDLOCK, HOLDLOCK) WHERE Clave = 'VAPID_PUBLICA')
                BEGIN
                    INSERT INTO Push_Web_Config (Clave, Valor) VALUES ('VAPID_PUBLICA', @pub);
                    INSERT INTO Push_Web_Config (Clave, Valor) VALUES ('VAPID_PRIVADA', @priv);
                END`);
    return obtenerClaves();
}

const hashEndpoint = (e) => crypto.createHash('sha256').update(String(e)).digest('hex');

function plataformaDe(ua = '') {
    if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    if (/Windows|Macintosh|Linux/i.test(ua)) return 'escritorio';
    return 'web';
}

// Valida que el endpoint sea de un servicio push real (https) — nunca una dirección interna:
// el servidor hace una petición saliente a esa URL al enviar.
function endpointValido(endpoint) {
    try {
        const u = new URL(endpoint);
        if (u.protocol !== 'https:') return false;
        const h = u.hostname.toLowerCase();
        if (h === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return false;
        return true;
    } catch (_) { return false; }
}

async function suscribir(idUsuario, suscripcion, userAgent) {
    const endpoint = suscripcion && suscripcion.endpoint;
    const p256dh = suscripcion && suscripcion.keys && suscripcion.keys.p256dh;
    const auth = suscripcion && suscripcion.keys && suscripcion.keys.auth;
    if (!endpoint || !p256dh || !auth) { const e = new Error('Suscripción incompleta.'); e.status = 400; throw e; }
    if (!endpointValido(endpoint) || endpoint.length > 1000 || p256dh.length > 200 || auth.length > 100) {
        const e = new Error('Suscripción no válida.'); e.status = 400; throw e;
    }
    const pool = await getConnection();
    const ua = String(userAgent || '').slice(0, 300);
    // Un mismo navegador (endpoint) pertenece al ÚLTIMO usuario que inició sesión en él.
    await pool.request()
        .input('u', sql.Int, idUsuario)
        .input('e', sql.NVarChar, endpoint)
        .input('h', sql.Char(64), hashEndpoint(endpoint))
        .input('p', sql.VarChar, p256dh)
        .input('a', sql.VarChar, auth)
        .input('pl', sql.VarChar, plataformaDe(ua))
        .input('ua', sql.NVarChar, ua)
        .query(`MERGE Push_Web_Suscripciones WITH (HOLDLOCK) AS T
                USING (SELECT @h AS Endpoint_Hash) AS S ON T.Endpoint_Hash = S.Endpoint_Hash
                WHEN MATCHED THEN UPDATE SET ID_Usuario = @u, Endpoint = @e, P256dh = @p, Auth = @a, Plataforma = @pl,
                     User_Agent = @ua, Activo = 1, Fecha_Registro = GETDATE(), Ultimo_Error = NULL
                WHEN NOT MATCHED THEN INSERT (ID_Usuario, Endpoint, Endpoint_Hash, P256dh, Auth, Plataforma, User_Agent)
                     VALUES (@u, @e, @h, @p, @a, @pl, @ua);`);
    return { plataforma: plataformaDe(ua) };
}

async function eliminar(idUsuario, endpoint) {
    if (!endpoint) return;
    const pool = await getConnection();
    await pool.request()
        .input('u', sql.Int, idUsuario)
        .input('h', sql.Char(64), hashEndpoint(endpoint))
        .query('UPDATE Push_Web_Suscripciones SET Activo = 0 WHERE Endpoint_Hash = @h AND ID_Usuario = @u');
}

// payload: { title, body, data } — el mismo formato que usa pushService (FCM).
async function enviarAUsuario(idUsuario, { title, body, data = {} }) {
    const pool = await getConnection();
    const r = await pool.request().input('u', sql.Int, idUsuario)
        .query('SELECT ID_Suscripcion, Endpoint, P256dh, Auth FROM Push_Web_Suscripciones WHERE ID_Usuario = @u AND Activo = 1');
    if (!r.recordset.length) return { enviados: 0, fallidos: 0 };

    const claves = await obtenerClaves();
    const opciones = {
        vapidDetails: { subject: process.env.VAPID_SUBJECT || 'https://casrodsoft.com', publicKey: claves.publica, privateKey: claves.privada },
        TTL: 60 * 60 * 12,           // si el celular está apagado, el aviso espera hasta 12 h
        urgency: 'high',
        timeout: 10000
    };
    const contenido = JSON.stringify({
        title: String(title || 'AMETRA OS').slice(0, 120),
        body: String(body || '').slice(0, 400),
        data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)]))
    });

    let enviados = 0, fallidos = 0;
    await Promise.all(r.recordset.map(async (s) => {
        try {
            await webpush.sendNotification({ endpoint: s.Endpoint, keys: { p256dh: s.P256dh, auth: s.Auth } }, contenido, opciones);
            enviados++;
            await pool.request().input('id', sql.Int, s.ID_Suscripcion)
                .query('UPDATE Push_Web_Suscripciones SET Ultimo_Envio = GETDATE(), Ultimo_Error = NULL WHERE ID_Suscripcion = @id');
        } catch (e) {
            fallidos++;
            // 404/410 = el navegador anuló la suscripción (app desinstalada, permiso retirado)
            const baja = e && (e.statusCode === 404 || e.statusCode === 410);
            await pool.request().input('id', sql.Int, s.ID_Suscripcion)
                .input('err', sql.NVarChar, String((e && (e.statusCode ? e.statusCode + ' ' : '') + (e.body || e.message)) || 'error').slice(0, 300))
                .input('baja', sql.Bit, baja ? 1 : 0)
                .query('UPDATE Push_Web_Suscripciones SET Ultimo_Error = @err, Activo = CASE WHEN @baja = 1 THEN 0 ELSE Activo END WHERE ID_Suscripcion = @id')
                .catch(() => {});
        }
    }));
    return { enviados, fallidos };
}

module.exports = { obtenerClaves, suscribir, eliminar, enviarAUsuario };

// Envío de notificaciones push (FCM) — mismo estilo de helper exportado que
// whatsappService.js (enviarMensaje). Un usuario puede tener varios dispositivos
// (celular + tablet), así que se envía a todos los tokens activos que tenga.
// v4.9.1: además de FCM (APK) envía Web Push a la app PWA (services/pushWeb.js).
// Firebase se carga recién al necesitarlo y, si falta o falla su credencial, el Web Push sigue funcionando.
const { getConnection, sql } = require('../config/db');
const pushWeb = require('./pushWeb');

let mensajeriaFCM = null;
function obtenerFCM() {
    if (mensajeriaFCM !== null) return mensajeriaFCM;
    try {
        require('../config/firebase');
        mensajeriaFCM = require('firebase-admin/messaging').getMessaging();
    } catch (e) {
        console.warn('[push] FCM no disponible (' + e.message + '); solo Web Push.');
        mensajeriaFCM = false;
    }
    return mensajeriaFCM;
}

const enviarPushAUsuario = async (id_usuario, payload) => {
    const [fcm, web] = await Promise.all([
        enviarFCM(id_usuario, payload).catch(e => { console.error('[push] FCM:', e.message); return { enviados: 0, fallidos: 0 }; }),
        pushWeb.enviarAUsuario(id_usuario, payload).catch(e => { console.error('[push] Web Push:', e.message); return { enviados: 0, fallidos: 0 }; })
    ]);
    return { enviados: (fcm.enviados || 0) + (web.enviados || 0), fallidos: (fcm.fallidos || 0) + (web.fallidos || 0) };
};

const enviarFCM = async (id_usuario, { title, body, data = {} }) => {
    const pool = await getConnection();
    const result = await pool.request()
        .input('id_usuario', sql.Int, id_usuario)
        .query(`SELECT Token_FCM FROM Dispositivos_Push WHERE ID_Usuario = @id_usuario AND Activo = 1`);

    const tokens = result.recordset.map(r => r.Token_FCM);
    if (!tokens.length) return { enviados: 0, fallidos: 0 };
    const mensajeria = obtenerFCM();
    if (!mensajeria) return { enviados: 0, fallidos: 0 };

    const mensaje = {
        notification: { title, body },
        data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
        tokens
    };

    const respuesta = await mensajeria.sendEachForMulticast(mensaje);

    // Tokens que ya no son válidos (app desinstalada, etc.) — se desactivan para no
    // reintentar contra ellos indefinidamente.
    const tokensInvalidos = [];
    respuesta.responses.forEach((r, i) => {
        if (!r.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(r.error?.code)) {
            tokensInvalidos.push(tokens[i]);
        }
    });
    if (tokensInvalidos.length) {
        const req = pool.request();
        const placeholders = tokensInvalidos.map((t, i) => {
            req.input(`t${i}`, sql.NVarChar, t);
            return `@t${i}`;
        });
        await req.query(`UPDATE Dispositivos_Push SET Activo = 0 WHERE Token_FCM IN (${placeholders.join(',')})`);
    }

    return { enviados: respuesta.successCount, fallidos: respuesta.failureCount };
};

const enviarPushAUsuarios = async (idsUsuarios, payload) => {
    const resultados = await Promise.all(idsUsuarios.map(id => enviarPushAUsuario(id, payload)));
    return resultados.reduce((acc, r) => ({
        enviados: acc.enviados + (r.enviados || 0),
        fallidos: acc.fallidos + (r.fallidos || 0)
    }), { enviados: 0, fallidos: 0 });
};

module.exports = { enviarPushAUsuario, enviarPushAUsuarios };

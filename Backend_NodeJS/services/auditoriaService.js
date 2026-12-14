// ==========================================================
// AMETRA-OS — AUDITORÍA DEL SISTEMA (trazabilidad)
// Registra quién hizo qué, sobre qué entidad, cuándo y desde dónde.
// Nunca interrumpe la operación principal: si falla, solo lo informa en consola.
// ==========================================================
const { getConnection, sql } = require('../config/db');

async function registrar(req, { accion, entidad, idEntidad = null, detalle = null }) {
    try {
        const u = (req && req.usuarioAuth) || {};
        const pool = await getConnection();
        await pool.request()
            .input('u', sql.Int, u.id_usuario || null)
            .input('c', sql.Int, u.id_clinica || null)
            .input('a', sql.NVarChar(60), String(accion).slice(0, 60))
            .input('e', sql.NVarChar(60), String(entidad).slice(0, 60))
            .input('i', sql.NVarChar(60), idEntidad == null ? null : String(idEntidad).slice(0, 60))
            .input('d', sql.NVarChar(sql.MAX), detalle == null ? null : (typeof detalle === 'string' ? detalle : JSON.stringify(detalle)))
            .input('ip', sql.NVarChar(60), req ? String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').slice(0, 60) : null)
            .query(`INSERT INTO Auditoria_Sistema (ID_Usuario, ID_Clinica, Accion, Entidad, ID_Entidad, Detalle, IP)
                    VALUES (@u, @c, @a, @e, @i, @d, @ip)`);
    } catch (e) {
        console.warn('⚠️ [Auditoría]: no se pudo registrar', accion, entidad, '-', e.message);
    }
}

module.exports = { registrar };

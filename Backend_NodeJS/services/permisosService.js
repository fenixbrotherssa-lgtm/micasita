// ==========================================================
// AMETRA-OS — PERMISOS EFECTIVOS (2026-12-14, portado de AMETRA Advanced)
// permiso efectivo = permiso del rol, corregido por las excepciones del usuario
// (NULL hereda, 1 concede, 0 quita). El Administrador (rol 1) siempre tiene todo.
// Caché corta en memoria por usuario; se invalida al guardar cambios.
// ==========================================================
const { getConnection, sql } = require('../config/db');
const { MODULOS, ACCIONES, ID_ROL_ADMIN } = require('../config/modulosPermisos');

const CACHE_MS = 30 * 1000;
const cache = new Map();
const CAMPO = { ver: 'Ver', crear: 'Crear', editar: 'Editar', eliminar: 'Eliminar' };

function todoConcedido() {
    const p = {};
    MODULOS.forEach(m => { p[m.id] = { ver: true, crear: true, editar: true, eliminar: true }; });
    return p;
}

async function obtenerEfectivos(idUsuario, { sinCache = false } = {}) {
    idUsuario = parseInt(idUsuario, 10);
    if (!idUsuario) return { rol: null, permisos: {} };
    const c = cache.get(idUsuario);
    if (!sinCache && c && Date.now() - c.t < CACHE_MS) return { rol: c.rol, permisos: c.permisos };
    const pool = await getConnection();
    // El rol se lee de la base (no del token): un cambio de rol aplica sin volver a iniciar sesión.
    const u = await pool.request().input('u', sql.Int, idUsuario).query('SELECT ID_Rol FROM Usuarios WHERE ID_Usuario = @u AND Activo = 1');
    const rol = u.recordset.length ? u.recordset[0].ID_Rol : null;
    let permisos = {};
    if (rol === ID_ROL_ADMIN) permisos = todoConcedido();
    else if (rol !== null) {
        MODULOS.forEach(m => { permisos[m.id] = { ver: false, crear: false, editar: false, eliminar: false }; });
        const pr = await pool.request().input('r', sql.Int, rol).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Rol WHERE ID_Rol = @r');
        pr.recordset.forEach(f => { if (permisos[f.Modulo]) ACCIONES.forEach(a => { permisos[f.Modulo][a] = !!f[CAMPO[a]]; }); });
        const pu = await pool.request().input('u', sql.Int, idUsuario).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Usuario WHERE ID_Usuario = @u');
        pu.recordset.forEach(f => {
            if (!permisos[f.Modulo]) return;
            ACCIONES.forEach(a => { if (f[CAMPO[a]] !== null && f[CAMPO[a]] !== undefined) permisos[f.Modulo][a] = !!f[CAMPO[a]]; });
        });
        // Sin "ver" no tiene sentido crear/editar/eliminar
        Object.values(permisos).forEach(p => { if (!p.ver) p.crear = p.editar = p.eliminar = false; });
    }
    cache.set(idUsuario, { t: Date.now(), rol, permisos });
    return { rol, permisos };
}

async function puede(idUsuario, modulo, accion = 'ver') {
    const { permisos } = await obtenerEfectivos(idUsuario);
    return !!(permisos[modulo] && permisos[modulo][accion]);
}

function invalidar(idUsuario) { if (idUsuario) cache.delete(parseInt(idUsuario, 10)); else cache.clear(); }

module.exports = { obtenerEfectivos, puede, invalidar, CAMPO };

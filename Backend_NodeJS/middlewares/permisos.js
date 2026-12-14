// ==========================================================
// AMETRA-OS — MIDDLEWARES DE PERMISOS (2026-12-14, portado de AMETRA Advanced)
// Siempre después de verificarToken (usa req.usuarioAuth del JWT, nunca datos del cliente).
//   requierePermiso('gastos', 'editar') · requiereAlguno(['gastos','nomina'], 'ver') · soloAdministrador
//   guardaModulo('crm') → la acción sale del método: GET ver · POST crear · PUT/PATCH editar · DELETE eliminar
// ==========================================================
const permisosService = require('../services/permisosService');
const { ID_ROL_ADMIN, MODULOS } = require('../config/modulosPermisos');
const nombre = id => (MODULOS.find(m => m.id === id) || {}).nombre || id;
const VERBO = { ver: 'ver', crear: 'registrar', editar: 'modificar', eliminar: 'eliminar' };

function requierePermiso(modulo, accion = 'ver') {
    return async (req, res, next) => {
        try {
            const u = req.usuarioAuth;
            if (!u || !u.id_usuario) return res.status(401).json({ status: 'Error', message: 'Sesión no válida.' });
            if (await permisosService.puede(u.id_usuario, modulo, accion)) return next();
            return res.status(403).json({ status: 'Error', message: `No tiene permiso para ${VERBO[accion] || accion} en ${nombre(modulo)}.` });
        } catch (e) {
            console.error('❌ [Permisos]:', e.message);
            return res.status(500).json({ status: 'Error', message: 'No se pudieron verificar los permisos.' });
        }
    };
}

function requiereAlguno(modulos, accion = 'ver', mensaje) {
    return async (req, res, next) => {
        try {
            const u = req.usuarioAuth;
            if (!u || !u.id_usuario) return res.status(401).json({ status: 'Error', message: 'Sesión no válida.' });
            for (const m of modulos) if (await permisosService.puede(u.id_usuario, m, accion)) return next();
            return res.status(403).json({ status: 'Error', message: mensaje || 'No tiene permiso para esta acción.' });
        } catch (e) { return res.status(500).json({ status: 'Error', message: 'No se pudieron verificar los permisos.' }); }
    };
}

const accionDe = m => ({ GET: 'ver', HEAD: 'ver', POST: 'crear', PUT: 'editar', PATCH: 'editar', DELETE: 'eliminar' }[m] || 'ver');
// Protege un router completo; "extra" = otros módulos que pueden LEER (p. ej. Nómina lee las categorías de gastos)
function guardaModulo(modulo, extraLectura = []) {
    return (req, res, next) => {
        // Rutas heredadas que eliminan por GET (p. ej. /gastos/categorias/eliminar/:id) cuentan como "eliminar"
        const a = /\/(eliminar|borrar)(\/|$)/i.test(req.path) ? 'eliminar' : accionDe(req.method);
        if (a === 'ver' && extraLectura.length) return requiereAlguno([modulo, ...extraLectura], 'ver', `No tiene permiso para ver ${nombre(modulo)}.`)(req, res, next);
        return requierePermiso(modulo, a)(req, res, next);
    };
}

async function soloAdministrador(req, res, next) {
    try {
        const u = req.usuarioAuth;
        if (!u || !u.id_usuario) return res.status(401).json({ status: 'Error', message: 'Sesión no válida.' });
        const { rol } = await permisosService.obtenerEfectivos(u.id_usuario);
        if (rol === ID_ROL_ADMIN) return next();
        return res.status(403).json({ status: 'Error', message: 'Solo el administrador puede realizar esta acción.' });
    } catch (e) { return res.status(500).json({ status: 'Error', message: 'No se pudieron verificar los permisos.' }); }
}

module.exports = { requierePermiso, requiereAlguno, guardaModulo, soloAdministrador };

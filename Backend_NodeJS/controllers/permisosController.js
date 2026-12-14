// ==========================================================
// AMETRA-OS — ROLES Y PERMISOS (controlador) · 2026-12-14, portado de AMETRA Advanced
// Base: /api/permisos  (rutas en routes/permisosRoutes.js)
// Todo cambio queda en Auditoria_Sistema con el antes/después.
// ==========================================================
const { getConnection, sql } = require('../config/db');
const { MODULOS, ACCIONES, ID_ROL_ADMIN, existeModulo } = require('../config/modulosPermisos');
const permisosService = require('../services/permisosService');
const auditoria = require('../services/auditoriaService');

const CAMPO = permisosService.CAMPO;
const bool = v => v === true || v === 1 || v === '1' || v === 'true';
const triestado = v => (v === null || v === undefined || v === '' || v === 'hereda') ? null : bool(v);

// --- Catálogo de módulos y acciones (para armar la matriz) ---
exports.catalogo = (req, res) => {
    res.json({ status: 'Success', modulos: MODULOS, acciones: ACCIONES, idRolAdmin: ID_ROL_ADMIN });
};

// --- Permisos efectivos del usuario de la sesión ---
exports.misPermisos = async (req, res) => {
    try {
        const { rol, permisos } = await permisosService.obtenerEfectivos(req.usuarioAuth.id_usuario, { sinCache: true });
        const pool = await getConnection();
        const r = await pool.request().input('r', sql.Int, rol || 0).query('SELECT Descripcion FROM Roles WHERE ID_Rol = @r');
        res.json({ status: 'Success', rol, rolNombre: (r.recordset[0] || {}).Descripcion || null, esAdmin: rol === ID_ROL_ADMIN, permisos });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

// --- Roles ---
exports.listarRoles = async (req, res) => {
    try {
        const pool = await getConnection();
        const r = await pool.request().query(`
            SELECT R.ID_Rol, R.Descripcion, R.Detalle, R.Color, R.Activo, R.Es_Sistema, R.Fecha_Creacion,
                   (SELECT COUNT(*) FROM Usuarios U WHERE U.ID_Rol = R.ID_Rol AND U.Activo = 1) AS Usuarios
            FROM Roles R ORDER BY R.Es_Sistema DESC, R.ID_Rol`);
        res.json({ status: 'Success', data: r.recordset });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

exports.guardarRol = async (req, res) => {
    const { id_rol, descripcion, detalle, color, activo, copiar_de } = req.body || {};
    const nombre = String(descripcion || '').trim();
    if (!nombre) return res.status(400).json({ status: 'Error', message: 'El nombre del rol es obligatorio.' });
    if (nombre.length > 50) return res.status(400).json({ status: 'Error', message: 'El nombre no puede pasar de 50 caracteres.' });

    let pool, tx;
    try {
        pool = await getConnection();
        const dup = await pool.request().input('d', sql.NVarChar, nombre).input('id', sql.Int, id_rol || 0)
            .query('SELECT 1 FROM Roles WHERE LTRIM(RTRIM(Descripcion)) = @d AND ID_Rol <> @id');
        if (dup.recordset.length) return res.status(400).json({ status: 'Error', message: 'Ya existe un rol con ese nombre.' });

        if (id_rol) {
            const act = await pool.request().input('id', sql.Int, id_rol).query('SELECT * FROM Roles WHERE ID_Rol = @id');
            if (!act.recordset.length) return res.status(404).json({ status: 'Error', message: 'Rol no encontrado.' });
            const antes = act.recordset[0];
            // Los roles del sistema no cambian de nombre ni se desactivan: el código heredado los usa por nombre.
            const nombreFinal = antes.Es_Sistema ? antes.Descripcion : nombre;
            const activoFinal = antes.Es_Sistema ? 1 : (activo === undefined ? antes.Activo : (bool(activo) ? 1 : 0));
            await pool.request()
                .input('id', sql.Int, id_rol).input('d', sql.NVarChar, nombreFinal)
                .input('det', sql.NVarChar, detalle || null).input('col', sql.NVarChar, color || null).input('a', sql.Bit, activoFinal)
                .query('UPDATE Roles SET Descripcion = @d, Detalle = @det, Color = @col, Activo = @a WHERE ID_Rol = @id');
            await auditoria.registrar(req, { accion: 'EDITAR', entidad: 'ROL', idEntidad: id_rol,
                detalle: { antes: { nombre: antes.Descripcion, detalle: antes.Detalle, color: antes.Color, activo: antes.Activo },
                           despues: { nombre: nombreFinal, detalle, color, activo: activoFinal } } });
            permisosService.invalidar();
            return res.json({ status: 'Success', message: 'Rol actualizado.', id_rol });
        }

        // Nuevo rol: ID siguiente dentro de una transacción (ID_Rol no es autonumérico)
        tx = new sql.Transaction(pool);
        await tx.begin();
        const sig = await new sql.Request(tx).query('SELECT ISNULL(MAX(ID_Rol), 0) + 1 AS n FROM Roles WITH (UPDLOCK, HOLDLOCK)');
        const nuevo = sig.recordset[0].n;
        await new sql.Request(tx)
            .input('id', sql.Int, nuevo).input('d', sql.NVarChar, nombre)
            .input('det', sql.NVarChar, detalle || null).input('col', sql.NVarChar, color || null)
            .query('INSERT INTO Roles (ID_Rol, Descripcion, Detalle, Color, Activo, Es_Sistema) VALUES (@id, @d, @det, @col, 1, 0)');
        // Punto de partida: los permisos de otro rol (o ninguno)
        if (copiar_de && parseInt(copiar_de, 10) !== ID_ROL_ADMIN) {
            await new sql.Request(tx).input('n', sql.Int, nuevo).input('o', sql.Int, copiar_de)
                .query(`INSERT INTO Permisos_Rol (ID_Rol, Modulo, Ver, Crear, Editar, Eliminar)
                        SELECT @n, Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Rol WHERE ID_Rol = @o`);
        } else if (copiar_de && parseInt(copiar_de, 10) === ID_ROL_ADMIN) {
            for (const m of MODULOS) {
                await new sql.Request(tx).input('n', sql.Int, nuevo).input('m', sql.NVarChar, m.id)
                    .query('INSERT INTO Permisos_Rol (ID_Rol, Modulo, Ver, Crear, Editar, Eliminar) VALUES (@n, @m, 1, 1, 1, 1)');
            }
        }
        await tx.commit();
        await auditoria.registrar(req, { accion: 'CREAR', entidad: 'ROL', idEntidad: nuevo, detalle: { nombre, detalle, color, copiar_de: copiar_de || null } });
        res.json({ status: 'Success', message: 'Rol creado.', id_rol: nuevo });
    } catch (e) {
        if (tx) { try { await tx.rollback(); } catch (_) {} }
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

exports.eliminarRol = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const pool = await getConnection();
        const r = await pool.request().input('id', sql.Int, id).query(`
            SELECT R.*, (SELECT COUNT(*) FROM Usuarios U WHERE U.ID_Rol = R.ID_Rol) AS Usuarios FROM Roles R WHERE R.ID_Rol = @id`);
        if (!r.recordset.length) return res.status(404).json({ status: 'Error', message: 'Rol no encontrado.' });
        const rol = r.recordset[0];
        if (rol.Es_Sistema) return res.status(400).json({ status: 'Error', message: 'Los roles del sistema no se pueden eliminar.' });
        if (rol.Usuarios > 0) {
            // Con usuarios (aunque estén inactivos) no se borra: se desactiva para conservar la trazabilidad
            await pool.request().input('id', sql.Int, id).query('UPDATE Roles SET Activo = 0 WHERE ID_Rol = @id');
            await auditoria.registrar(req, { accion: 'DESACTIVAR', entidad: 'ROL', idEntidad: id, detalle: { nombre: rol.Descripcion, usuarios: rol.Usuarios } });
            permisosService.invalidar();
            return res.json({ status: 'Success', message: `El rol tiene ${rol.Usuarios} usuario(s): se desactivó en lugar de eliminarse.` });
        }
        const tx = new sql.Transaction(pool);
        await tx.begin();
        let permisosAntes;
        try {   // auditoría 2026-11-27: si falla un DELETE la transacción no queda abierta con bloqueos
            permisosAntes = await new sql.Request(tx).input('id', sql.Int, id).query('SELECT * FROM Permisos_Rol WHERE ID_Rol = @id');
            await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM Permisos_Rol WHERE ID_Rol = @id');
            await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM Roles WHERE ID_Rol = @id AND Es_Sistema = 0');
        } catch (e) { try { await tx.rollback(); } catch (_) { } throw e; }
        try { await tx.commit(); } catch (e) { try { await tx.rollback(); } catch (_) { } throw e; }
        await auditoria.registrar(req, { accion: 'ELIMINAR', entidad: 'ROL', idEntidad: id, detalle: { nombre: rol.Descripcion, permisos: permisosAntes.recordset } });
        permisosService.invalidar();
        res.json({ status: 'Success', message: 'Rol eliminado.' });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

// --- Permisos de un rol ---
exports.permisosDeRol = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const pool = await getConnection();
        const r = await pool.request().input('id', sql.Int, id).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Rol WHERE ID_Rol = @id');
        const permisos = {};
        MODULOS.forEach(m => {
            const f = r.recordset.find(x => x.Modulo === m.id);
            permisos[m.id] = id === ID_ROL_ADMIN
                ? { ver: true, crear: true, editar: true, eliminar: true }
                : { ver: !!(f && f.Ver), crear: !!(f && f.Crear), editar: !!(f && f.Editar), eliminar: !!(f && f.Eliminar) };
        });
        res.json({ status: 'Success', id_rol: id, editable: id !== ID_ROL_ADMIN, permisos });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

exports.guardarPermisosDeRol = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const entrada = (req.body && req.body.permisos) || {};
    if (id === ID_ROL_ADMIN) return res.status(400).json({ status: 'Error', message: 'El Administrador siempre tiene todos los permisos.' });
    let tx;
    try {
        const pool = await getConnection();
        const existe = await pool.request().input('id', sql.Int, id).query('SELECT Descripcion FROM Roles WHERE ID_Rol = @id');
        if (!existe.recordset.length) return res.status(404).json({ status: 'Error', message: 'Rol no encontrado.' });
        const antesQ = await pool.request().input('id', sql.Int, id).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Rol WHERE ID_Rol = @id');
        const antes = {};
        antesQ.recordset.forEach(f => { antes[f.Modulo] = { ver: !!f.Ver, crear: !!f.Crear, editar: !!f.Editar, eliminar: !!f.Eliminar }; });

        tx = new sql.Transaction(pool);
        await tx.begin();
        const cambios = [];
        for (const m of Object.keys(entrada)) {
            if (!existeModulo(m)) continue;
            const p = entrada[m] || {};
            const v = { ver: bool(p.ver), crear: bool(p.crear), editar: bool(p.editar), eliminar: bool(p.eliminar) };
            if (!v.ver) v.crear = v.editar = v.eliminar = false;
            const a = antes[m] || { ver: false, crear: false, editar: false, eliminar: false };
            if (ACCIONES.every(k => a[k] === v[k]) && antes[m]) continue;
            cambios.push({ modulo: m, antes: a, despues: v });
            await new sql.Request(tx)
                .input('r', sql.Int, id).input('m', sql.NVarChar, m)
                .input('v', sql.Bit, v.ver).input('c', sql.Bit, v.crear).input('e', sql.Bit, v.editar).input('d', sql.Bit, v.eliminar)
                .input('u', sql.Int, req.usuarioAuth.id_usuario || null)
                .query(`MERGE Permisos_Rol AS t
                        USING (SELECT @r AS ID_Rol, @m AS Modulo) AS s ON t.ID_Rol = s.ID_Rol AND t.Modulo = s.Modulo
                        WHEN MATCHED THEN UPDATE SET Ver = @v, Crear = @c, Editar = @e, Eliminar = @d, Fecha_Modificacion = GETDATE(), ID_Usuario_Modifica = @u
                        WHEN NOT MATCHED THEN INSERT (ID_Rol, Modulo, Ver, Crear, Editar, Eliminar, ID_Usuario_Modifica) VALUES (@r, @m, @v, @c, @e, @d, @u);`);
        }
        await tx.commit();
        if (cambios.length) {
            await auditoria.registrar(req, { accion: 'PERMISOS', entidad: 'ROL', idEntidad: id, detalle: { rol: existe.recordset[0].Descripcion, cambios } });
            permisosService.invalidar();
        }
        res.json({ status: 'Success', message: cambios.length ? `Permisos guardados (${cambios.length} módulo(s) cambiados).` : 'No había cambios.', cambios: cambios.length });
    } catch (e) {
        if (tx) { try { await tx.rollback(); } catch (_) {} }
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

// --- Usuarios (para elegir a quién darle excepciones), con cuántas tiene ---
exports.listarUsuarios = async (req, res) => {
    try {
        const r = await (await getConnection()).request().query(`
            SELECT U.ID_Usuario, U.Username, U.Nombres, U.Apellidos, U.ID_Rol, R.Descripcion AS Rol, U.Activo, U.ID_Clinica,
                   (SELECT COUNT(*) FROM Permisos_Usuario P WHERE P.ID_Usuario = U.ID_Usuario) AS Excepciones
            FROM Usuarios U LEFT JOIN Roles R ON R.ID_Rol = U.ID_Rol ORDER BY U.Activo DESC, U.Nombres, U.Apellidos`);
        res.json({ status: 'Success', data: r.recordset });
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
};

// --- Excepciones por usuario ---
exports.permisosDeUsuario = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const pool = await getConnection();
        const u = await pool.request().input('id', sql.Int, id).query(`
            SELECT U.ID_Usuario, U.Nombres, U.Apellidos, U.ID_Rol, R.Descripcion AS Rol
            FROM Usuarios U LEFT JOIN Roles R ON R.ID_Rol = U.ID_Rol WHERE U.ID_Usuario = @id`);
        if (!u.recordset.length) return res.status(404).json({ status: 'Error', message: 'Usuario no encontrado.' });
        const usuario = u.recordset[0];
        const ex = await pool.request().input('id', sql.Int, id).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Usuario WHERE ID_Usuario = @id');
        const excepciones = {};
        ex.recordset.forEach(f => {
            excepciones[f.Modulo] = {};
            ACCIONES.forEach(a => { excepciones[f.Modulo][a] = f[CAMPO[a]] === null ? null : !!f[CAMPO[a]]; });
        });
        const pr = await pool.request().input('r', sql.Int, usuario.ID_Rol).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Rol WHERE ID_Rol = @r');
        const delRol = {};
        MODULOS.forEach(m => {
            const f = pr.recordset.find(x => x.Modulo === m.id);
            delRol[m.id] = usuario.ID_Rol === ID_ROL_ADMIN
                ? { ver: true, crear: true, editar: true, eliminar: true }
                : { ver: !!(f && f.Ver), crear: !!(f && f.Crear), editar: !!(f && f.Editar), eliminar: !!(f && f.Eliminar) };
        });
        const { permisos: efectivos } = await permisosService.obtenerEfectivos(id, { sinCache: true });
        res.json({ status: 'Success', usuario, esAdmin: usuario.ID_Rol === ID_ROL_ADMIN, delRol, excepciones, efectivos });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

exports.guardarPermisosDeUsuario = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const entrada = (req.body && req.body.excepciones) || {};
    let tx;
    try {
        const pool = await getConnection();
        const u = await pool.request().input('id', sql.Int, id).query('SELECT ID_Rol, Nombres, Apellidos FROM Usuarios WHERE ID_Usuario = @id');
        if (!u.recordset.length) return res.status(404).json({ status: 'Error', message: 'Usuario no encontrado.' });
        if (u.recordset[0].ID_Rol === ID_ROL_ADMIN) return res.status(400).json({ status: 'Error', message: 'Un administrador siempre tiene todos los permisos.' });
        if (id === req.usuarioAuth.id_usuario) return res.status(400).json({ status: 'Error', message: 'No puedes cambiar tus propios permisos.' });

        const antesQ = await pool.request().input('id', sql.Int, id).query('SELECT Modulo, Ver, Crear, Editar, Eliminar FROM Permisos_Usuario WHERE ID_Usuario = @id');
        const antes = {};
        antesQ.recordset.forEach(f => { antes[f.Modulo] = { ver: f.Ver, crear: f.Crear, editar: f.Editar, eliminar: f.Eliminar }; });

        tx = new sql.Transaction(pool);
        await tx.begin();
        const cambios = [];
        for (const m of Object.keys(entrada)) {
            if (!existeModulo(m)) continue;
            const p = entrada[m] || {};
            const v = { ver: triestado(p.ver), crear: triestado(p.crear), editar: triestado(p.editar), eliminar: triestado(p.eliminar) };
            const a = antes[m] || { ver: null, crear: null, editar: null, eliminar: null };
            const norm = x => (x === null || x === undefined) ? null : !!x;
            if (ACCIONES.every(k => norm(a[k]) === v[k])) continue;
            cambios.push({ modulo: m, antes: a, despues: v });
            if (ACCIONES.every(k => v[k] === null)) {
                // Sin excepciones: vuelve a heredar del rol (se quita la fila de configuración)
                await new sql.Request(tx).input('u', sql.Int, id).input('m', sql.NVarChar, m)
                    .query('DELETE FROM Permisos_Usuario WHERE ID_Usuario = @u AND Modulo = @m');
                continue;
            }
            await new sql.Request(tx)
                .input('u', sql.Int, id).input('m', sql.NVarChar, m)
                .input('v', sql.Bit, v.ver).input('c', sql.Bit, v.crear).input('e', sql.Bit, v.editar).input('d', sql.Bit, v.eliminar)
                .input('quien', sql.Int, req.usuarioAuth.id_usuario || null)
                .query(`MERGE Permisos_Usuario AS t
                        USING (SELECT @u AS ID_Usuario, @m AS Modulo) AS s ON t.ID_Usuario = s.ID_Usuario AND t.Modulo = s.Modulo
                        WHEN MATCHED THEN UPDATE SET Ver = @v, Crear = @c, Editar = @e, Eliminar = @d, Fecha_Modificacion = GETDATE(), ID_Usuario_Modifica = @quien
                        WHEN NOT MATCHED THEN INSERT (ID_Usuario, Modulo, Ver, Crear, Editar, Eliminar, ID_Usuario_Modifica) VALUES (@u, @m, @v, @c, @e, @d, @quien);`);
        }
        await tx.commit();
        if (cambios.length) {
            const nom = `${u.recordset[0].Nombres || ''} ${u.recordset[0].Apellidos || ''}`.trim();
            await auditoria.registrar(req, { accion: 'PERMISOS', entidad: 'USUARIO', idEntidad: id, detalle: { usuario: nom, cambios } });
            permisosService.invalidar(id);
        }
        res.json({ status: 'Success', message: cambios.length ? `Excepciones guardadas (${cambios.length} módulo(s)).` : 'No había cambios.', cambios: cambios.length });
    } catch (e) {
        if (tx) { try { await tx.rollback(); } catch (_) {} }
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

// --- Auditoría (consulta) ---
exports.auditoria = async (req, res) => {
    try {
        const limite = Math.min(parseInt(req.query.limite, 10) || 100, 500);
        const pool = await getConnection();
        const rq = pool.request().input('lim', sql.Int, limite);
        let filtro = '';
        if (req.query.entidad) { rq.input('e', sql.NVarChar, req.query.entidad); filtro = 'WHERE A.Entidad = @e'; }
        const r = await rq.query(`
            SELECT TOP (@lim) A.ID_Auditoria, A.Fecha, A.Accion, A.Entidad, A.ID_Entidad, A.Detalle, A.IP,
                   ISNULL(U.Nombres, '') + ' ' + ISNULL(U.Apellidos, '') AS Usuario
            FROM Auditoria_Sistema A LEFT JOIN Usuarios U ON U.ID_Usuario = A.ID_Usuario
            ${filtro} ORDER BY A.ID_Auditoria DESC`);
        res.json({ status: 'Success', data: r.recordset });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
};

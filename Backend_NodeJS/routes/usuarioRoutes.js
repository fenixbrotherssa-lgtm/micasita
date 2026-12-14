const express = require('express');
const router = express.Router();
const controller = require('../controllers/usuarioController');

const { getConnection, sql } = require('../config/db');
const { requierePermiso } = require('../middlewares/permisos');
const permisosService = require('../services/permisosService');
const auditoria = require('../services/auditoriaService');

// 2026-12-14 (roles y permisos): antes se confiaba en "rol_solicitante" enviado por la app. Ahora manda la sesión (JWT):
// módulo "personal" (crear si es nuevo, editar si ya existe). Solo un Administrador crea o asigna el rol Administrador,
// y el rol asignado debe existir y estar activo.
const puedeGuardar = async (req, res, next) => {
    const accion = req.body && req.body.id_usuario ? 'editar' : 'crear';
    return requierePermiso('personal', accion)(req, res, async () => {
        try {
            const idRol = parseInt(req.body && req.body.id_rol, 10);
            const pool = await getConnection();
            const rol = (await pool.request().input('r', sql.Int, idRol || 0).query('SELECT ID_Rol, ISNULL(Activo, 1) AS Activo FROM Roles WHERE ID_Rol = @r')).recordset[0];
            if (!rol || !rol.Activo) return res.status(400).json({ status: 'Error', message: 'Elija un rol válido y activo.' });
            const { rol: miRol } = await permisosService.obtenerEfectivos(req.usuarioAuth.id_usuario);
            if (miRol !== 1) {
                let tocaAdmin = idRol === 1;
                if (!tocaAdmin && req.body.id_usuario) {
                    const u = (await pool.request().input('u', sql.Int, parseInt(req.body.id_usuario, 10)).query('SELECT ID_Rol FROM Usuarios WHERE ID_Usuario = @u')).recordset[0];
                    tocaAdmin = !!(u && u.ID_Rol === 1);
                }
                if (tocaAdmin) return res.status(403).json({ status: 'Error', message: 'Solo un Administrador puede crear o modificar usuarios Administradores.' });
            }
            // Auditoría al responder bien (sin contraseña)
            const json = res.json.bind(res);
            res.json = body => {
                if (body && body.status === 'Success') {
                    const { password, ...resto } = req.body || {};
                    auditoria.registrar(req, { accion: req.body.id_usuario ? 'EDITAR' : 'CREAR', entidad: 'USUARIO', idEntidad: req.body.id_usuario || null,
                        detalle: { usuario: resto.username, nombres: `${resto.nombres || ''} ${resto.apellidos || ''}`.trim(), rol: idRol, clinica: resto.id_clinica, activo: resto.activo, cambio_clave: !!password } });
                    if (req.body.id_usuario) permisosService.invalidar(req.body.id_usuario);
                }
                return json(body);
            };
            next();
        } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
    });
};

// --- RUTAS DE USUARIOS ---

// 1. Listado completo para administración (el que ya tenías)
router.get('/listar', controller.listarPersonal); 

// 2. NUEVA RUTA: Listado ligero para el modal de tratamientos
// Esta es la que permite que se vean los médicos en el selector
router.get('/listar-medicos', controller.listarMedicosParaSelect);

// 3. Guardar/Editar (Protegido)
router.post('/guardar', puedeGuardar, controller.guardarUsuario); 

module.exports = router;
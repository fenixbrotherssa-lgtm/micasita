// ==========================================================
// AMETRA-OS — RUTAS DE ROLES Y PERMISOS  (base: /api/permisos, con verificarToken) · 2026-12-14
// ==========================================================
const express = require('express');
const router = express.Router();
const c = require('../controllers/permisosController');
const { requierePermiso, requiereAlguno } = require('../middlewares/permisos');

// Cualquier usuario con sesión
router.get('/catalogo', c.catalogo);
router.get('/mis-permisos', c.misPermisos);
// Lista de roles: también la usa Personal (selector de rol al crear usuarios)
router.get('/roles', requiereAlguno(['roles', 'personal'], 'ver'), c.listarRoles);
router.post('/roles', requierePermiso('roles', 'crear'), c.guardarRol);
router.delete('/roles/:id', requierePermiso('roles', 'eliminar'), c.eliminarRol);
router.get('/roles/:id/permisos', requierePermiso('roles', 'ver'), c.permisosDeRol);
router.put('/roles/:id/permisos', requierePermiso('roles', 'editar'), c.guardarPermisosDeRol);
router.get('/usuarios', requierePermiso('roles', 'ver'), c.listarUsuarios);
router.get('/usuarios/:id', requierePermiso('roles', 'ver'), c.permisosDeUsuario);
router.put('/usuarios/:id', requierePermiso('roles', 'editar'), c.guardarPermisosDeUsuario);
router.get('/auditoria', requierePermiso('roles', 'ver'), c.auditoria);

module.exports = router;

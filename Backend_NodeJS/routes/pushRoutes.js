const express = require('express');
const router = express.Router();
const { registrarDispositivo, eliminarDispositivo } = require('../controllers/pushController');
const pushWeb = require('../services/pushWeb');

// Base: /api/push (ya montada detrás de verificarToken en server.js)
router.post('/registrar', registrarDispositivo);
router.post('/eliminar', eliminarDispositivo);

// ---- v4.9.1: Web Push para la app PWA (/app) ----
// Clave pública VAPID de esta instalación (el navegador la necesita para suscribirse)
router.get('/web/clave', async (req, res) => {
    try { res.json({ clave: (await pushWeb.obtenerClaves()).publica }); }
    catch (e) { console.error('[push web] clave:', e.message); res.status(500).json({ mensaje: 'No se pudo preparar las notificaciones.' }); }
});

router.post('/web/suscribir', async (req, res) => {
    try {
        const r = await pushWeb.suscribir(req.usuarioAuth.id_usuario, req.body && req.body.suscripcion, req.headers['user-agent']);
        res.json({ ok: true, plataforma: r.plataforma });
    } catch (e) {
        res.status(e.status || 500).json({ mensaje: e.status ? e.message : 'No se pudo registrar este dispositivo.' });
    }
});

router.post('/web/eliminar', async (req, res) => {
    try { await pushWeb.eliminar(req.usuarioAuth.id_usuario, req.body && req.body.endpoint); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ mensaje: 'No se pudo dar de baja este dispositivo.' }); }
});

// Aviso de prueba al propio usuario (botón "Probar" de la app)
router.post('/web/probar', async (req, res) => {
    try {
        const r = await pushWeb.enviarAUsuario(req.usuarioAuth.id_usuario, {
            title: 'AMETRA OS',
            body: 'Las notificaciones de este dispositivo funcionan correctamente.',
            data: { tipo: 'prueba' }
        });
        res.json(r);
    } catch (e) { res.status(500).json({ mensaje: 'No se pudo enviar el aviso de prueba.' }); }
});

module.exports = router;

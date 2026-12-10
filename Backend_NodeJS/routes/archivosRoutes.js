// ==========================================================
// v4.9.0 (de AMETRA Advanced) — Entrega de archivos clínicos con URL firmada
// base: /api/archivos (SIN token: valida la firma HMAC que caduca en 2 h)
// La galería clínica (uploads/clinico: RX, DICOM, fotos) ya no es pública por /uploads (LOPDP).
// ==========================================================
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const urlFirmada = require('../services/urlFirmada');

const baseDir = process.env.NODE_ENV === 'production' ? process.cwd() : path.join(__dirname, '..');
const CARPETAS = {
    clinico: path.join(baseDir, 'uploads', 'clinico')
};

router.get('/:carpeta/:archivo', (req, res) => {
    const dir = CARPETAS[req.params.carpeta];
    const nombre = path.basename(req.params.archivo || '');   // nunca salir de la carpeta
    if (!dir || !nombre) return res.status(404).end();
    if (!urlFirmada.valida(`${req.params.carpeta}/${nombre}`, req.query.exp, req.query.f)) return res.status(403).json({ status: 'Error', message: 'Enlace vencido o no válido. Vuelva a abrir la galería del paciente.' });
    const archivo = path.join(dir, nombre);
    if (!fs.existsSync(archivo)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(archivo);
});

module.exports = router;

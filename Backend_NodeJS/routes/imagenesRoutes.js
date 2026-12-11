// ==========================================================
// v4.9.0 (de AMETRA Advanced) — IMÁGENES CLÍNICAS (RX, DICOM, fotos)   base: /api/imagenes (con verificarToken)
// Datos de salud (LOPDP): archivos en uploads/imagenes (carpeta PRIVADA, fuera de la lista blanca de /uploads),
// solo se entregan por aquí con sesión. Cada archivo lleva huella SHA-256, el formato se detecta por el contenido
// (no por la extensión), las mediciones se guardan aparte sin tocar el original y las bajas son lógicas con motivo.
// Lo usa el visor RX/DICOM del odontograma (js/visor-rx.js).
// ==========================================================
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getConnection, sql } = require('../config/db');

const baseDir = process.env.NODE_ENV === 'production' ? process.cwd() : path.join(__dirname, '..');
const DIR = path.join(baseDir, 'uploads', 'imagenes');
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });

const MAX_BYTES = 60 * 1024 * 1024;
const EXT_OK = { '.jpg': 'jpg', '.jpeg': 'jpg', '.png': 'png', '.webp': 'webp', '.dcm': 'dcm', '.dicom': 'dcm', '': 'dcm' };
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', dcm: 'application/dicom' };
const MODALIDADES = ['RX', 'TC', 'RM', 'ECO', 'MG', 'DXA', 'FL', 'FOTO', 'OTRO'];

// Detecta el formato real por el contenido (no se confía en la extensión)
function formatoReal(ruta) {
    const fd = fs.openSync(ruta, 'r');
    const b = Buffer.alloc(132);
    fs.readSync(fd, b, 0, 132, 0); fs.closeSync(fd);
    if (b[0] === 0xFF && b[1] === 0xD8) return 'jpg';
    if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'png';
    if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
    if (b.slice(128, 132).toString('latin1') === 'DICM') return 'dcm';
    return null;
}

const subida = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, DIR),
        filename: (req, file, cb) => cb(null, `IMG-${parseInt(req.params.id, 10)}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.tmp`)
    }),
    limits: { fileSize: MAX_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        return ext in EXT_OK ? cb(null, true) : cb(new Error('Formato no permitido: use JPG, PNG, WEBP o DICOM (.dcm).'));
    }
}).single('archivo');

const recibir = (req, res, next) => subida(req, res, err => {
    if (!err) return next();
    res.status(400).json({ status: 'Error', message: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo no puede pasar de 60 MB.' : err.message });
});

const huella = ruta => new Promise((ok, mal) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(ruta).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', mal);
});
const txt = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
const fecha = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);

// Listar estudios del paciente
router.get('/paciente/:id', async (req, res) => {
    try {
        const pool = await getConnection();
        const r = await pool.request().input('p', sql.Int, parseInt(req.params.id, 10)).query(`
            SELECT I.ID_Imagen, I.ID_Paciente, I.Area, I.Modalidad, I.Region, I.Lado, I.Proyeccion, I.Zona,
                   CONVERT(VARCHAR(10), I.Fecha_Estudio, 23) AS Fecha_Estudio, I.Descripcion, I.Nombre_Original, I.Formato, I.Bytes, I.Huella,
                   I.Anotaciones_JSON, I.Mapa_JSON, I.Fecha_Registro, CONCAT(U.Nombres, ' ', U.Apellidos) AS Registrado_Por
            FROM Imagenes_Clinicas I LEFT JOIN Usuarios U ON U.ID_Usuario = I.ID_Usuario
            WHERE I.ID_Paciente = @p AND I.Activo = 1
            ORDER BY ISNULL(I.Fecha_Estudio, CAST(I.Fecha_Registro AS DATE)) DESC, I.ID_Imagen DESC`);
        res.json({ status: 'Success', data: r.recordset });
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
});

// Subir estudio
router.post('/paciente/:id', recibir, async (req, res) => {
    const borrar = () => req.file && fs.unlink(req.file.path, () => {});
    try {
        const idPac = parseInt(req.params.id, 10);
        if (!req.file) return res.status(400).json({ status: 'Error', message: 'No se recibió ningún archivo.' });
        const pool = await getConnection();
        const p = await pool.request().input('p', sql.Int, idPac).query('SELECT 1 AS ok FROM Pacientes WHERE ID_Paciente = @p');
        if (!p.recordset.length) { borrar(); return res.status(404).json({ status: 'Error', message: 'Paciente no encontrado.' }); }
        const fmt = formatoReal(req.file.path);
        if (!fmt) { borrar(); return res.status(400).json({ status: 'Error', message: 'El archivo no es una imagen válida (JPG, PNG, WEBP) ni un DICOM.' }); }
        const final = req.file.filename.replace(/\.tmp$/, '.' + fmt);
        fs.renameSync(req.file.path, path.join(DIR, final));
        const h = await huella(path.join(DIR, final));
        const b = req.body || {};
        const mod = MODALIDADES.includes(String(b.modalidad || '').toUpperCase()) ? String(b.modalidad).toUpperCase() : 'RX';
        const r = await pool.request()
            .input('p', sql.Int, idPac).input('a', sql.NVarChar(40), txt(b.area, 40) || 'ODONTOLOGIA')
            .input('m', sql.NVarChar(20), mod).input('reg', sql.NVarChar(120), txt(b.region, 120))
            .input('l', sql.Char(1), ['D', 'I', 'C'].includes(b.lado) ? b.lado : null).input('pr', sql.NVarChar(80), txt(b.proyeccion, 80))
            .input('z', sql.NVarChar(60), txt(b.zona, 60)).input('f', sql.VarChar(10), fecha(b.fecha_estudio))   // texto + CAST en SQL: sin corrimiento UTC
            .input('d', sql.NVarChar(1000), txt(b.descripcion, 1000)).input('ar', sql.NVarChar(260), final)
            .input('no', sql.NVarChar(260), txt(req.file.originalname, 260)).input('fo', sql.NVarChar(10), fmt)
            .input('by', sql.Int, req.file.size).input('h', sql.Char(64), h).input('u', sql.Int, (req.usuarioAuth || {}).id_usuario || null)
            .query(`INSERT INTO Imagenes_Clinicas (ID_Paciente, Area, Modalidad, Region, Lado, Proyeccion, Zona, Fecha_Estudio, Descripcion, Archivo, Nombre_Original, Formato, Bytes, Huella, ID_Usuario)
                    OUTPUT INSERTED.ID_Imagen VALUES (@p, @a, @m, @reg, @l, @pr, @z, TRY_CAST(@f AS DATE), @d, @ar, @no, @fo, @by, @h, @u)`);
        const id = r.recordset[0].ID_Imagen;
        res.json({ status: 'Success', message: 'Estudio guardado.', id_imagen: id, formato: fmt });
    } catch (e) { borrar(); res.status(500).json({ status: 'Error', message: e.message }); }
});

async function cargar(id) {
    const pool = await getConnection();
    const r = await pool.request().input('i', sql.Int, id).query('SELECT * FROM Imagenes_Clinicas WHERE ID_Imagen = @i AND Activo = 1');
    return r.recordset[0] || null;
}

// Archivo (stream privado, con sesión)
router.get('/:id/archivo', async (req, res) => {
    try {
        const img = await cargar(parseInt(req.params.id, 10));
        if (!img) return res.status(404).json({ status: 'Error', message: 'Estudio no encontrado.' });
        const archivo = path.join(DIR, path.basename(img.Archivo));
        if (!fs.existsSync(archivo)) return res.status(404).json({ status: 'Error', message: 'Archivo no encontrado.' });
        res.setHeader('Content-Type', MIME[img.Formato] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.sendFile(archivo);
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
});

// Datos y mediciones (no se toca el archivo original)
router.put('/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const img = await cargar(id);
        if (!img) return res.status(404).json({ status: 'Error', message: 'Estudio no encontrado.' });
        const b = req.body || {};
        let anot = null;
        if (b.anotaciones !== undefined) {
            anot = JSON.stringify(b.anotaciones || {});
            if (anot.length > 200000) return res.status(400).json({ status: 'Error', message: 'Demasiadas anotaciones.' });
        }
        const pool = await getConnection();
        await pool.request().input('i', sql.Int, id)
            .input('reg', sql.NVarChar(120), b.region !== undefined ? txt(b.region, 120) : img.Region)
            .input('l', sql.Char(1), b.lado !== undefined ? (['D', 'I', 'C'].includes(b.lado) ? b.lado : null) : img.Lado)
            .input('pr', sql.NVarChar(80), b.proyeccion !== undefined ? txt(b.proyeccion, 80) : img.Proyeccion)
            .input('z', sql.NVarChar(60), b.zona !== undefined ? txt(b.zona, 60) : img.Zona)
            .input('fset', sql.Bit, b.fecha_estudio !== undefined ? 1 : 0).input('f', sql.VarChar(10), fecha(b.fecha_estudio))
            .input('d', sql.NVarChar(1000), b.descripcion !== undefined ? txt(b.descripcion, 1000) : img.Descripcion)
            .input('a', sql.NVarChar(sql.MAX), anot !== null ? anot : img.Anotaciones_JSON)
            .query(`UPDATE Imagenes_Clinicas SET Region=@reg, Lado=@l, Proyeccion=@pr, Zona=@z, Fecha_Estudio=CASE WHEN @fset = 1 THEN TRY_CAST(@f AS DATE) ELSE Fecha_Estudio END, Descripcion=@d, Anotaciones_JSON=@a WHERE ID_Imagen=@i`);
        res.json({ status: 'Success', message: 'Estudio actualizado.' });
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
});

// v4.10.0: Mapa RX — posición de cada pieza (FDI) sobre la panorámica, para mapear hallazgos al odontograma
router.put('/:id/mapa', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const img = await cargar(id);
        if (!img) return res.status(404).json({ status: 'Error', message: 'Estudio no encontrado.' });
        const m = (req.body || {}).mapa;
        const json = m ? JSON.stringify(m) : null;
        if (json && json.length > 100000) return res.status(400).json({ status: 'Error', message: 'Mapa demasiado grande.' });
        const pool = await getConnection();
        await pool.request().input('i', sql.Int, id).input('m', sql.NVarChar(sql.MAX), json)
            .query('UPDATE Imagenes_Clinicas SET Mapa_JSON = @m WHERE ID_Imagen = @i');
        res.json({ status: 'Success', message: 'Mapa guardado.' });
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
});

// Baja lógica con motivo (el archivo se conserva por trazabilidad)
router.delete('/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const motivo = txt((req.body || {}).motivo || req.query.motivo, 400);
        if (!motivo || motivo.length < 5) return res.status(400).json({ status: 'Error', message: 'Indique el motivo de la baja (mínimo 5 caracteres).' });
        const img = await cargar(id);
        if (!img) return res.status(404).json({ status: 'Error', message: 'Estudio no encontrado.' });
        const pool = await getConnection();
        await pool.request().input('i', sql.Int, id).input('m', sql.NVarChar(400), motivo).input('u', sql.Int, (req.usuarioAuth || {}).id_usuario || null)
            .query('UPDATE Imagenes_Clinicas SET Activo = 0, Motivo_Baja = @m, ID_Usuario_Baja = @u, Fecha_Baja = GETDATE() WHERE ID_Imagen = @i');
        res.json({ status: 'Success', message: 'Estudio retirado del expediente.' });
    } catch (e) { res.status(500).json({ status: 'Error', message: e.message }); }
});

module.exports = router;

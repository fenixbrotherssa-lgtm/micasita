// ==========================================================
// AMETRA-OS — GASTOS DESDE EL CELULAR CON FOTO DE LA FACTURA (base: /api/gastos-movil, con verificarToken) · 2026-12-14
// Lo usa la app móvil. Mismo registro que Ingresos y gastos del escritorio (tabla Gastos, mismas categorías y la misma
// regla de cierre financiero), pero la sede y el usuario salen de la SESIÓN, la foto se valida (imagen o PDF, 8 MB) y
// cada registro queda en la auditoría. Permisos: "Ingresos y gastos" ver (lista) / crear (registrar).
// ==========================================================
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getConnection, sql } = require('../config/db');
const { requierePermiso } = require('../middlewares/permisos');
const auditoria = require('../services/auditoriaService');
const permisosService = require('../services/permisosService');
const { ID_ROL_ADMIN } = require('../config/modulosPermisos');

const DIR = path.join(process.cwd(), 'uploads', 'vouchers');
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });

const TIPOS_ARCHIVO = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };
const subir = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, DIR),
        filename: (req, file, cb) => cb(null, `factura-${Date.now()}-${Math.round(Math.random() * 1e9)}${TIPOS_ARCHIVO[file.mimetype] || '.jpg'}`)
    }),
    fileFilter: (req, file, cb) => (TIPOS_ARCHIVO[file.mimetype] ? cb(null, true) : cb(new Error('FORMATO'))),
    limits: { fileSize: 8 * 1024 * 1024 }
}).single('foto');

const subirFoto = (req, res, next) => subir(req, res, err => {
    if (!err) return next();
    if (err instanceof multer.MulterError) return res.status(400).json({ status: 'Error', message: 'La foto pesa más de 8 MB.' });
    if (err.message === 'FORMATO') return res.status(400).json({ status: 'Error', message: 'La factura debe ser una foto (JPG, PNG, WEBP) o un PDF.' });
    return res.status(500).json({ status: 'Error', message: err.message });
});

const TIPOS = { EGRESO: 'Egreso', INGRESO: 'Ingreso' };
const METODOS = ['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'];
const hoyTexto = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fechaValida = t => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !isNaN(new Date(`${t}T00:00:00`).getTime());
const borrar = f => { if (f) fs.unlink(f.path, () => {}); };

// GET /api/gastos-movil/catalogos — categorías activas (rubros del escritorio) y formas de pago
router.get('/catalogos', requierePermiso('gastos', 'ver'), async (req, res) => {
    try {
        const pool = await getConnection();
        const r = await pool.request().query('SELECT ID_Categoria, Nombre_Categoria FROM Gastos_Categorias WHERE Activo = 1 ORDER BY Nombre_Categoria');
        const puedeCrear = await permisosService.puede(req.usuarioAuth.id_usuario, 'gastos', 'crear');
        res.json({ status: 'Success', categorias: r.recordset, metodos: METODOS, puede_crear: puedeCrear });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
});

// GET /api/gastos-movil?desde=&hasta=[&tipo=Egreso|Ingreso] — movimientos manuales de la sede con su foto
router.get('/', requierePermiso('gastos', 'ver'), async (req, res) => {
    const u = req.usuarioAuth;
    try {
        const desde = fechaValida(req.query.desde) ? req.query.desde : hoyTexto();
        const hasta = fechaValida(req.query.hasta) ? req.query.hasta : desde;
        if (hasta < desde) return res.status(400).json({ status: 'Error', message: 'La fecha final es anterior a la inicial.' });
        if ((new Date(`${hasta}T00:00:00`) - new Date(`${desde}T00:00:00`)) / 86400000 > 92) return res.status(400).json({ status: 'Error', message: 'El periodo máximo es de 92 días.' });
        const { rol } = await permisosService.obtenerEfectivos(u.id_usuario);
        const idClinica = (rol === ID_ROL_ADMIN && parseInt(req.query.id_clinica, 10)) || parseInt(u.id_clinica, 10);
        const tipo = TIPOS[String(req.query.tipo || '').toUpperCase()] || null;

        const pool = await getConnection();
        const r = await pool.request()
            .input('cli', sql.Int, idClinica)
            .input('desde', sql.VarChar(10), desde)
            .input('hasta', sql.VarChar(10), hasta)
            .input('tipo', sql.NVarChar(20), tipo)
            .query(`
                SELECT TOP 501 G.ID_Gasto, G.Tipo, G.Categoria, G.Monto, G.Descripcion, G.Fecha, G.Metodo_Pago, G.Referencia,
                       G.Ruta_Voucher_Img, G.ID_Usuario,
                       LTRIM(RTRIM(ISNULL(U.Nombres,'') + ' ' + ISNULL(U.Apellidos,''))) AS Registro
                FROM Gastos G
                LEFT JOIN Usuarios U ON U.ID_Usuario = G.ID_Usuario
                WHERE G.ID_Clinica = @cli
                  AND G.Fecha >= CONVERT(date, @desde, 23) AND G.Fecha < DATEADD(day, 1, CONVERT(date, @hasta, 23))
                  AND (@tipo IS NULL OR G.Tipo = @tipo)
                ORDER BY G.Fecha DESC, G.ID_Gasto DESC`);
        const filas = r.recordset;
        const truncado = filas.length > 500; if (truncado) filas.pop();
        const suma = t => +filas.filter(f => String(f.Tipo).toLowerCase() === t).reduce((s, f) => s + Number(f.Monto || 0), 0).toFixed(2);
        const porCategoria = {};
        filas.filter(f => String(f.Tipo).toLowerCase() === 'egreso').forEach(f => {
            const k = f.Categoria || 'Sin categoría';
            porCategoria[k] = porCategoria[k] || { Categoria: k, Cantidad: 0, Total: 0 };
            porCategoria[k].Cantidad++; porCategoria[k].Total = +(porCategoria[k].Total + Number(f.Monto || 0)).toFixed(2);
        });
        res.json({
            status: 'Success',
            periodo: { desde, hasta },
            resumen: {
                egresos: suma('egreso'), ingresos: suma('ingreso'), cantidad: filas.length,
                sin_factura: filas.filter(f => String(f.Tipo).toLowerCase() === 'egreso' && !f.Ruta_Voucher_Img).length
            },
            por_categoria: Object.values(porCategoria).sort((a, b) => b.Total - a.Total),
            movimientos: filas,
            truncado
        });
    } catch (e) {
        console.error('❌ [Gastos móvil]:', e.message);
        res.status(500).json({ status: 'Error', message: 'No se pudieron cargar los gastos.' });
    }
});

// POST /api/gastos-movil (multipart): tipo, categoria, monto, metodo, referencia (n.º de factura / transferencia),
// proveedor, descripcion, foto
router.post('/', requierePermiso('gastos', 'crear'), subirFoto, async (req, res) => {
    const u = req.usuarioAuth;
    const b = req.body || {};
    try {
        const tipo = TIPOS[String(b.tipo || 'EGRESO').toUpperCase()];
        const monto = Math.round(Number(String(b.monto || '').replace(',', '.')) * 100) / 100;
        const metodo = METODOS.includes(String(b.metodo || '').toUpperCase()) ? String(b.metodo).toUpperCase() : 'EFECTIVO';
        const referencia = String(b.referencia || '').trim().slice(0, 100);
        const proveedor = String(b.proveedor || '').trim().slice(0, 120);
        const detalle = String(b.descripcion || '').trim().slice(0, 300);
        if (!tipo) { borrar(req.file); return res.status(400).json({ status: 'Error', message: 'Tipo de movimiento no válido.' }); }
        if (!(monto > 0) || monto > 9999999) { borrar(req.file); return res.status(400).json({ status: 'Error', message: 'Escribe un monto mayor a cero.' }); }
        if (metodo !== 'EFECTIVO' && !referencia && !req.file) { borrar(req.file); return res.status(400).json({ status: 'Error', message: 'Con transferencia o tarjeta, adjunta la foto o escribe la referencia.' }); }

        const pool = await getConnection();
        const idClinica = parseInt(u.id_clinica, 10);
        const cat = await pool.request().input('c', sql.NVarChar(150), String(b.categoria || '').trim())
            .query('SELECT TOP 1 Nombre_Categoria FROM Gastos_Categorias WHERE Activo = 1 AND Nombre_Categoria = @c');
        if (!cat.recordset.length) { borrar(req.file); return res.status(400).json({ status: 'Error', message: 'Elige una categoría de la lista.' }); }

        // Misma regla del escritorio: no se registra en un periodo con cierre financiero
        const cierre = await pool.request().input('cli', sql.Int, idClinica).query(`
            SELECT TOP 1 ID_Cierre FROM Cierres_Financieros
            WHERE CAST(GETDATE() AS DATE) BETWEEN Periodo_Desde AND Periodo_Hasta AND ID_Clinica = @cli AND Estado = 'CERRADO'`);
        if (cierre.recordset.length) { borrar(req.file); return res.status(409).json({ status: 'Error', message: 'Periodo bloqueado por Cierre Financiero.' }); }

        const descripcion = [proveedor ? `Proveedor: ${proveedor}` : '', detalle, '(registrado desde el celular)'].filter(Boolean).join(' · ').slice(0, 500);
        const ruta = req.file ? `/uploads/vouchers/${req.file.filename}` : null;
        const r = await pool.request()
            .input('cli', sql.Int, idClinica)
            .input('usr', sql.Int, u.id_usuario)
            .input('tipo', sql.NVarChar, tipo)
            .input('cat', sql.NVarChar, cat.recordset[0].Nombre_Categoria)
            .input('monto', sql.Decimal(9, 2), monto)
            .input('desc', sql.NVarChar, descripcion)
            .input('metodo', sql.NVarChar, metodo)
            .input('ref', sql.NVarChar, referencia)
            .input('img', sql.NVarChar, ruta)
            .query(`INSERT INTO Gastos (ID_Clinica, ID_Usuario, Tipo, Categoria, Monto, Descripcion, Metodo_Pago, Referencia, Fecha, Ruta_Voucher_Img)
                    OUTPUT INSERTED.ID_Gasto
                    VALUES (@cli, @usr, @tipo, @cat, @monto, @desc, @metodo, @ref, GETDATE(), @img)`);
        const id = r.recordset[0].ID_Gasto;
        await auditoria.registrar(req, { accion: 'CREAR', entidad: 'GASTO_MOVIL', idEntidad: id,
            detalle: { tipo, categoria: cat.recordset[0].Nombre_Categoria, monto, metodo, referencia, con_foto: !!ruta } }).catch(() => {});
        res.json({ status: 'Success', message: `${tipo === 'Egreso' ? 'Gasto' : 'Ingreso'} registrado.`, id_gasto: id, ruta_foto: ruta });
    } catch (e) {
        borrar(req.file);
        console.error('❌ [Gastos móvil] guardar:', e.message);
        res.status(500).json({ status: 'Error', message: 'No se pudo registrar el movimiento.' });
    }
});

module.exports = router;

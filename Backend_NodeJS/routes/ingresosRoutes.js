// ==========================================================
// AMETRA-OS — INGRESOS SEGÚN EL ROL (base: /api/ingresos, con verificarToken) · 2026-12-14
// Lo usa la app móvil (pantalla Ingresos). El alcance SIEMPRE sale de la sesión (JWT + permisos), nunca del cliente:
//   CLINICA     → Administrador o quien tenga "Ingresos y gastos" o "Reportes KPI": todos los cobros de la sede,
//                 por cajero y por profesional, y las cajas del periodo.
//   PROFESIONAL → Médico / Especialista: los cobros de SUS tratamientos (y los que él mismo cobró).
//   CAJERO      → Quien tenga "Caja y cobros": solo lo que cobró él.
// Pagos con ID_Paciente NULL (factura manual) no son dinero de caja y no se cuentan (igual que /caja/estado).
// ==========================================================
const express = require('express');
const router = express.Router();
const { getConnection, sql } = require('../config/db');
const permisosService = require('../services/permisosService');
const { ID_ROL_ADMIN } = require('../config/modulosPermisos');

const ID_ROL_MEDICO = 3;
const MAX_DIAS = 92;
const MAX_MOVIMIENTOS = 500;

const hoyTexto = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fechaValida = t => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !isNaN(new Date(`${t}T00:00:00`).getTime());
const entero = v => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : null; };

async function calcularAlcance(u) {
    const { rol } = await permisosService.obtenerEfectivos(u.id_usuario);
    const esAdmin = rol === ID_ROL_ADMIN;
    const puedeCaja = esAdmin || await permisosService.puede(u.id_usuario, 'caja', 'ver');
    if (esAdmin || await permisosService.puede(u.id_usuario, 'gastos', 'ver') || await permisosService.puede(u.id_usuario, 'reportes', 'ver')) {
        return { alcance: 'CLINICA', rol, esAdmin, puedeCaja };
    }
    let profesional = rol === ID_ROL_MEDICO;
    if (!profesional) {
        const pool = await getConnection();
        const r = await pool.request().input('u', sql.Int, u.id_usuario)
            .query('SELECT TOP 1 1 AS Si FROM Tratamientos_Plan WHERE ID_Medico = @u');
        profesional = r.recordset.length > 0;
    }
    if (profesional) return { alcance: 'PROFESIONAL', rol, esAdmin, puedeCaja };
    if (puedeCaja) return { alcance: 'CAJERO', rol, esAdmin, puedeCaja };
    return { alcance: null, rol, esAdmin, puedeCaja };
}

const TEXTO_ALCANCE = {
    CLINICA: 'Todos los cobros de la sede',
    PROFESIONAL: 'Cobros de tus tratamientos',
    CAJERO: 'Lo que cobraste tú'
};

// GET /api/ingresos/alcance — qué puede ver el usuario (la app decide qué pestañas mostrar)
router.get('/alcance', async (req, res) => {
    try {
        const a = await calcularAlcance(req.usuarioAuth);
        res.json({ status: 'Success', alcance: a.alcance, descripcion: TEXTO_ALCANCE[a.alcance] || null, puede_caja: a.puedeCaja, es_admin: a.esAdmin });
    } catch (e) {
        res.status(500).json({ status: 'Error', message: e.message });
    }
});

// GET /api/ingresos?desde=AAAA-MM-DD&hasta=AAAA-MM-DD[&metodo=Efectivo|Transferencia|Tarjeta|Otro][&id_cajero=][&id_medico=][&q=][&id_clinica= (solo admin)]
router.get('/', async (req, res) => {
    const u = req.usuarioAuth;
    try {
        const a = await calcularAlcance(u);
        if (!a.alcance) return res.status(403).json({ status: 'Error', message: 'Tu rol no tiene acceso a los ingresos.' });

        const desde = fechaValida(req.query.desde) ? req.query.desde : hoyTexto();
        const hasta = fechaValida(req.query.hasta) ? req.query.hasta : desde;
        if (hasta < desde) return res.status(400).json({ status: 'Error', message: 'La fecha final es anterior a la inicial.' });
        const dias = Math.round((new Date(`${hasta}T00:00:00`) - new Date(`${desde}T00:00:00`)) / 86400000) + 1;
        if (dias > MAX_DIAS) return res.status(400).json({ status: 'Error', message: `El periodo máximo es de ${MAX_DIAS} días.` });

        const idClinica = (a.esAdmin && entero(req.query.id_clinica)) || entero(u.id_clinica);
        if (!idClinica) return res.status(400).json({ status: 'Error', message: 'No se pudo determinar la sede.' });

        const pool = await getConnection();
        const condiciones = [
            'P.ID_Clinica = @clinica',
            'P.ID_Paciente IS NOT NULL',
            'P.Fecha_Pago >= CONVERT(date, @desde, 23)',
            'P.Fecha_Pago < DATEADD(day, 1, CONVERT(date, @hasta, 23))'
        ];
        const entradas = r => r
            .input('clinica', sql.Int, idClinica)
            .input('desde', sql.VarChar(10), desde)
            .input('hasta', sql.VarChar(10), hasta)
            .input('yo', sql.Int, u.id_usuario)
            .input('cajero', sql.Int, entero(req.query.id_cajero))
            .input('medico', sql.Int, entero(req.query.id_medico))
            .input('q', sql.NVarChar(80), String(req.query.q || '').trim().slice(0, 80));

        if (a.alcance === 'PROFESIONAL') condiciones.push('(TP.ID_Medico = @yo OR P.ID_Usuario = @yo)');
        if (a.alcance === 'CAJERO') condiciones.push('P.ID_Usuario = @yo');
        if (a.alcance === 'CLINICA') {
            if (entero(req.query.id_cajero)) condiciones.push('P.ID_Usuario = @cajero');
            if (entero(req.query.id_medico)) condiciones.push('TP.ID_Medico = @medico');
        }
        const metodo = String(req.query.metodo || '').trim();
        const METODO_SQL = `CASE WHEN P.Metodo_Pago LIKE '%Efectivo%' THEN 'Efectivo'
                                 WHEN P.Metodo_Pago LIKE '%Transferencia%' THEN 'Transferencia'
                                 WHEN P.Metodo_Pago LIKE '%Tarjeta%' THEN 'Tarjeta'
                                 ELSE 'Otro' END`;
        if (['Efectivo', 'Transferencia', 'Tarjeta', 'Otro'].includes(metodo)) condiciones.push(`${METODO_SQL} = '${metodo}'`);
        if (String(req.query.q || '').trim()) {
            condiciones.push(`(PA.Nombres + ' ' + PA.Apellidos LIKE '%' + @q + '%' OR PA.DNI LIKE '%' + @q + '%'
                               OR P.Referencia_Bancaria LIKE '%' + @q + '%' OR TP.Nombre_Tratamiento LIKE '%' + @q + '%')`);
        }

        const BASE = `FROM Pagos P
            LEFT JOIN Pacientes PA ON PA.ID_Paciente = P.ID_Paciente
            LEFT JOIN Tratamientos_Plan TP ON TP.ID_Plan = P.ID_Plan
            LEFT JOIN Usuarios UC ON UC.ID_Usuario = P.ID_Usuario
            LEFT JOIN Usuarios UM ON UM.ID_Usuario = TP.ID_Medico
            WHERE ${condiciones.join(' AND ')}`;

        const [mov, metodos, porDia, porCajero, porMedico, cajas] = await Promise.all([
            entradas(pool.request()).query(`
                SELECT TOP ${MAX_MOVIMIENTOS + 1}
                    P.ID_Pago, P.Fecha_Pago, P.Monto, P.Metodo_Pago, ${METODO_SQL} AS Metodo, P.Referencia_Bancaria,
                    P.Ruta_Voucher_Img, P.Concepto, P.ID_Caja, P.ID_Paciente,
                    LTRIM(RTRIM(ISNULL(PA.Nombres,'') + ' ' + ISNULL(PA.Apellidos,''))) AS Paciente, PA.DNI AS Cedula,
                    TP.Nombre_Tratamiento AS Tratamiento, TP.Numero_Diente AS Pieza, TP.Saldo_Pendiente,
                    TP.ID_Medico, LTRIM(RTRIM(ISNULL(UM.Nombres,'') + ' ' + ISNULL(UM.Apellidos,''))) AS Profesional,
                    P.ID_Usuario AS ID_Cajero, LTRIM(RTRIM(ISNULL(UC.Nombres,'') + ' ' + ISNULL(UC.Apellidos,''))) AS Cajero
                ${BASE}
                ORDER BY P.Fecha_Pago DESC, P.ID_Pago DESC`),
            entradas(pool.request()).query(`
                SELECT ${METODO_SQL} AS Metodo, COUNT(*) AS Cantidad, ISNULL(SUM(P.Monto),0) AS Total,
                       SUM(CASE WHEN P.Ruta_Voucher_Img IS NOT NULL AND P.Ruta_Voucher_Img <> '' THEN 1 ELSE 0 END) AS Con_Voucher
                ${BASE} GROUP BY ${METODO_SQL}`),
            entradas(pool.request()).query(`
                SELECT CONVERT(varchar(10), CAST(P.Fecha_Pago AS date), 23) AS Dia, COUNT(*) AS Cantidad, ISNULL(SUM(P.Monto),0) AS Total
                ${BASE} GROUP BY CAST(P.Fecha_Pago AS date) ORDER BY Dia`),
            a.alcance === 'CLINICA' ? entradas(pool.request()).query(`
                SELECT P.ID_Usuario AS ID, LTRIM(RTRIM(ISNULL(UC.Nombres,'') + ' ' + ISNULL(UC.Apellidos,''))) AS Nombre,
                       COUNT(*) AS Cantidad, ISNULL(SUM(P.Monto),0) AS Total
                ${BASE} GROUP BY P.ID_Usuario, UC.Nombres, UC.Apellidos ORDER BY Total DESC`) : null,
            a.alcance !== 'CAJERO' ? entradas(pool.request()).query(`
                SELECT TP.ID_Medico AS ID, LTRIM(RTRIM(ISNULL(UM.Nombres,'') + ' ' + ISNULL(UM.Apellidos,''))) AS Nombre,
                       COUNT(*) AS Cantidad, ISNULL(SUM(P.Monto),0) AS Total
                ${BASE} GROUP BY TP.ID_Medico, UM.Nombres, UM.Apellidos ORDER BY Total DESC`) : null,
            // Cajas del periodo: la sede entera (CLINICA) o solo las propias
            entradas(pool.request()).query(`
                SELECT C.ID_Caja, C.ID_Usuario_Apertura, C.Nombre_Usuario, C.Fecha_Apertura, C.Fecha_Cierre, C.Estado,
                       C.Monto_Inicial, C.Monto_Sistema, C.Monto_Final_Real, C.Diferencia
                FROM Caja C
                WHERE C.ID_Clinica = @clinica
                  AND C.Fecha_Apertura >= CONVERT(date, @desde, 23)
                  AND C.Fecha_Apertura < DATEADD(day, 1, CONVERT(date, @hasta, 23))
                  ${a.alcance === 'CLINICA' ? '' : 'AND C.ID_Usuario_Apertura = @yo'}
                ORDER BY C.Fecha_Apertura DESC`)
        ]);

        const filas = mov.recordset;
        const truncado = filas.length > MAX_MOVIMIENTOS;
        if (truncado) filas.pop();
        const total = metodos.recordset.reduce((s, m) => s + Number(m.Total || 0), 0);
        const cantidad = metodos.recordset.reduce((s, m) => s + Number(m.Cantidad || 0), 0);
        const pacientes = new Set(filas.map(f => f.ID_Paciente)).size;

        res.json({
            status: 'Success',
            alcance: a.alcance,
            descripcion: TEXTO_ALCANCE[a.alcance],
            periodo: { desde, hasta, dias },
            resumen: {
                total: +total.toFixed(2),
                cantidad,
                promedio: cantidad ? +(total / cantidad).toFixed(2) : 0,
                pacientes: truncado ? null : pacientes,
                por_metodo: metodos.recordset
            },
            por_dia: porDia.recordset,
            por_cajero: porCajero ? porCajero.recordset : [],
            por_profesional: porMedico ? porMedico.recordset.filter(m => m.ID) : [],
            cajas: cajas.recordset,
            movimientos: filas,
            truncado
        });
    } catch (e) {
        console.error('❌ [Ingresos]:', e.message);
        res.status(500).json({ status: 'Error', message: 'No se pudieron cargar los ingresos.' });
    }
});

router.calcularAlcance = calcularAlcance;   // la usa también /api/finanzas-movil
module.exports = router;

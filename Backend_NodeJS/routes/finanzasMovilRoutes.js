// ==========================================================
// AMETRA-OS — FINANZAS EN LA APP MÓVIL (base: /api/finanzas-movil, con verificarToken) · 2026-12-14
// Un solo pedido con lo que el dueño o el médico quieren ver en el celular, con los MISMOS criterios del tablero
// del escritorio (kpiController): ingresos = pagos sin las facturas manuales, anulados fuera de la venta,
// estados de cita atendida/cancelada.
//   CLINICA     (admin, "Ingresos y gastos" o "Reportes KPI"): resultado con gastos y utilidad, producción por
//               profesional, cartera completa con antigüedad, operación, cajas y alertas.
//   PROFESIONAL (médico): lo SUYO — cobrado y vendido de sus tratamientos, su cartera, sus citas.
//   CAJERO / otros → 403 (el cajero tiene Ingresos).
// ==========================================================
const express = require('express');
const router = express.Router();
const { getConnection, sql } = require('../config/db');
const { calcularAlcance } = require('./ingresosRoutes');

const ATENDIDA = "'Atendida','Atendido','Finalizada','Finalizado','Completada','Completado','Realizada','Realizado'";
const CANCELADA = "'Cancelada','Cancelado','No Asistió','No Asistio','Ausente'";
const MAX_DIAS = 366;

const texto = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const deTexto = t => { const [y, m, d] = t.split('-').map(Number); return new Date(y, m - 1, d); };
const fechaValida = t => /^\d{4}-\d{2}-\d{2}$/.test(String(t || '')) && !isNaN(deTexto(t).getTime());
const n2 = v => +(Number(v) || 0).toFixed(2);
const usd = v => '$' + Math.abs(Number(v) || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const variacion = (a, b) => (Number(b) ? +(((a - b) / Math.abs(b)) * 100).toFixed(1) : null);

router.get('/', async (req, res) => {
    const u = req.usuarioAuth;
    try {
        const a = await calcularAlcance(u);
        if (a.alcance !== 'CLINICA' && a.alcance !== 'PROFESIONAL') {
            return res.status(403).json({ status: 'Error', message: 'Tu rol no tiene acceso a Finanzas.' });
        }
        const hoy = texto(new Date());
        const desde = fechaValida(req.query.desde) ? req.query.desde : texto(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
        const hasta = fechaValida(req.query.hasta) ? req.query.hasta : hoy;
        if (hasta < desde) return res.status(400).json({ status: 'Error', message: 'La fecha final es anterior a la inicial.' });
        const dias = Math.round((deTexto(hasta) - deTexto(desde)) / 86400000) + 1;
        if (dias > MAX_DIAS) return res.status(400).json({ status: 'Error', message: 'El periodo máximo es de un año.' });
        // Periodo anterior del mismo largo, para comparar
        const antHasta = new Date(deTexto(desde)); antHasta.setDate(antHasta.getDate() - 1);
        const antDesde = new Date(antHasta); antDesde.setDate(antDesde.getDate() - (dias - 1));

        const idClinica = (a.esAdmin && parseInt(req.query.id_clinica, 10)) || parseInt(u.id_clinica, 10);
        const PRO = a.alcance === 'PROFESIONAL';
        const pool = await getConnection();
        const q = (consulta) => pool.request()
            .input('cli', sql.Int, idClinica)
            .input('yo', sql.Int, u.id_usuario)
            .input('d', sql.VarChar(10), desde).input('h', sql.VarChar(10), hasta)
            .input('ad', sql.VarChar(10), texto(antDesde)).input('ah', sql.VarChar(10), texto(antHasta))
            .input('hoy', sql.VarChar(10), hoy)
            .query(consulta);

        const PAGOS_OK = `PG.ID_Clinica = @cli AND NOT (PG.ID_Plan IS NULL AND PG.ID_Pago IN (SELECT ID_Pago_Origen FROM Facturacion_Documentos))`;
        const RANGO_PG = (i, f) => `PG.Fecha_Pago >= CONVERT(date, ${i}, 23) AND PG.Fecha_Pago < DATEADD(day, 1, CONVERT(date, ${f}, 23))`;
        const SOLO_MIO_PG = PRO ? 'AND TP.ID_Medico = @yo' : '';
        const SOLO_MIO_TP = PRO ? 'AND TP.ID_Medico = @yo' : '';
        const SOLO_MIO_CITA = PRO ? 'AND C.ID_Doctor = @yo' : '';

        const [ingresos, gastos, vendido, porProf, topTrat, cartera, tramos, deudores, citas, nuevos, cajas, stock, porDia] = await Promise.all([
            q(`SELECT
                 ISNULL(SUM(CASE WHEN ${RANGO_PG('@d', '@h')} THEN PG.Monto END), 0) AS Actual,
                 ISNULL(SUM(CASE WHEN ${RANGO_PG('@ad', '@ah')} THEN PG.Monto END), 0) AS Anterior,
                 SUM(CASE WHEN ${RANGO_PG('@d', '@h')} THEN 1 ELSE 0 END) AS Cobros
               FROM Pagos PG LEFT JOIN Tratamientos_Plan TP ON TP.ID_Plan = PG.ID_Plan
               WHERE ${PAGOS_OK} ${SOLO_MIO_PG}`),
            PRO ? null : q(`SELECT
                 ISNULL(SUM(CASE WHEN G.Tipo = 'Egreso' AND G.Fecha >= CONVERT(date,@d,23) AND G.Fecha < DATEADD(day,1,CONVERT(date,@h,23)) THEN G.Monto END),0) AS Gastos,
                 ISNULL(SUM(CASE WHEN G.Tipo = 'Egreso' AND G.Fecha >= CONVERT(date,@ad,23) AND G.Fecha < DATEADD(day,1,CONVERT(date,@ah,23)) THEN G.Monto END),0) AS Gastos_Ant,
                 ISNULL(SUM(CASE WHEN G.Tipo <> 'Egreso' AND G.Fecha >= CONVERT(date,@d,23) AND G.Fecha < DATEADD(day,1,CONVERT(date,@h,23)) THEN G.Monto END),0) AS Ingresos_Manuales,
                 ISNULL(SUM(CASE WHEN G.Tipo <> 'Egreso' AND G.Fecha >= CONVERT(date,@ad,23) AND G.Fecha < DATEADD(day,1,CONVERT(date,@ah,23)) THEN G.Monto END),0) AS Ingresos_Manuales_Ant
               FROM Gastos G WHERE G.ID_Clinica = @cli`),
            q(`SELECT
                 ISNULL(SUM(CASE WHEN TP.Fecha_Inicio >= CONVERT(date,@d,23) AND TP.Fecha_Inicio < DATEADD(day,1,CONVERT(date,@h,23)) THEN TP.Costo_Total END),0) AS Actual,
                 ISNULL(SUM(CASE WHEN TP.Fecha_Inicio >= CONVERT(date,@ad,23) AND TP.Fecha_Inicio < DATEADD(day,1,CONVERT(date,@ah,23)) THEN TP.Costo_Total END),0) AS Anterior,
                 SUM(CASE WHEN TP.Fecha_Inicio >= CONVERT(date,@d,23) AND TP.Fecha_Inicio < DATEADD(day,1,CONVERT(date,@h,23)) THEN 1 ELSE 0 END) AS Planes
               FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
               WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO' ${SOLO_MIO_TP}`),
            PRO ? null : q(`
               WITH Cob AS (SELECT TP.ID_Medico, SUM(PG.Monto) AS Cobrado, COUNT(DISTINCT PG.ID_Paciente) AS Pacientes
                            FROM Pagos PG JOIN Tratamientos_Plan TP ON TP.ID_Plan = PG.ID_Plan
                            WHERE ${PAGOS_OK} AND ${RANGO_PG('@d', '@h')} GROUP BY TP.ID_Medico),
                    Ven AS (SELECT TP.ID_Medico, SUM(TP.Costo_Total) AS Vendido
                            FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
                            WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO'
                              AND TP.Fecha_Inicio >= CONVERT(date,@d,23) AND TP.Fecha_Inicio < DATEADD(day,1,CONVERT(date,@h,23)) GROUP BY TP.ID_Medico),
                    Cit AS (SELECT C.ID_Doctor, SUM(CASE WHEN C.Estado IN (${ATENDIDA}) THEN 1 ELSE 0 END) AS Atendidas
                            FROM Citas C WHERE C.ID_Clinica = @cli AND C.Fecha_Cita BETWEEN CONVERT(date,@d,23) AND CONVERT(date,@h,23) GROUP BY C.ID_Doctor)
               SELECT U.ID_Usuario AS ID, LTRIM(RTRIM(U.Nombres + ' ' + U.Apellidos)) AS Nombre,
                      ISNULL(Cob.Cobrado,0) AS Cobrado, ISNULL(Ven.Vendido,0) AS Vendido, ISNULL(Cob.Pacientes,0) AS Pacientes, ISNULL(Cit.Atendidas,0) AS Citas_Atendidas
               FROM Usuarios U LEFT JOIN Cob ON Cob.ID_Medico = U.ID_Usuario LEFT JOIN Ven ON Ven.ID_Medico = U.ID_Usuario LEFT JOIN Cit ON Cit.ID_Doctor = U.ID_Usuario
               WHERE Cob.Cobrado IS NOT NULL OR Ven.Vendido IS NOT NULL OR Cit.Atendidas > 0
               ORDER BY ISNULL(Cob.Cobrado,0) DESC, ISNULL(Ven.Vendido,0) DESC`),
            q(`SELECT TOP 8 TP.Nombre_Tratamiento AS Tratamiento, COUNT(*) AS Veces, SUM(TP.Costo_Total) AS Vendido
               FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
               WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO' ${SOLO_MIO_TP}
                 AND TP.Fecha_Inicio >= CONVERT(date,@d,23) AND TP.Fecha_Inicio < DATEADD(day,1,CONVERT(date,@h,23))
               GROUP BY TP.Nombre_Tratamiento ORDER BY Vendido DESC, Veces DESC`),
            // Cartera: saldos vivos hoy (no depende del periodo)
            q(`SELECT ISNULL(SUM(TP.Saldo_Pendiente),0) AS Total, COUNT(DISTINCT TP.ID_Paciente) AS Pacientes,
                      ISNULL(SUM(CASE WHEN ISNULL(TP.Saldo_Convenio,0) > 0 THEN TP.Saldo_Convenio END),0) AS Convenios
               FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
               WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO' AND (TP.Saldo_Pendiente > 0 OR ISNULL(TP.Saldo_Convenio,0) > 0) ${SOLO_MIO_TP}`),
            q(`SELECT
                 ISNULL(SUM(CASE WHEN DATEDIFF(day, TP.Fecha_Inicio, GETDATE()) <= 30 THEN TP.Saldo_Pendiente END),0) AS T0_30,
                 ISNULL(SUM(CASE WHEN DATEDIFF(day, TP.Fecha_Inicio, GETDATE()) BETWEEN 31 AND 60 THEN TP.Saldo_Pendiente END),0) AS T31_60,
                 ISNULL(SUM(CASE WHEN DATEDIFF(day, TP.Fecha_Inicio, GETDATE()) BETWEEN 61 AND 90 THEN TP.Saldo_Pendiente END),0) AS T61_90,
                 ISNULL(SUM(CASE WHEN DATEDIFF(day, TP.Fecha_Inicio, GETDATE()) > 90 OR TP.Fecha_Inicio IS NULL THEN TP.Saldo_Pendiente END),0) AS T90
               FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
               WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO' AND TP.Saldo_Pendiente > 0 ${SOLO_MIO_TP}`),
            q(`SELECT TOP 30 P.ID_Paciente, LTRIM(RTRIM(P.Nombres + ' ' + P.Apellidos)) AS Paciente, P.Telefono, P.DNI AS Cedula,
                      SUM(TP.Saldo_Pendiente) AS Saldo, COUNT(*) AS Tratamientos,
                      MAX(DATEDIFF(day, TP.Fecha_Inicio, GETDATE())) AS Dias,
                      (SELECT MAX(PG.Fecha_Pago) FROM Pagos PG WHERE PG.ID_Paciente = P.ID_Paciente) AS Ultimo_Pago
               FROM Tratamientos_Plan TP JOIN Pacientes P ON P.ID_Paciente = TP.ID_Paciente
               WHERE P.ID_Clinica = @cli AND ISNULL(TP.Estado_Tratamiento,'') <> 'ANULADO' AND TP.Saldo_Pendiente > 0 ${SOLO_MIO_TP}
               GROUP BY P.ID_Paciente, P.Nombres, P.Apellidos, P.Telefono, P.DNI
               ORDER BY Saldo DESC`),
            q(`SELECT COUNT(*) AS Total,
                      SUM(CASE WHEN C.Estado IN (${ATENDIDA}) THEN 1 ELSE 0 END) AS Atendidas,
                      SUM(CASE WHEN C.Estado IN (${CANCELADA}) AND C.Estado LIKE 'Cancel%' THEN 1 ELSE 0 END) AS Canceladas,
                      SUM(CASE WHEN C.Estado IN (${CANCELADA}) AND C.Estado NOT LIKE 'Cancel%' THEN 1 ELSE 0 END) AS Inasistencias,
                      SUM(CASE WHEN C.Fecha_Cita = CONVERT(date,@hoy,23) THEN 1 ELSE 0 END) AS Hoy,
                      SUM(CASE WHEN C.Fecha_Cita = CONVERT(date,@hoy,23) AND C.Estado IN (${ATENDIDA}) THEN 1 ELSE 0 END) AS Hoy_Atendidas
               FROM Citas C WHERE C.ID_Clinica = @cli AND C.Fecha_Cita BETWEEN CONVERT(date,@d,23) AND CONVERT(date,@h,23) ${SOLO_MIO_CITA}`),
            PRO ? null : q(`SELECT COUNT(*) AS Nuevos FROM Pacientes WHERE ID_Clinica = @cli
                            AND Fecha_Registro >= CONVERT(date,@d,23) AND Fecha_Registro < DATEADD(day,1,CONVERT(date,@h,23))`),
            PRO ? null : q(`SELECT COUNT(*) AS Total, SUM(CASE WHEN Estado = 'ABIERTA' THEN 1 ELSE 0 END) AS Abiertas,
                                   SUM(CASE WHEN Estado <> 'ABIERTA' AND Diferencia < -0.009 THEN 1 ELSE 0 END) AS Con_Faltante,
                                   ISNULL(SUM(CASE WHEN Estado <> 'ABIERTA' AND Diferencia < -0.009 THEN Diferencia END),0) AS Faltante
                            FROM Caja WHERE ID_Clinica = @cli AND Fecha_Apertura >= CONVERT(date,@d,23) AND Fecha_Apertura < DATEADD(day,1,CONVERT(date,@h,23))`),
            PRO ? null : q(`SELECT COUNT(*) AS Bajo FROM Inventario WHERE ID_Clinica = @cli AND Activo = 1 AND Cantidad <= Stock_Minimo`).catch(() => ({ recordset: [{ Bajo: 0 }] })),
            q(`SELECT CONVERT(varchar(10), CAST(PG.Fecha_Pago AS date), 23) AS Dia, SUM(PG.Monto) AS Total
               FROM Pagos PG LEFT JOIN Tratamientos_Plan TP ON TP.ID_Plan = PG.ID_Plan
               WHERE ${PAGOS_OK} AND ${RANGO_PG('@d', '@h')} ${SOLO_MIO_PG}
               GROUP BY CAST(PG.Fecha_Pago AS date) ORDER BY Dia`)
        ]);

        const ing = ingresos.recordset[0], ven = vendido.recordset[0], ca = cartera.recordset[0], tr = tramos.recordset[0], ci = citas.recordset[0];
        const g = gastos ? gastos.recordset[0] : null;
        const resultado = {
            ingresos: n2(ing.Actual), ingresos_ant: n2(ing.Anterior), ingresos_var: variacion(ing.Actual, ing.Anterior), cobros: ing.Cobros || 0
        };
        if (g) {
            const util = Number(ing.Actual) + Number(g.Ingresos_Manuales) - Number(g.Gastos);
            const utilAnt = Number(ing.Anterior) + Number(g.Ingresos_Manuales_Ant) - Number(g.Gastos_Ant);
            Object.assign(resultado, {
                ingresos_manuales: n2(g.Ingresos_Manuales), gastos: n2(g.Gastos), gastos_ant: n2(g.Gastos_Ant), gastos_var: variacion(g.Gastos, g.Gastos_Ant),
                utilidad: n2(util), utilidad_ant: n2(utilAnt), utilidad_var: variacion(util, utilAnt),
                margen: Number(ing.Actual) + Number(g.Ingresos_Manuales) > 0 ? +((util / (Number(ing.Actual) + Number(g.Ingresos_Manuales))) * 100).toFixed(1) : null
            });
        }
        const alertas = [];
        if (Number(tr.T90) > 0) alertas.push({ tipo: 'cartera', texto: `Hay ${usd(tr.T90)} de cartera con más de 90 días.` });
        if (cajas && cajas.recordset[0].Con_Faltante > 0) alertas.push({ tipo: 'caja', texto: `${cajas.recordset[0].Con_Faltante} caja(s) cerrada(s) con faltante: ${usd(cajas.recordset[0].Faltante)}.` });
        if (stock && stock.recordset[0].Bajo > 0) alertas.push({ tipo: 'stock', texto: `${stock.recordset[0].Bajo} insumo(s) en stock mínimo o menos.` });
        if (g && Number(g.Gastos) > Number(ing.Actual) + Number(g.Ingresos_Manuales)) alertas.push({ tipo: 'resultado', texto: 'Los gastos del periodo superan a los ingresos.' });

        res.json({
            status: 'Success',
            alcance: a.alcance,
            descripcion: PRO ? 'Tus finanzas: tus tratamientos, tu cartera y tus citas' : 'Finanzas de la sede',
            periodo: { desde, hasta, dias, anterior: { desde: texto(antDesde), hasta: texto(antHasta) } },
            resultado,
            produccion: {
                vendido: n2(ven.Actual), vendido_ant: n2(ven.Anterior), vendido_var: variacion(ven.Actual, ven.Anterior), planes: ven.Planes || 0,
                por_profesional: porProf ? porProf.recordset.map(r => ({ ...r, Cobrado: n2(r.Cobrado), Vendido: n2(r.Vendido) })) : [],
                top_tratamientos: topTrat.recordset.map(r => ({ ...r, Vendido: n2(r.Vendido) }))
            },
            cartera: {
                total: n2(ca.Total), pacientes: ca.Pacientes || 0, convenios: n2(ca.Convenios),
                tramos: { d0_30: n2(tr.T0_30), d31_60: n2(tr.T31_60), d61_90: n2(tr.T61_90), d90: n2(tr.T90) },
                deudores: deudores.recordset.map(r => ({ ...r, Saldo: n2(r.Saldo) }))
            },
            operacion: {
                citas: ci.Total || 0, atendidas: ci.Atendidas || 0, canceladas: ci.Canceladas || 0, inasistencias: ci.Inasistencias || 0,
                asistencia: ci.Total ? +((ci.Atendidas / ci.Total) * 100).toFixed(1) : null,
                hoy: ci.Hoy || 0, hoy_atendidas: ci.Hoy_Atendidas || 0,
                pacientes_nuevos: nuevos ? nuevos.recordset[0].Nuevos : null
            },
            cajas: cajas ? cajas.recordset[0] : null,
            por_dia: porDia.recordset.map(r => ({ Dia: r.Dia, Total: n2(r.Total) })),
            alertas
        });
    } catch (e) {
        console.error('❌ [Finanzas móvil]:', e.message);
        res.status(500).json({ status: 'Error', message: 'No se pudieron cargar las finanzas.' });
    }
});

module.exports = router;

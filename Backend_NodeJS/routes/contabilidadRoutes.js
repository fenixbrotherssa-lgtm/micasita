// ==========================================================
// AMETRA-OS — CONTABILIDAD   base: /api/contabilidad (con verificarToken) · portado de AMETRA Advanced (2026-12-14)
// ----------------------------------------------------------
// Plan de cuentas, cuentas automáticas (y cuenta de cada categoría de gastos), asientos automáticos y manuales,
// libro diario y mayor, balance de comprobación, estado de resultados POR ÁREA DE SERVICIO, balance general,
// conciliación con la operación y cierre/reapertura de periodos. Módulo de permisos 'contabilidad' (por defecto solo el Administrador).
// El motor vive en services/contabilidadService.js. Todo cambio queda en Auditoria_Sistema.
// ==========================================================
const express = require('express');
const router = express.Router();
const { getConnection, sql } = require('../config/db');
const { requierePermiso } = require('../middlewares/permisos');
const auditoria = require('../services/auditoriaService');
const conta = require('../services/contabilidadService');

const re = /^\d{4}-\d{2}-\d{2}$/;
const yo = req => req.usuarioAuth || {};
// La clínica es la de la sesión; el administrador puede consultar otra sede con ?id_clinica=
const CLI = req => {
    const pedida = parseInt(req.query.id_clinica || (req.body && req.body.id_clinica), 10);
    return (parseInt(yo(req).id_rol, 10) === 1 && pedida) ? pedida : (parseInt(yo(req).id_clinica, 10) || 1);
};
const fail = (res, e) => { if (!e.http) console.error('❌ [Contabilidad]:', e.message); res.status(e.http || 500).json({ status: 'Error', message: e.message }); };
const nombres = new Map();
async function quien(req) {
    const id = yo(req).id_usuario;
    if (!nombres.has(id)) {
        try {
            const r = await (await getConnection()).request().input('u', sql.Int, id).query(`SELECT LTRIM(RTRIM(ISNULL(Nombres,'') + ' ' + ISNULL(Apellidos,''))) AS N FROM Usuarios WHERE ID_Usuario = @u`);
            nombres.set(id, (r.recordset[0] && r.recordset[0].N) || `Usuario ${id}`);
        } catch (_) { return { usuarioId: id, nombreUsuario: `Usuario ${id}` }; }
    }
    return { usuarioId: id, nombreUsuario: nombres.get(id) };
}
const audit = (req, accion, idEntidad, detalle) => auditoria.registrar(req, { accion, entidad: 'CONTABILIDAD', idEntidad, detalle });
const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function rango(req) {
    const h = hoyLocal();
    return { desde: re.test(req.query.desde || '') ? req.query.desde : `${h.slice(0, 8)}01`, hasta: re.test(req.query.hasta || '') ? req.query.hasta : h };
}
const diaAntes = f => { const [y, m, d] = f.split('-').map(Number); const x = new Date(y, m - 1, d - 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

// Contabiliza lo pendiente antes de mostrar un informe (incremental; un error no impide ver lo ya contabilizado).
async function alDia(pool, req) {
    try { return await conta.contabilizar(pool, CLI(req), await quien(req)); }
    catch (e) { return { errores: [e.message] }; }
}
async function saldos(pool, idCli, desde, hasta, porArea = false) {
    const r = await pool.request().input('c', sql.Int, idCli).input('d', sql.VarChar(10), desde || '1900-01-01').input('h', sql.VarChar(10), hasta)
        .query(`SELECT d.CuentaID, ${porArea ? "ISNULL(d.Area, '') AS Area," : ''} SUM(d.Debe) AS Debe, SUM(d.Haber) AS Haber
                FROM AsientoDetalle d JOIN AsientoContable a ON a.AsientoID = d.AsientoID
                WHERE a.ID_Clinica = @c AND a.Estado = 'CONFIRMADO' AND a.Fecha >= CAST(@d AS DATE) AND a.Fecha <= CAST(@h AS DATE)
                GROUP BY d.CuentaID${porArea ? ", ISNULL(d.Area, '')" : ''}`);
    return r.recordset;
}
async function plan(pool, idCli) {
    return (await pool.request().input('c', sql.Int, idCli).query(`
        SELECT CuentaID, ID_Clinica, Codigo, Nombre, Tipo, Naturaleza, CuentaPadreID, Nivel, EsMovimiento, Estado
        FROM PlanCuentas WHERE ID_Clinica IS NULL OR ID_Clinica = @c ORDER BY Codigo`)).recordset;
}
const ordenCodigo = (a, b) => a.Codigo.localeCompare(b.Codigo, 'es', { numeric: true });
// Saldo según el tipo: activos y gastos deudores; pasivo, patrimonio e ingresos acreedores.
const saldoNatural = (tipo, debe, haber) => (tipo === 'ACTIVO' || tipo === 'GASTO') ? debe - haber : haber - debe;

const ver = requierePermiso('contabilidad', 'ver'), crear = requierePermiso('contabilidad', 'crear'), editar = requierePermiso('contabilidad', 'editar');

// ---------- ESTADO, CONCILIACIÓN Y ARRANQUE ----------
router.get('/estado', ver, async (req, res) => {
    try {
        const pool = await getConnection(), idCli = CLI(req);
        const corrida = await alDia(pool, req);
        const ctx = await conta.contexto(pool, idCli);
        const tot = await pool.request().input('c', sql.Int, idCli).query(`
            SELECT COUNT(*) AS Asientos, ISNULL(SUM(CASE WHEN Estado = 'ANULADO' THEN 1 ELSE 0 END), 0) AS Anulados,
                   FORMAT(MAX(Fecha), 'yyyy-MM-dd') AS Ultimo FROM AsientoContable WHERE ID_Clinica = @c`);
        const s = await saldos(pool, idCli, null, ctx.hoy);
        const saldoDe = clave => { const c = ctx.porClave[clave]; if (!c) return 0; const x = s.find(y => y.CuentaID === c.CuentaID); return x ? conta.r2(Number(x.Debe) - Number(x.Haber)) : 0; };
        // Lo que dice la operación (para comparar con la contabilidad)
        const op = (await pool.request().input('c', sql.Int, idCli).query(`
            SELECT
              ISNULL((${conta.SQL_VALOR_INVENTARIO}), 0) AS Inventario,
              ISNULL((SELECT SUM(t.Saldo_Pendiente) FROM Tratamientos_Plan t JOIN Pacientes p ON p.ID_Paciente = t.ID_Paciente
                      WHERE t.Saldo_Pendiente > 0.009 AND ISNULL(t.Estado_Tratamiento, '') NOT IN ('ANULADO', 'CANCELADO')), 0) AS PorCobrarPacientes,
              ISNULL((SELECT SUM(t.Saldo_Convenio) FROM Tratamientos_Plan t WHERE ISNULL(t.Saldo_Convenio, 0) > 0.009), 0) AS PorCobrarConvenios,
              CAST(0 AS DECIMAL(18,2)) AS HospSinCaja,
              (SELECT COUNT(*) FROM Caja WHERE ID_Clinica = @c AND Observaciones LIKE 'CIERRE AUTOM%' AND Fecha_Apertura >= DATEADD(day, -60, GETDATE())) AS CajasSinArqueo,
              (SELECT COUNT(*) FROM Gastos_Eliminados WHERE ID_Clinica = @c AND Fecha_Eliminacion >= DATEADD(day, -30, GETDATE())) AS GastosEliminados30d,
              (SELECT COUNT(*) FROM Inventario_Movimientos k LEFT JOIN Inventario i ON i.ID_Item = k.ID_Item
                WHERE ISNULL(k.ID_Clinica, i.ID_Clinica) = @c AND k.Tipo_Movimiento <> 'CONSUMO' AND COALESCE(k.Costo_Unitario, NULLIF(i.Precio_Unitario, 0)) IS NULL) AS MovimientosSinCosto,
              (SELECT COUNT(*) FROM Gastos g WHERE g.ID_Clinica = @c AND g.Tipo LIKE 'Egreso%' AND NOT EXISTS (SELECT 1 FROM Gastos_Categorias x WHERE x.Nombre_Categoria = g.Categoria AND x.ID_Cuenta_Contable IS NOT NULL)) AS GastosSinCuenta`)).recordset[0];
        const cl = await pool.request().input('c', sql.Int, idCli).query('SELECT Nombre_Clinica, RUC FROM Clinicas WHERE ID_Clinica = @c');
        res.json({
            id_clinica: idCli, clinica: cl.recordset[0] ? `${cl.recordset[0].Nombre_Clinica} · RUC ${cl.recordset[0].RUC || ''}` : '', inicio: ctx.inicio, hoy: ctx.hoy, asientos: tot.recordset[0], corrida, cerrados: [...ctx.cerrados].sort(),
            conciliacion: {
                inventarioContable: saldoDe('INVENTARIO'), inventarioOperativo: conta.r2(op.Inventario),
                caja: saldoDe('TESORERIA_EFECTIVO'), bancos: saldoDe('TESORERIA_TRANSFERENCIA'), tarjetas: saldoDe('TESORERIA_TARJETA'),
                cxc: saldoDe('CXC_CLIENTES'), proveedores: -saldoDe('PROVEEDORES'), ivaPorPagar: conta.r2(-saldoDe('IVA_VENTAS') - saldoDe('IVA_COMPRAS')),
                inventarioPorLiquidar: -saldoDe('INVENTARIO_POR_LIQUIDAR'), gastoGeneral: saldoDe('GASTO_GENERAL'),
                porCobrarPacientes: conta.r2(op.PorCobrarPacientes), porCobrarConvenios: conta.r2(op.PorCobrarConvenios), hospSinCaja: conta.r2(op.HospSinCaja),
                cajasSinArqueo: op.CajasSinArqueo, gastosEliminados30d: op.GastosEliminados30d, movimientosSinCosto: op.MovimientosSinCosto, gastosSinCuenta: op.GastosSinCuenta
            }
        });
    } catch (e) { fail(res, e); }
});

router.post('/iniciar', crear, async (req, res) => {
    try {
        const pool = await getConnection();
        const r = await conta.iniciar(pool, CLI(req), req.body && req.body.fecha, await quien(req));
        await audit(req, 'INICIAR_CONTABILIDAD', CLI(req), { fecha: req.body.fecha, inventario: r.inventario });
        const corrida = await alDia(pool, req);
        res.json({ status: 'Success', ...r, corrida });
    } catch (e) { fail(res, e); }
});

router.post('/contabilizar', crear, async (req, res) => {
    try {
        const r = await conta.contabilizar(await getConnection(), CLI(req), { ...(await quien(req)), hasta: req.body && req.body.hasta });
        if (r.asientos || r.anulados || r.revertidos) await audit(req, 'CONTABILIZAR', CLI(req), r);
        res.json(r);
    } catch (e) { fail(res, e); }
});

router.post('/reprocesar', editar, async (req, res) => {
    try {
        const r = await conta.reprocesar(await getConnection(), CLI(req), req.body && req.body.desde, await quien(req), { hasta: req.body && req.body.hasta });
        await audit(req, 'REPROCESAR_CONTABILIDAD', CLI(req), { desde: req.body.desde, ...r });
        res.json(r);
    } catch (e) { fail(res, e); }
});

// ---------- PLAN DE CUENTAS ----------
router.get('/plan', ver, async (req, res) => {
    try { res.json({ cuentas: await plan(await getConnection(), CLI(req)) }); } catch (e) { fail(res, e); }
});

router.post('/cuenta', editar, async (req, res) => {
    const codigo = String((req.body || {}).Codigo || '').trim(), nombre = String((req.body || {}).Nombre || '').trim().toUpperCase();
    if (!/^\d+(\.\d+)*$/.test(codigo)) return res.status(400).json({ status: 'Error', message: 'El código debe ser numérico con puntos (p. ej. 5.2.18).' });
    if (!nombre) return res.status(400).json({ status: 'Error', message: 'Escriba el nombre de la cuenta.' });
    try {
        const pool = await getConnection();
        const padre = await pool.request().input('c', sql.NVarChar(30), codigo).query(`
            SELECT TOP 1 CuentaID, Codigo, Tipo, Naturaleza FROM PlanCuentas WHERE ID_Clinica IS NULL AND @c LIKE Codigo + '.%' ORDER BY LEN(Codigo) DESC`);
        if (!padre.recordset.length) return res.status(400).json({ status: 'Error', message: 'La cuenta necesita una cuenta padre existente (p. ej. 5.2 para 5.2.18).' });
        const p = padre.recordset[0];
        const tipo = ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO'].includes(req.body.Tipo) ? req.body.Tipo : p.Tipo;
        const nat = ['DEUDORA', 'ACREEDORA'].includes(req.body.Naturaleza) ? req.body.Naturaleza : p.Naturaleza;
        const r = await pool.request().input('c', sql.NVarChar(30), codigo).input('n', sql.NVarChar(200), nombre).input('t', sql.NVarChar(20), tipo)
            .input('na', sql.NVarChar(10), nat).input('p', sql.Int, p.CuentaID).input('nv', sql.Int, codigo.split('.').length)
            .query(`INSERT INTO PlanCuentas (ID_Clinica, Codigo, Nombre, Tipo, Naturaleza, CuentaPadreID, Nivel, EsMovimiento)
                    OUTPUT INSERTED.CuentaID VALUES (NULL, @c, @n, @t, @na, @p, @nv, 1);
                    UPDATE PlanCuentas SET EsMovimiento = 0 WHERE CuentaID = @p AND NOT EXISTS (SELECT 1 FROM AsientoDetalle WHERE CuentaID = @p)
                      AND NOT EXISTS (SELECT 1 FROM ConfiguracionContable WHERE CuentaID = @p) AND NOT EXISTS (SELECT 1 FROM Gastos_Categorias WHERE ID_Cuenta_Contable = @p);`);
        await audit(req, 'CREAR_CUENTA', r.recordset[0].CuentaID, { codigo, nombre, tipo, naturaleza: nat });
        res.json({ status: 'Success', cuentaId: r.recordset[0].CuentaID });
    } catch (e) {
        if (e.number === 2601 || e.number === 2627) return res.status(400).json({ status: 'Error', message: 'Ya existe una cuenta con ese código.' });
        fail(res, e);
    }
});

router.put('/cuenta/:id', editar, async (req, res) => {
    const nombre = req.body && req.body.Nombre != null ? String(req.body.Nombre).trim().toUpperCase() : null;
    const estado = req.body && req.body.Estado != null ? (req.body.Estado ? 1 : 0) : null;
    try {
        const pool = await getConnection();
        if (estado === 0) {
            const uso = await pool.request().input('c', sql.Int, req.params.id).query(`
                SELECT (SELECT COUNT(*) FROM ConfiguracionContable WHERE CuentaID = @c) + (SELECT COUNT(*) FROM Gastos_Categorias WHERE ID_Cuenta_Contable = @c) AS n`);
            if (uso.recordset[0].n) return res.status(400).json({ status: 'Error', message: 'La cuenta está asignada a asientos automáticos o a una categoría de gastos: cambie esa asignación antes de desactivarla.' });
        }
        const r = await pool.request().input('c', sql.Int, req.params.id).input('n', sql.NVarChar(200), nombre || null).input('e', sql.Bit, estado)
            .query(`UPDATE PlanCuentas SET Nombre = ISNULL(@n, Nombre), Estado = ISNULL(@e, Estado)
                    OUTPUT DELETED.Codigo, DELETED.Nombre AS Antes, INSERTED.Nombre, INSERTED.Estado WHERE CuentaID = @c`);
        if (!r.recordset.length) return res.status(404).json({ status: 'Error', message: 'Cuenta no encontrada.' });
        await audit(req, 'EDITAR_CUENTA', req.params.id, r.recordset[0]);
        res.json({ status: 'Success' });
    } catch (e) { fail(res, e); }
});

// ---------- CUENTAS AUTOMÁTICAS Y CATEGORÍAS DE GASTOS ----------
router.get('/mapeo', ver, async (req, res) => {
    try {
        const pool = await getConnection(), idCli = CLI(req);
        const claves = await pool.request().input('c', sql.Int, idCli).query(`
            SELECT k.Clave, k.Descripcion, k.ID_Clinica, p.CuentaID, p.Codigo, p.Nombre
            FROM ConfiguracionContable k JOIN PlanCuentas p ON p.CuentaID = k.CuentaID
            WHERE k.ID_Clinica IS NULL OR k.ID_Clinica = @c ORDER BY k.Clave, CASE WHEN k.ID_Clinica IS NULL THEN 1 ELSE 0 END`);
        const vistas = new Map();
        for (const c of claves.recordset) if (!vistas.has(c.Clave)) vistas.set(c.Clave, { ...c, PropiaDeClinica: c.ID_Clinica != null });
        const cats = await pool.request().input('c', sql.Int, idCli).query(`
            SELECT g.ID_Categoria, g.Nombre_Categoria, ISNULL(g.Activo, 1) AS Activo, g.ID_Cuenta_Contable, p.Codigo, p.Nombre AS CuentaNombre,
                   (SELECT COUNT(*) FROM Gastos x WHERE x.Categoria = g.Nombre_Categoria AND x.ID_Clinica = @c) AS Movimientos
            FROM Gastos_Categorias g LEFT JOIN PlanCuentas p ON p.CuentaID = g.ID_Cuenta_Contable
            ORDER BY ISNULL(g.Activo, 1) DESC, g.Nombre_Categoria`);
        res.json({ claves: [...vistas.values()], categorias: cats.recordset });
    } catch (e) { fail(res, e); }
});

router.put('/mapeo', editar, async (req, res) => {
    const idCli = CLI(req), clave = String((req.body || {}).Clave || ''), cuentaId = parseInt((req.body || {}).CuentaID, 10), soloClinica = !!(req.body || {}).SoloEstaClinica;
    try {
        const pool = await getConnection();
        const c = await pool.request().input('c', sql.Int, cuentaId).input('cl', sql.Int, idCli)
            .query('SELECT Codigo, EsMovimiento, Estado FROM PlanCuentas WHERE CuentaID = @c AND (ID_Clinica IS NULL OR ID_Clinica = @cl)');
        if (!c.recordset.length || !c.recordset[0].EsMovimiento || !c.recordset[0].Estado) return res.status(400).json({ status: 'Error', message: 'Elija una cuenta de movimiento activa.' });
        const ex = await pool.request().input('k', sql.NVarChar(40), clave).query('SELECT TOP 1 Descripcion FROM ConfiguracionContable WHERE Clave = @k');
        if (!ex.recordset.length) return res.status(400).json({ status: 'Error', message: 'Clave desconocida.' });
        await pool.request().input('k', sql.NVarChar(40), clave).input('c', sql.Int, cuentaId).input('s', sql.Int, soloClinica ? idCli : null)
            .input('d', sql.NVarChar(200), ex.recordset[0].Descripcion).query(`
                IF EXISTS (SELECT 1 FROM ConfiguracionContable WHERE Clave = @k AND ((@s IS NULL AND ID_Clinica IS NULL) OR ID_Clinica = @s))
                    UPDATE ConfiguracionContable SET CuentaID = @c WHERE Clave = @k AND ((@s IS NULL AND ID_Clinica IS NULL) OR ID_Clinica = @s)
                ELSE INSERT INTO ConfiguracionContable (ID_Clinica, Clave, CuentaID, Descripcion) VALUES (@s, @k, @c, @d)`);
        await audit(req, 'CUENTA_AUTOMATICA', clave, { cuenta: c.recordset[0].Codigo, soloClinica });
        res.json({ status: 'Success' });
    } catch (e) { fail(res, e); }
});

router.put('/categoria/:id/cuenta', editar, async (req, res) => {
    const cuentaId = req.body && req.body.CuentaID ? parseInt(req.body.CuentaID, 10) : null;
    try {
        const pool = await getConnection();
        if (cuentaId) {
            const c = await pool.request().input('c', sql.Int, cuentaId).query('SELECT EsMovimiento, Estado FROM PlanCuentas WHERE CuentaID = @c');
            if (!c.recordset.length || !c.recordset[0].EsMovimiento || !c.recordset[0].Estado) return res.status(400).json({ status: 'Error', message: 'Elija una cuenta de movimiento activa.' });
        }
        const r = await pool.request().input('g', sql.Int, req.params.id).input('c', sql.Int, cuentaId)
            .query('UPDATE Gastos_Categorias SET ID_Cuenta_Contable = @c OUTPUT INSERTED.Nombre_Categoria WHERE ID_Categoria = @g');
        if (!r.recordset.length) return res.status(404).json({ status: 'Error', message: 'Categoría no encontrada.' });
        await audit(req, 'CUENTA_CATEGORIA_GASTO', req.params.id, { categoria: r.recordset[0].Nombre_Categoria, cuenta: cuentaId });
        res.json({ status: 'Success' });
    } catch (e) { fail(res, e); }
});

// ---------- ASIENTOS ----------
router.get('/asientos', ver, async (req, res) => {
    const { desde, hasta } = rango(req);
    try {
        const pool = await getConnection();
        await alDia(pool, req);
        const r = await pool.request().input('c', sql.Int, CLI(req)).input('d', sql.VarChar(10), desde).input('h', sql.VarChar(10), hasta)
            .input('o', sql.NVarChar(20), req.query.origen || null).input('b', sql.NVarChar(100), req.query.buscar ? `%${req.query.buscar}%` : null)
            .query(`SELECT TOP 2000 a.AsientoID, a.Numero, FORMAT(a.Fecha, 'yyyy-MM-dd') AS Fecha, a.TipoDocumento, a.Referencia, a.Glosa,
                           a.Origen, a.OrigenID, a.TotalDebe, a.Estado, a.NombreUsuario, a.RevierteAsientoID, a.MotivoAnulacion, a.AnuladoPor,
                           (SELECT TOP 1 r.Numero FROM AsientoContable r WHERE r.RevierteAsientoID = a.AsientoID AND r.Estado = 'CONFIRMADO') AS RevertidoPor
                    FROM AsientoContable a
                    WHERE a.ID_Clinica = @c AND a.Fecha >= CAST(@d AS DATE) AND a.Fecha <= CAST(@h AS DATE)
                      AND (@o IS NULL OR a.Origen = @o) AND (@b IS NULL OR a.Glosa LIKE @b OR a.Referencia LIKE @b)
                    ORDER BY a.Fecha DESC, a.Numero DESC`);
        res.json({ desde, hasta, items: r.recordset });
    } catch (e) { fail(res, e); }
});

// Libro diario: asientos con sus líneas (para imprimir)
router.get('/diario', ver, async (req, res) => {
    const { desde, hasta } = rango(req);
    try {
        const pool = await getConnection();
        await alDia(pool, req);
        const r = await pool.request().input('c', sql.Int, CLI(req)).input('d', sql.VarChar(10), desde).input('h', sql.VarChar(10), hasta).query(`
            SELECT a.AsientoID, a.Numero, FORMAT(a.Fecha, 'yyyy-MM-dd') AS Fecha, a.Glosa, a.Origen, a.Referencia,
                   d.Codigo, d.CuentaNombre, d.Debe, d.Haber, d.Glosa AS Detalle, d.Area
            FROM AsientoContable a JOIN AsientoDetalle d ON d.AsientoID = a.AsientoID
            WHERE a.ID_Clinica = @c AND a.Estado = 'CONFIRMADO' AND a.Fecha >= CAST(@d AS DATE) AND a.Fecha <= CAST(@h AS DATE)
            ORDER BY a.Fecha, a.Numero, d.Orden`);
        const asientos = [];
        for (const x of r.recordset) {
            let a = asientos[asientos.length - 1];
            if (!a || a.AsientoID !== x.AsientoID) { a = { AsientoID: x.AsientoID, Numero: x.Numero, Fecha: x.Fecha, Glosa: x.Glosa, Origen: x.Origen, Referencia: x.Referencia, lineas: [] }; asientos.push(a); }
            a.lineas.push({ Codigo: x.Codigo, Cuenta: x.CuentaNombre, Debe: Number(x.Debe), Haber: Number(x.Haber), Detalle: x.Detalle, Area: x.Area });
        }
        const tD = conta.r2(r.recordset.reduce((s, x) => s + Number(x.Debe), 0)), tH = conta.r2(r.recordset.reduce((s, x) => s + Number(x.Haber), 0));
        res.json({ desde, hasta, asientos, totales: { Debe: tD, Haber: tH, cuadra: tD === tH } });
    } catch (e) { fail(res, e); }
});

router.get('/asiento/:id', ver, async (req, res) => {
    try {
        const pool = await getConnection();
        const a = await pool.request().input('a', sql.Int, req.params.id).input('c', sql.Int, CLI(req)).query(`
            SELECT AsientoID, Numero, FORMAT(Fecha, 'yyyy-MM-dd') AS Fecha, TipoDocumento, Referencia, Glosa, Origen, OrigenID,
                   TotalDebe, TotalHaber, Estado, NombreUsuario, FORMAT(FechaCreacion, 'dd/MM/yyyy HH:mm') AS Creado,
                   AnuladoPor, FORMAT(FechaAnulacion, 'dd/MM/yyyy HH:mm') AS FechaAnulacion, MotivoAnulacion, RevierteAsientoID,
                   (SELECT TOP 1 r.Numero FROM AsientoContable r WHERE r.RevierteAsientoID = AsientoContable.AsientoID AND r.Estado = 'CONFIRMADO') AS RevertidoPor
            FROM AsientoContable WHERE AsientoID = @a AND ID_Clinica = @c`);
        if (!a.recordset.length) return res.status(404).json({ status: 'Error', message: 'Asiento no encontrado.' });
        const d = await pool.request().input('a', sql.Int, req.params.id)
            .query('SELECT Codigo, CuentaNombre, Debe, Haber, Glosa, Area FROM AsientoDetalle WHERE AsientoID = @a ORDER BY Orden');
        res.json({ asiento: a.recordset[0], lineas: d.recordset });
    } catch (e) { fail(res, e); }
});

router.post('/asiento', crear, async (req, res) => {
    try {
        const r = await conta.asientoManual(await getConnection(), CLI(req), req.body || {}, await quien(req));
        await audit(req, 'ASIENTO_MANUAL', r.asientoId, { numero: r.numero, total: r.total, glosa: req.body.glosa });
        res.json({ status: 'Success', ...r });
    } catch (e) { fail(res, e); }
});

router.post('/asiento/:id/anular', editar, async (req, res) => {
    const motivo = String((req.body || {}).motivo || '').trim();
    if (motivo.length < 5) return res.status(400).json({ status: 'Error', message: 'Escriba el motivo.' });
    try {
        const pool = await getConnection();
        const o = await pool.request().input('a', sql.Int, req.params.id).input('c', sql.Int, CLI(req)).query('SELECT Origen, Numero FROM AsientoContable WHERE AsientoID = @a AND ID_Clinica = @c');
        if (!o.recordset.length) return res.status(404).json({ status: 'Error', message: 'Asiento no encontrado.' });
        if (conta.ORIGENES_AUTO.includes(o.recordset[0].Origen))
            return res.status(400).json({ status: 'Error', message: 'Es un asiento automático: corrija el documento de origen (cobro, gasto, inventario) o use "Rehacer desde"; si el periodo está cerrado, revierta.' });
        await conta.anular(pool, await conta.contexto(pool, CLI(req)), parseInt(req.params.id, 10), motivo, await quien(req));
        await audit(req, 'ANULAR_ASIENTO', req.params.id, { numero: o.recordset[0].Numero, motivo });
        res.json({ status: 'Success' });
    } catch (e) { fail(res, e); }
});

router.post('/asiento/:id/revertir', editar, async (req, res) => {
    const motivo = String((req.body || {}).motivo || '').trim();
    if (motivo.length < 5) return res.status(400).json({ status: 'Error', message: 'Escriba el motivo.' });
    try {
        const pool = await getConnection(), ctx = await conta.contexto(pool, CLI(req));
        const o = await pool.request().input('a', sql.Int, req.params.id).input('c', sql.Int, CLI(req)).query(`SELECT Origen, FORMAT(Fecha, 'yyyy-MM') AS Mes FROM AsientoContable WHERE AsientoID = @a AND ID_Clinica = @c`);
        if (!o.recordset.length) return res.status(404).json({ status: 'Error', message: 'Asiento no encontrado.' });
        // Un asiento automático de un periodo ABIERTO no se revierte a mano: se corrige el documento de origen (o "Rehacer desde")
        if (conta.ORIGENES_AUTO.includes(o.recordset[0].Origen) && !ctx.cerrados.has(o.recordset[0].Mes))
            return res.status(400).json({ status: 'Error', message: 'Es un asiento automático de un periodo abierto: corrija o anule el documento de origen (cobro, gasto) y la contabilidad se ajusta sola. Revertir a mano solo procede en periodos cerrados.' });
        const r = await conta.revertir(pool, ctx, parseInt(req.params.id, 10), motivo, await quien(req));
        await audit(req, 'REVERTIR_ASIENTO', req.params.id, { reverso: r && r.numero, motivo });
        res.json({ status: 'Success', ...r });
    } catch (e) { fail(res, e); }
});

// ---------- LIBROS E INFORMES ----------
router.get('/mayor', ver, async (req, res) => {
    const { desde, hasta } = rango(req), cuentaId = parseInt(req.query.cuentaId, 10);
    if (!cuentaId) return res.status(400).json({ status: 'Error', message: 'Elija una cuenta.' });
    try {
        const pool = await getConnection(), idCli = CLI(req);
        await alDia(pool, req);
        const c = await pool.request().input('k', sql.Int, cuentaId).query('SELECT CuentaID, Codigo, Nombre, Tipo, Naturaleza FROM PlanCuentas WHERE CuentaID = @k');
        if (!c.recordset.length) return res.status(404).json({ status: 'Error', message: 'Cuenta no encontrada.' });
        const cta = c.recordset[0];
        const ini = await pool.request().input('c', sql.Int, idCli).input('k', sql.Int, cuentaId).input('d', sql.VarChar(10), desde).query(`
            SELECT ISNULL(SUM(d.Debe), 0) AS Debe, ISNULL(SUM(d.Haber), 0) AS Haber
            FROM AsientoDetalle d JOIN AsientoContable a ON a.AsientoID = d.AsientoID
            WHERE a.ID_Clinica = @c AND a.Estado = 'CONFIRMADO' AND d.CuentaID = @k AND a.Fecha < CAST(@d AS DATE)`);
        const mov = await pool.request().input('c', sql.Int, idCli).input('k', sql.Int, cuentaId).input('d', sql.VarChar(10), desde).input('h', sql.VarChar(10), hasta).query(`
            SELECT TOP 5000 a.AsientoID, a.Numero, FORMAT(a.Fecha, 'yyyy-MM-dd') AS Fecha, a.Glosa, a.Origen, d.Glosa AS Detalle, d.Debe, d.Haber, d.Area
            FROM AsientoDetalle d JOIN AsientoContable a ON a.AsientoID = d.AsientoID
            WHERE a.ID_Clinica = @c AND a.Estado = 'CONFIRMADO' AND d.CuentaID = @k AND a.Fecha >= CAST(@d AS DATE) AND a.Fecha <= CAST(@h AS DATE)
            ORDER BY a.Fecha, a.Numero, d.Orden`);
        const deudora = cta.Naturaleza === 'DEUDORA';
        let saldo = deudora ? ini.recordset[0].Debe - ini.recordset[0].Haber : ini.recordset[0].Haber - ini.recordset[0].Debe;
        const saldoInicial = conta.r2(saldo);
        const items = mov.recordset.map(m => { saldo += deudora ? m.Debe - m.Haber : m.Haber - m.Debe; return { ...m, Saldo: conta.r2(saldo) }; });
        res.json({ cuenta: cta, desde, hasta, saldoInicial, saldoFinal: conta.r2(saldo), items });
    } catch (e) { fail(res, e); }
});

router.get('/comprobacion', ver, async (req, res) => {
    const { desde, hasta } = rango(req);
    try {
        const pool = await getConnection(), idCli = CLI(req);
        await alDia(pool, req);
        const [cuentas, antes, periodo] = await Promise.all([plan(pool, idCli), saldos(pool, idCli, null, diaAntes(desde)), saldos(pool, idCli, desde, hasta)]);
        const filas = []; let tD = 0, tH = 0;
        for (const c of cuentas) {
            const a = antes.find(x => x.CuentaID === c.CuentaID), p = periodo.find(x => x.CuentaID === c.CuentaID);
            if (!a && !p) continue;
            const si = a ? Number(a.Debe) - Number(a.Haber) : 0, d = p ? Number(p.Debe) : 0, h = p ? Number(p.Haber) : 0;
            tD += d; tH += h;
            filas.push({ CuentaID: c.CuentaID, Codigo: c.Codigo, Nombre: c.Nombre, Tipo: c.Tipo, SaldoInicial: conta.r2(si), Debe: conta.r2(d), Haber: conta.r2(h), SaldoFinal: conta.r2(si + d - h) });
        }
        res.json({ desde, hasta, filas, totales: { Debe: conta.r2(tD), Haber: conta.r2(tH), cuadra: conta.r2(tD) === conta.r2(tH) } });
    } catch (e) { fail(res, e); }
});

// Estado de resultados por ÁREA DE SERVICIO (odontología, otras especialidades, administración)
router.get('/resultados', ver, async (req, res) => {
    const { desde, hasta } = rango(req);
    try {
        const pool = await getConnection(), idCli = CLI(req);
        await alDia(pool, req);
        const [cuentas, s] = await Promise.all([plan(pool, idCli), saldos(pool, idCli, desde, hasta, true)]);
        const porCuenta = new Map(), areas = new Set();
        for (const x of s) {
            const c = cuentas.find(k => k.CuentaID === x.CuentaID);
            if (!c || (c.Tipo !== 'INGRESO' && c.Tipo !== 'GASTO')) continue;
            if (!porCuenta.has(c.CuentaID)) porCuenta.set(c.CuentaID, { CuentaID: c.CuentaID, Codigo: c.Codigo, Nombre: c.Nombre, Tipo: c.Tipo, areas: {}, Total: 0 });
            const f = porCuenta.get(c.CuentaID), v = conta.r2(saldoNatural(c.Tipo, Number(x.Debe), Number(x.Haber))), k = x.Area || 'GENERAL';
            areas.add(k);
            f.areas[k] = conta.r2((f.areas[k] || 0) + v); f.Total = conta.r2(f.Total + v);
        }
        const filas = [...porCuenta.values()].sort(ordenCodigo);
        const suma = (tipo, k, pref) => conta.r2(filas.filter(f => f.Tipo === tipo && (!pref || f.Codigo.startsWith(pref))).reduce((a, f) => a + (k == null ? f.Total : (f.areas[k] || 0)), 0));
        const cols = [...areas].sort((a, b) => (a === 'GENERAL') - (b === 'GENERAL') || a.localeCompare(b));
        const resumen = cols.map(k => ({ Area: k, Ingresos: suma('INGRESO', k), Costos: suma('GASTO', k, '5.1'), Gastos: suma('GASTO', k, '5.2'), Resultado: conta.r2(suma('INGRESO', k) - suma('GASTO', k)) }));
        const ingOp = suma('INGRESO', null, '4.1'), costos = suma('GASTO', null, '5.1');
        res.json({ desde, hasta, areas: cols, filas, resumen,
            totales: { IngresosOperacionales: ingOp, OtrosIngresos: suma('INGRESO', null, '4.2'), Ingresos: suma('INGRESO'), Costos: costos,
                       UtilidadBruta: conta.r2(ingOp - costos), GastosOperacionales: suma('GASTO', null, '5.2'), Gastos: suma('GASTO'),
                       Resultado: conta.r2(suma('INGRESO') - suma('GASTO')) } });
    } catch (e) { fail(res, e); }
});

router.get('/balance', ver, async (req, res) => {
    const hasta = re.test(req.query.hasta || '') ? req.query.hasta : hoyLocal();
    try {
        const pool = await getConnection(), idCli = CLI(req);
        await alDia(pool, req);
        const [cuentas, s] = await Promise.all([plan(pool, idCli), saldos(pool, idCli, null, hasta)]);
        const grupos = { ACTIVO: [], PASIVO: [], PATRIMONIO: [] }; let ingresos = 0, gastos = 0;
        for (const x of s) {
            const c = cuentas.find(k => k.CuentaID === x.CuentaID); if (!c) continue;
            const v = conta.r2(saldoNatural(c.Tipo, Number(x.Debe), Number(x.Haber)));
            if (c.Tipo === 'INGRESO') ingresos += v; else if (c.Tipo === 'GASTO') gastos += v;
            else if (v) grupos[c.Tipo].push({ CuentaID: c.CuentaID, Codigo: c.Codigo, Nombre: c.Nombre, Saldo: v });
        }
        for (const g of Object.values(grupos)) g.sort(ordenCodigo);
        const tot = t => conta.r2(grupos[t].reduce((a, x) => a + x.Saldo, 0)), resultado = conta.r2(ingresos - gastos);
        res.json({ hasta, grupos, resultado, totales: { Activo: tot('ACTIVO'), Pasivo: tot('PASIVO'), Patrimonio: tot('PATRIMONIO'),
            PasivoPatrimonio: conta.r2(tot('PASIVO') + tot('PATRIMONIO') + resultado), cuadra: tot('ACTIVO') === conta.r2(tot('PASIVO') + tot('PATRIMONIO') + resultado) } });
    } catch (e) { fail(res, e); }
});

// ---------- PERIODOS ----------
router.get('/periodos', ver, async (req, res) => {
    try {
        const r = await (await getConnection()).request().input('c', sql.Int, CLI(req)).query(`
            SELECT PeriodoID, Anio, Mes, Estado, FORMAT(FechaCierre, 'dd/MM/yyyy HH:mm') AS FechaCierre, NombreUsuario, Observacion,
                   FORMAT(FechaReapertura, 'dd/MM/yyyy HH:mm') AS FechaReapertura, ReabiertoPor, MotivoReapertura
            FROM PeriodosContables WHERE ID_Clinica = @c ORDER BY Anio DESC, Mes DESC`);
        res.json({ items: r.recordset });
    } catch (e) { fail(res, e); }
});

router.post('/periodo/cerrar', editar, async (req, res) => {
    const idCli = CLI(req), anio = parseInt((req.body || {}).anio, 10), mes = parseInt((req.body || {}).mes, 10);
    if (!(anio > 2000) || !(mes >= 1 && mes <= 12)) return res.status(400).json({ status: 'Error', message: 'Periodo inválido.' });
    try {
        const pool = await getConnection(), ctx = await conta.contexto(pool, idCli), q = await quien(req);
        const ultimo = `${anio}-${String(mes).padStart(2, '0')}-${String(new Date(anio, mes, 0).getDate()).padStart(2, '0')}`;
        if (!ctx.inicio) return res.status(400).json({ status: 'Error', message: 'Primero inicie la contabilidad de la clínica.' });
        if (ultimo >= ctx.hoy) return res.status(400).json({ status: 'Error', message: 'Solo se cierra un mes que ya terminó.' });
        // Todo lo del mes queda contabilizado antes de cerrarlo.
        const corrida = await conta.contabilizar(pool, idCli, { ...q, hasta: ultimo });
        if (corrida.errores.length) return res.status(400).json({ status: 'Error', message: `Hay documentos que no se pudieron contabilizar: ${corrida.errores.slice(0, 3).join(' · ')}`, errores: corrida.errores });
        // Cajas del mes todavía abiertas: el arqueo cambiaría el mes cerrado.
        const abiertas = await pool.request().input('c', sql.Int, idCli).input('f', sql.VarChar(10), ultimo)
            .query(`SELECT COUNT(*) AS n FROM Caja WHERE ID_Clinica = @c AND Estado = 'ABIERTA' AND Fecha_Apertura < DATEADD(day, 1, CAST(@f AS DATE))`);
        if (abiertas.recordset[0].n) return res.status(400).json({ status: 'Error', message: `Hay ${abiertas.recordset[0].n} caja(s) de ese mes todavía abierta(s): ciérrelas (arqueo) antes de cerrar el periodo.` });
        await pool.request().input('c', sql.Int, idCli).input('y', sql.Int, anio).input('m', sql.Int, mes)
            .input('u', sql.NVarChar(100), q.nombreUsuario).input('o', sql.NVarChar(300), (req.body || {}).observacion || null).query(`
            IF EXISTS (SELECT 1 FROM PeriodosContables WHERE ID_Clinica = @c AND Anio = @y AND Mes = @m)
                UPDATE PeriodosContables SET Estado = 'CERRADO', FechaCierre = GETDATE(), NombreUsuario = @u, Observacion = ISNULL(@o, Observacion)
                WHERE ID_Clinica = @c AND Anio = @y AND Mes = @m
            ELSE INSERT INTO PeriodosContables (ID_Clinica, Anio, Mes, Estado, NombreUsuario, Observacion) VALUES (@c, @y, @m, 'CERRADO', @u, @o)`);
        await audit(req, 'CERRAR_PERIODO', `${anio}-${mes}`, { observacion: req.body.observacion || null });
        res.json({ status: 'Success', corrida });
    } catch (e) { fail(res, e); }
});

router.post('/periodo/reabrir', editar, async (req, res) => {
    const anio = parseInt((req.body || {}).anio, 10), mes = parseInt((req.body || {}).mes, 10), motivo = String((req.body || {}).motivo || '').trim();
    if (motivo.length < 10) return res.status(400).json({ status: 'Error', message: 'Explique por qué se reabre el periodo (mínimo 10 caracteres).' });
    try {
        const q = await quien(req);
        const r = await (await getConnection()).request().input('c', sql.Int, CLI(req)).input('y', sql.Int, anio).input('m', sql.Int, mes)
            .input('u', sql.NVarChar(100), q.nombreUsuario).input('mo', sql.NVarChar(300), motivo).query(`
            UPDATE PeriodosContables SET Estado = 'ABIERTO', FechaReapertura = GETDATE(), ReabiertoPor = @u, MotivoReapertura = @mo
            OUTPUT INSERTED.PeriodoID WHERE ID_Clinica = @c AND Anio = @y AND Mes = @m AND Estado = 'CERRADO'`);
        if (!r.recordset.length) return res.status(400).json({ status: 'Error', message: 'Ese periodo no está cerrado.' });
        await audit(req, 'REABRIR_PERIODO', `${anio}-${mes}`, { motivo });
        res.json({ status: 'Success' });
    } catch (e) { fail(res, e); }
});

module.exports = router;

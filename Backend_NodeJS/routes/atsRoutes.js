// ==========================================================
// AMETRA-OS — COMPRAS CON SUSTENTO TRIBUTARIO Y ATS (Anexo Transaccional Simplificado, SRI)   base: /api/ats
// ----------------------------------------------------------
// Registro de compras: cada comprobante del proveedor (factura, nota de venta, liquidación…) con su autorización, bases por
// tarifa, IVA, forma de pago y la RETENCIÓN emitida (IVA por porcentaje y renta con su código AIR). Se pueden traer desde los
// egresos del mes en Ingresos y gastos (precarga; el usuario completa autorización y bases). Nada se borra: se anula con motivo.
// ATS: ventas = facturas ELECTRÓNICAS AUTORIZADAS en producción (agrupadas por cliente; por defecto no se detallan porque el SRI
// ya las tiene), compras = registro del mes con autorización. El XML lo arma services/ats.js (mismo generador que Master Hotel,
// cuyo ATS fue aceptado por el SRI). No se firma ni se envía: se descarga y se sube en el portal del SRI (Anexos → ATS).
// Permiso: módulo 'contabilidad' (por defecto solo el Administrador; se concede en Roles y permisos). El ATS va por RUC: las sedes que comparten RUC se declaran juntas.
// ==========================================================
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getConnection, sql } = require('../config/db');
const { requierePermiso } = require('../middlewares/permisos');
const auditoria = require('../services/auditoriaService');
const ATS = require('../services/ats');

const yo = req => req.usuarioAuth || {};
const CLI = req => {
    const pedida = parseInt(req.query.id_clinica || (req.body && req.body.id_clinica), 10);
    return (parseInt(yo(req).id_rol, 10) === 1 && pedida) ? pedida : (parseInt(yo(req).id_clinica, 10) || 1);
};
const int = v => { const n = parseInt(v, 10); return isNaN(n) ? null : n; };
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const txt = (v, n) => (v == null ? '' : String(v)).trim().slice(0, n);
const dig = v => String(v == null ? '' : v).replace(/\D/g, '');
const err = (http, m) => Object.assign(new Error(m), { http });
const fail = (res, e) => { if (!e.http) console.error('❌ [ATS]:', e.message); res.status(e.http || 500).json({ status: 'Error', message: e.message }); };
const fd = s => { const [a, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d); };
const reF = /^\d{4}-\d{2}-\d{2}$/;

// Tablas de la ficha técnica del ATS (SRI). Códigos usados con más frecuencia en salud; el resto se escribe a mano.
const CATALOGOS = {
    sustento: [['01', 'Crédito tributario para declaración de IVA (servicios y bienes distintos de inventarios y activos fijos)'], ['02', 'Costo o gasto para declaración de impuesto a la renta'],
        ['03', 'Activo fijo – crédito tributario para IVA'], ['04', 'Activo fijo – costo o gasto para impuesto a la renta'], ['05', 'Liquidación de gastos de viaje, hospedaje y alimentación'],
        ['06', 'Inventario – crédito tributario para IVA'], ['07', 'Inventario – costo o gasto para impuesto a la renta'], ['08', 'Valor pagado para solicitar reembolso de gasto (intermediario)'],
        ['09', 'Reembolso por siniestros'], ['10', 'Distribución de dividendos, beneficios o utilidades'], ['00', 'Casos especiales cuyo sustento no aplica en las opciones anteriores']],
    comprobante: [['01', 'Factura'], ['02', 'Nota de venta – RISE / RIMPE'], ['03', 'Liquidación de compra de bienes y prestación de servicios'], ['04', 'Nota de crédito'], ['05', 'Nota de débito'],
        ['09', 'Tiquete de máquina registradora'], ['11', 'Pasajes expedidos por empresas de aviación'], ['12', 'Documentos emitidos por instituciones financieras'], ['19', 'Comprobante de pago de cuotas o aportes'],
        ['20', 'Documentos por servicios administrativos emitidos por instituciones del Estado'], ['21', 'Carta de porte aéreo'], ['41', 'Comprobante de venta emitido por reembolso'], ['47', 'Nota de crédito por reembolso'], ['48', 'Nota de débito por reembolso']],
    forma_pago: [['01', 'Sin utilización del sistema financiero'], ['15', 'Compensación de deudas'], ['16', 'Tarjeta de débito'], ['17', 'Dinero electrónico'], ['18', 'Tarjeta prepago'],
        ['19', 'Tarjeta de crédito'], ['20', 'Otros con utilización del sistema financiero'], ['21', 'Endoso de títulos']],
    ret_iva: [10, 20, 30, 50, 70, 100],
    nota: 'Códigos de la ficha técnica del ATS del SRI. Los porcentajes y códigos de retención en la fuente (AIR) cambian por resolución: se escriben tal como constan en el comprobante de retención emitido.'
};

// Valida y normaliza una compra; devuelve { c, lineas } o lanza err(400)
function leerCompra(b) {
    const c = {
        prov_id: dig(b.prov_identificacion) || txt(b.prov_identificacion, 20), prov_nombre: txt(b.prov_nombre, 300), parte_rel: !!b.parte_relacionada,
        sustento: txt(b.cod_sustento, 2), tipo: txt(b.tipo_comprobante, 2), estab: dig(b.establecimiento).padStart(3, '0').slice(-3),
        pto: dig(b.punto_emision).padStart(3, '0').slice(-3), sec: dig(b.secuencial).padStart(9, '0').slice(-9), aut: dig(b.autorizacion),
        f_emi: txt(b.fecha_emision, 10), f_reg: txt(b.fecha_registro || b.fecha_emision, 10),
        b_no: num(b.base_no_objeto), b_0: num(b.base_0), b_g: num(b.base_gravada), b_ex: num(b.base_exenta), iva: num(b.monto_iva), ice: num(b.monto_ice),
        forma: txt(b.forma_pago || '20', 2), obs: txt(b.observacion, 500),
        r_estab: dig(b.ret_establecimiento), r_pto: dig(b.ret_punto_emision), r_sec: dig(b.ret_secuencial), r_aut: dig(b.ret_autorizacion), r_fecha: txt(b.ret_fecha, 10),
        origen: ['GASTO', 'MANUAL'].includes(b.origen) ? b.origen : 'MANUAL', id_origen: int(b.id_origen)
    };
    const fallos = [];
    if (!c.prov_id || !(/^\d{10}$|^\d{13}$/.test(c.prov_id) || /^[A-Z0-9]{5,20}$/i.test(c.prov_id))) fallos.push('identificación del proveedor (RUC 13, cédula 10 o pasaporte)');
    if (!c.prov_nombre) fallos.push('razón social del proveedor');
    if (!CATALOGOS.sustento.some(x => x[0] === c.sustento)) fallos.push('código de sustento tributario');
    if (!/^\d{2}$/.test(c.tipo)) fallos.push('tipo de comprobante');
    if (!/^\d{9}$/.test(c.sec) || +c.sec === 0) fallos.push('secuencial del comprobante');
    if (![10, 37, 49].includes(c.aut.length)) fallos.push('autorización (10 dígitos si es físico, 49 si es electrónico)');
    if (!reF.test(c.f_emi) || !reF.test(c.f_reg)) fallos.push('fechas de emisión y de registro');
    else if (c.f_reg < c.f_emi) fallos.push('la fecha de registro no puede ser anterior a la de emisión');
    if (!CATALOGOS.forma_pago.some(x => x[0] === c.forma)) fallos.push('forma de pago');
    if ([c.b_no, c.b_0, c.b_g, c.b_ex, c.iva, c.ice].some(v => v < 0)) fallos.push('las bases y el IVA no pueden ser negativos');
    const total = num(c.b_no + c.b_0 + c.b_g + c.b_ex + c.iva + c.ice);
    if (total <= 0) fallos.push('el comprobante no tiene valores');
    if (c.b_g > 0 && c.iva <= 0) fallos.push('hay base gravada sin IVA');
    if (c.b_g === 0 && c.iva > 0) fallos.push('hay IVA sin base gravada');
    if (b.total != null && Math.abs(num(b.total) - total) > 0.02) fallos.push(`el total ($${num(b.total).toFixed(2)}) no cuadra con bases + IVA ($${total.toFixed(2)})`);
    const lineas = (Array.isArray(b.retenciones) ? b.retenciones : []).filter(l => l && num(l.valor) > 0).map(l => ({
        impuesto: l.impuesto === 'IVA' ? 'IVA' : 'RENTA', codigo: txt(l.codigo, 10), base: num(l.base), porcentaje: num(l.porcentaje), valor: num(l.valor) }));
    lineas.forEach((l, i) => {
        if (l.impuesto === 'IVA' && !CATALOGOS.ret_iva.includes(l.porcentaje)) fallos.push(`retención ${i + 1}: el porcentaje de IVA debe ser 10, 20, 30, 50, 70 o 100`);
        if (l.impuesto === 'RENTA' && !l.codigo) fallos.push(`retención ${i + 1}: falta el código de retención en la fuente (AIR)`);
        if (Math.abs(num(l.base * l.porcentaje / 100) - l.valor) > 0.02) fallos.push(`retención ${i + 1}: base × porcentaje no da el valor retenido`);
    });
    if (num(lineas.filter(l => l.impuesto === 'IVA').reduce((s, l) => s + l.valor, 0)) > c.iva + 0.01) fallos.push('la retención de IVA supera el IVA del comprobante');
    if (lineas.length) {
        if (!/^\d{1,3}$/.test(c.r_estab) || !/^\d{1,3}$/.test(c.r_pto) || !c.r_sec || ![10, 37, 49].includes(c.r_aut.length) || !reF.test(c.r_fecha))
            fallos.push('datos del comprobante de retención emitido (establecimiento, punto, secuencial, autorización y fecha)');
        else if (c.r_fecha < c.f_emi) fallos.push('la retención no puede ser anterior al comprobante');
    }
    if (fallos.length) throw err(400, 'Revise: ' + fallos.join('; ') + '.');
    c.total = total;
    return { c, lineas };
}

router.get('/catalogos', requierePermiso('contabilidad', 'ver'), (req, res) => res.json({ status: 'Success', ...CATALOGOS }));

// Compras registradas de un mes (por fecha de registro contable)
router.get('/compras', requierePermiso('contabilidad', 'ver'), async (req, res) => {
    try {
        const anio = int(req.query.anio), mes = int(req.query.mes);
        if (!(anio >= 2000 && mes >= 1 && mes <= 12)) throw err(400, 'Año o mes inválido.');
        const pool = await getConnection();
        const r = await pool.request().input('c', sql.Int, CLI(req)).input('a', sql.Int, anio).input('m', sql.Int, mes).query(`
            SELECT C.*, CONCAT(U.Nombres, ' ', U.Apellidos) AS Usuario,
              (SELECT ISNULL(SUM(Valor),0) FROM SRI_Compra_Retenciones R WHERE R.ID_Compra = C.ID_Compra AND R.Impuesto = 'IVA') AS Ret_IVA,
              (SELECT ISNULL(SUM(Valor),0) FROM SRI_Compra_Retenciones R WHERE R.ID_Compra = C.ID_Compra AND R.Impuesto = 'RENTA') AS Ret_Renta
            FROM SRI_Compras C LEFT JOIN Usuarios U ON U.ID_Usuario = C.ID_Usuario
            WHERE C.ID_Clinica = @c AND YEAR(C.Fecha_Registro_Contable) = @a AND MONTH(C.Fecha_Registro_Contable) = @m ORDER BY C.Fecha_Emision, C.ID_Compra`);
        res.json({ status: 'Success', compras: r.recordset });
    } catch (e) { fail(res, e); }
});

router.get('/compras/:id', requierePermiso('contabilidad', 'ver'), async (req, res) => {
    try {
        const pool = await getConnection();
        const c = (await pool.request().input('i', sql.Int, int(req.params.id)).input('c', sql.Int, CLI(req)).query('SELECT * FROM SRI_Compras WHERE ID_Compra = @i AND ID_Clinica = @c')).recordset[0];
        if (!c) throw err(404, 'Compra no encontrada.');
        c.retenciones = (await pool.request().input('i', sql.Int, c.ID_Compra).query('SELECT * FROM SRI_Compra_Retenciones WHERE ID_Compra = @i ORDER BY ID_Linea')).recordset;
        res.json({ status: 'Success', compra: c });
    } catch (e) { fail(res, e); }
});

// Egresos del mes que aún no están en el registro de compras (para precargar)
router.get('/candidatos', requierePermiso('contabilidad', 'ver'), async (req, res) => {
    try {
        const anio = int(req.query.anio), mes = int(req.query.mes);
        if (!(anio >= 2000 && mes >= 1 && mes <= 12)) throw err(400, 'Año o mes inválido.');
        const pool = await getConnection();
        const far = [];   // AMETRA-OS no tiene farmacia
        const gas = (await pool.request().input('c', sql.Int, CLI(req)).input('a', sql.Int, anio).input('m', sql.Int, mes).query(`
            SELECT G.ID_Gasto AS ID, 'GASTO' AS Origen, G.Referencia AS Documento, G.Fecha, G.Monto AS Total, G.Categoria, G.Descripcion, G.Metodo_Pago
            FROM Gastos G WHERE G.ID_Clinica = @c AND ISNULL(G.Tipo, 'Egreso') NOT LIKE 'Ingreso%' AND YEAR(G.Fecha) = @a AND MONTH(G.Fecha) = @m AND G.Monto > 0
              AND NOT EXISTS (SELECT 1 FROM SRI_Compras S WHERE S.Origen = 'GASTO' AND S.ID_Origen = G.ID_Gasto AND S.Estado = 'REGISTRADA')`)).recordset;
        res.json({ status: 'Success', farmacia: far, gastos: gas });
    } catch (e) { fail(res, e); }
});

router.post('/compras', requierePermiso('contabilidad', 'crear'), async (req, res) => {
    let tx;
    try {
        const { c, lineas } = leerCompra(req.body || {});
        const pool = await getConnection();
        tx = new sql.Transaction(pool); await tx.begin();
        const rq = () => new sql.Request(tx);
        const dup = (await rq().input('c', sql.Int, CLI(req)).input('p', sql.VarChar(20), c.prov_id).input('t', sql.Char(2), c.tipo).input('e', sql.Char(3), c.estab)
            .input('pt', sql.Char(3), c.pto).input('s', sql.VarChar(9), c.sec).query(`SELECT TOP 1 ID_Compra FROM SRI_Compras WITH (UPDLOCK, HOLDLOCK) WHERE ID_Clinica = @c AND Prov_Identificacion = @p
              AND Tipo_Comprobante = @t AND Establecimiento = @e AND Punto_Emision = @pt AND Secuencial = @s AND Estado = 'REGISTRADA'`)).recordset[0];
        if (dup) throw err(409, `Ese comprobante del proveedor ya está registrado (compra N.º ${dup.ID_Compra}).`);
        if (c.id_origen && c.origen !== 'MANUAL') {
            const ya = (await rq().input('o', sql.VarChar(12), c.origen).input('i', sql.Int, c.id_origen).query("SELECT TOP 1 ID_Compra FROM SRI_Compras WHERE Origen = @o AND ID_Origen = @i AND Estado = 'REGISTRADA'")).recordset[0];
            if (ya) throw err(409, `Ese documento de Ingresos y gastos ya pasó al registro (compra N.º ${ya.ID_Compra}).`);
        }
        const tpId = c.prov_id.length === 13 && /^\d+$/.test(c.prov_id) ? '01' : (c.prov_id.length === 10 && /^\d+$/.test(c.prov_id) ? '02' : '03');
        const ins = await rq().input('cl', sql.Int, CLI(req)).input('or', sql.VarChar(12), c.origen).input('io', sql.Int, c.origen === 'MANUAL' ? null : c.id_origen)
            .input('tp', sql.Char(2), tpId).input('pi', sql.VarChar(20), c.prov_id).input('pn', sql.NVarChar(300), c.prov_nombre).input('pr', sql.Bit, c.parte_rel)
            .input('su', sql.Char(2), c.sustento).input('tc', sql.Char(2), c.tipo).input('es', sql.Char(3), c.estab).input('pe', sql.Char(3), c.pto).input('se', sql.VarChar(9), c.sec)
            .input('au', sql.VarChar(49), c.aut).input('fe', sql.Date, fd(c.f_emi)).input('fr', sql.Date, fd(c.f_reg)).input('b1', sql.Decimal(14, 2), c.b_no).input('b2', sql.Decimal(14, 2), c.b_0)
            .input('b3', sql.Decimal(14, 2), c.b_g).input('b4', sql.Decimal(14, 2), c.b_ex).input('iv', sql.Decimal(14, 2), c.iva).input('ic', sql.Decimal(14, 2), c.ice).input('to', sql.Decimal(14, 2), c.total)
            .input('fp', sql.Char(2), c.forma).input('re', sql.Char(3), lineas.length ? c.r_estab.padStart(3, '0') : null).input('rp', sql.Char(3), lineas.length ? c.r_pto.padStart(3, '0') : null)
            .input('rs', sql.VarChar(9), lineas.length ? c.r_sec.padStart(9, '0').slice(-9) : null).input('ra', sql.VarChar(49), lineas.length ? c.r_aut : null)
            .input('rf', sql.Date, lineas.length ? fd(c.r_fecha) : null).input('ob', sql.NVarChar(500), c.obs || null).input('u', sql.Int, yo(req).id_usuario)
            .query(`INSERT INTO SRI_Compras (ID_Clinica, Origen, ID_Origen, Prov_Tipo_Id, Prov_Identificacion, Prov_Nombre, Parte_Relacionada, Cod_Sustento, Tipo_Comprobante, Establecimiento,
                Punto_Emision, Secuencial, Autorizacion, Fecha_Emision, Fecha_Registro_Contable, Base_No_Objeto, Base_0, Base_Gravada, Base_Exenta, Monto_IVA, Monto_ICE, Total, Forma_Pago,
                Ret_Establecimiento, Ret_Punto_Emision, Ret_Secuencial, Ret_Autorizacion, Ret_Fecha, Observacion, ID_Usuario)
                OUTPUT INSERTED.ID_Compra VALUES (@cl, @or, @io, @tp, @pi, @pn, @pr, @su, @tc, @es, @pe, @se, @au, @fe, @fr, @b1, @b2, @b3, @b4, @iv, @ic, @to, @fp, @re, @rp, @rs, @ra, @rf, @ob, @u)`);
        const id = ins.recordset[0].ID_Compra;
        for (const l of lineas) await rq().input('i', sql.Int, id).input('im', sql.VarChar(5), l.impuesto).input('co', sql.VarChar(10), l.codigo || null).input('b', sql.Decimal(14, 2), l.base)
            .input('p', sql.Decimal(6, 2), l.porcentaje).input('v', sql.Decimal(14, 2), l.valor).query('INSERT INTO SRI_Compra_Retenciones (ID_Compra, Impuesto, Codigo, Base, Porcentaje, Valor) VALUES (@i, @im, @co, @b, @p, @v)');
        await tx.commit(); tx = null;
        await auditoria.registrar(req, { accion: 'SRI_COMPRA_REGISTRAR', entidad: 'CONTABILIDAD', idEntidad: id, detalle: { proveedor: c.prov_id, comprobante: `${c.estab}-${c.pto}-${c.sec}`, total: c.total, retenciones: lineas.length } });
        res.json({ status: 'Success', id_compra: id, message: 'Compra registrada para el ATS.' });
    } catch (e) { if (tx) try { await tx.rollback(); } catch (_) {} fail(res, e); }
});

router.post('/compras/:id/anular', requierePermiso('contabilidad', 'eliminar'), async (req, res) => {
    try {
        const motivo = txt(req.body && req.body.motivo, 400);
        if (motivo.length < 10) throw err(400, 'Escriba el motivo de la anulación (mínimo 10 caracteres).');
        const pool = await getConnection();
        const r = await pool.request().input('i', sql.Int, int(req.params.id)).input('c', sql.Int, CLI(req)).input('m', sql.NVarChar(400), motivo).input('u', sql.Int, yo(req).id_usuario)
            .query(`UPDATE SRI_Compras SET Estado = 'ANULADA', Motivo_Anulacion = @m, ID_Usuario_Anula = @u, Fecha_Anulacion = GETDATE() WHERE ID_Compra = @i AND ID_Clinica = @c AND Estado = 'REGISTRADA'`);
        if (!r.rowsAffected[0]) throw err(404, 'La compra no existe o ya está anulada.');
        await auditoria.registrar(req, { accion: 'SRI_COMPRA_ANULAR', entidad: 'CONTABILIDAD', idEntidad: int(req.params.id), detalle: { motivo } });
        res.json({ status: 'Success', message: 'Compra anulada (queda en el registro con su motivo y ya no va al ATS).' });
    } catch (e) { fail(res, e); }
});

// ── ATS ───────────────────────────────────────────────────────────────
const RAIZ = path.join(__dirname, '..');
const leerArchivo = ruta => {
    if (!ruta) return null;
    for (const p of [ruta, path.resolve(ruta), path.join(RAIZ, ruta)]) try { if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8'); } catch (_) {}
    return null;
};
const tag = (x, t) => { const m = x.match(new RegExp(`<${t}>([\\s\\S]*?)<\\/${t}>`)); return m ? m[1].trim() : ''; };
function basesXml(xml) {
    const b = { gravado: 0, cero: 0, noObj: 0, iva: 0, ok: false };
    (xml.match(/<totalImpuesto>[\s\S]*?<\/totalImpuesto>/g) || []).forEach(k => {
        if (tag(k, 'codigo') !== '2') return;
        b.ok = true; const cp = tag(k, 'codigoPorcentaje'), base = parseFloat(tag(k, 'baseImponible')) || 0;
        if (cp === '0') b.cero += base; else if (cp === '6' || cp === '7') b.noObj += base; else b.gravado += base;
        b.iva += parseFloat(tag(k, 'valor')) || 0;
    });
    return b;
}

async function recopilar(req, anio, mes) {
    const pool = await getConnection();
    const cli = (await pool.request().input('c', sql.Int, CLI(req)).query('SELECT ID_Clinica, Nombre_Clinica, RUC FROM Clinicas WHERE ID_Clinica = @c')).recordset[0];
    if (!cli) throw err(404, 'Clínica no encontrada.');
    const ruc = dig(cli.RUC);
    const sedes = ruc ? (await pool.request().input('r', sql.VarChar(20), ruc).query("SELECT ID_Clinica FROM Clinicas WHERE REPLACE(REPLACE(LTRIM(RTRIM(RUC)), '-', ''), ' ', '') = @r")).recordset.map(x => x.ID_Clinica) : [cli.ID_Clinica];
    if (!sedes.includes(cli.ID_Clinica)) sedes.push(cli.ID_Clinica);
    const lista = sedes.join(',');           // enteros de la base: seguro para el IN
    const avisos = [];
    // Ventas
    const fac = (await pool.request().input('a', sql.Int, anio).input('m', sql.Int, mes).query(`
        SELECT ID_Facturacion, Establecimiento, Punto_Emision, Secuencial, Receptor_Identificacion, Receptor_Nombre_RS, Ambiente, Es_Medico_Independiente,
               Ruta_XML_Generado, Ruta_XML_Autorizado, Subtotal_Sin_Impuestos, Base_Imponible_Iva, Valor_Iva, Importe_Total
        FROM Facturacion_Documentos WHERE ID_Clinica IN (${lista}) AND Tipo_Documento = '01' AND Estado_SRI = 'AUTORIZADO'
          AND YEAR(Fecha_Emision) = @a AND MONTH(Fecha_Emision) = @m`)).recordset;
    const grupos = new Map(); let nFact = 0, pruebas = 0, independientes = 0;
    for (const f of fac) {
        if (String(f.Ambiente) !== '2') { pruebas++; continue; }
        if (f.Es_Medico_Independiente) { independientes++; continue; }
        const xml = leerArchivo(f.Ruta_XML_Autorizado) || leerArchivo(f.Ruta_XML_Generado);
        let b = xml ? basesXml(xml) : { ok: false };
        if (!b.ok) {
            const iva = parseFloat(f.Valor_Iva) || 0;
            b = iva > 0 ? { gravado: parseFloat(f.Base_Imponible_Iva) || 0, cero: Math.max(0, (parseFloat(f.Subtotal_Sin_Impuestos) || 0) - (parseFloat(f.Base_Imponible_Iva) || 0)), noObj: 0, iva }
                : { gravado: 0, cero: parseFloat(f.Subtotal_Sin_Impuestos) || parseFloat(f.Importe_Total) || 0, noObj: 0, iva: 0 };
            if (!xml) avisos.push(`Factura ${f.Establecimiento}-${f.Punto_Emision}-${f.Secuencial}: no se encontró su XML; las bases se tomaron de la base de datos.`);
        }
        const doc = dig(f.Receptor_Identificacion) || f.Receptor_Identificacion || '9999999999999';
        const tipoId = ATS.tipoIdentificacion(doc), estab = String(f.Establecimiento || '001').padStart(3, '0');
        const formas = xml ? (xml.match(/<formaPago>(\d+)<\/formaPago>/g) || []).map(x => x.replace(/\D/g, '')) : ['01'];
        const k = `${tipoId}|${doc}|18|E|${estab}`;
        if (!grupos.has(k)) grupos.set(k, { tipoId, identificacion: doc, nombre: f.Receptor_Nombre_RS, tipoComprobante: '18', tipoEmision: 'E', codEstab: estab, numeroComprobantes: 0,
            baseImpGrav: 0, baseImponible0: 0, baseNoGraIva: 0, montoIva: 0, valorRetIva: 0, valorRetRenta: 0, formasPago: [] });
        const g = grupos.get(k);
        g.numeroComprobantes++; g.baseImpGrav += b.gravado; g.baseImponible0 += b.cero; g.baseNoGraIva += b.noObj; g.montoIva += b.iva;
        formas.forEach(x => { const p = x.padStart(2, '0'); if (!g.formasPago.includes(p)) g.formasPago.push(p); });
        nFact++;
    }
    if (pruebas) avisos.push(`${pruebas} factura(s) autorizada(s) en AMBIENTE DE PRUEBAS: no son comprobantes reales y no se declaran.`);
    if (independientes) avisos.push(`${independientes} factura(s) emitida(s) por médicos independientes con su propio RUC: no van en el ATS de la clínica.`);
    const r2 = x => Math.round(x * 100) / 100;
    const ventas = Array.from(grupos.values()).map(g => ({ ...g, baseImpGrav: r2(g.baseImpGrav), baseImponible0: r2(g.baseImponible0), baseNoGraIva: r2(g.baseNoGraIva), montoIva: r2(g.montoIva) }));
    // Compras
    const cs = (await pool.request().input('a', sql.Int, anio).input('m', sql.Int, mes).query(`SELECT * FROM SRI_Compras WHERE ID_Clinica IN (${lista}) AND Estado = 'REGISTRADA'
        AND YEAR(Fecha_Registro_Contable) = @a AND MONTH(Fecha_Registro_Contable) = @m ORDER BY Fecha_Emision, ID_Compra`)).recordset;
    const compras = [];
    for (const c of cs) {
        const lin = (await pool.request().input('i', sql.Int, c.ID_Compra).query('SELECT * FROM SRI_Compra_Retenciones WHERE ID_Compra = @i')).recordset;
        compras.push({ ID_Compra: c.ID_Compra, Proveedor: { Documento: c.Prov_Identificacion, NombreFull: c.Prov_Nombre }, ParteRel: c.Parte_Relacionada,
            SustentoTributario: c.Cod_Sustento, TipoComprobante: c.Tipo_Comprobante, FechaRegistro: c.Fecha_Registro_Contable, FechaEmision: c.Fecha_Emision,
            Establecimiento: c.Establecimiento, PuntoEmision: c.Punto_Emision, Secuencial: c.Secuencial, Autorizacion: c.Autorizacion,
            BaseNoGraIva: c.Base_No_Objeto, BaseImponible0: c.Base_0, BaseImponible: c.Base_Gravada, BaseImpExe: c.Base_Exenta, IVA: c.Monto_IVA, MontoIce: c.Monto_ICE, Total: c.Total,
            FormaPago: c.Forma_Pago, RetencionLineas: lin.map(l => ({ TipoImpuesto: l.Impuesto, CodigoRetencion: l.Codigo, BaseImponible: l.Base, PorcentajeRetener: l.Porcentaje, ValorRetenido: l.Valor })),
            Retencion: c.Ret_Autorizacion ? { ClaveAcceso: c.Ret_Autorizacion, Establecimiento: c.Ret_Establecimiento, PuntoEmision: c.Ret_Punto_Emision, Secuencial: c.Ret_Secuencial, FechaEmision: c.Ret_Fecha } : null });
    }
    const emisor = { RUC: ruc, RazonSocial: cli.Nombre_Clinica, establecimientos: Array.from(new Set(['001', ...ventas.map(v => v.codEstab)])) };
    avisos.unshift(...ATS.validarDatosATS({ emisor, compras }));
    if (sedes.length > 1) avisos.push(`El RUC ${ruc} lo comparten ${sedes.length} sedes: se declaran juntas en un solo ATS.`);
    return { cli, emisor, ventas, compras, nFact, avisos };
}

router.get('/:anio/:mes/vista', requierePermiso('contabilidad', 'ver'), async (req, res) => {
    try {
        const anio = int(req.params.anio), mes = int(req.params.mes);
        if (!(anio >= 2000 && anio <= 2100 && mes >= 1 && mes <= 12)) throw err(400, 'Año o mes inválido.');
        const d = await recopilar(req, anio, mes);
        res.json({ status: 'Success', ruc: d.emisor.RUC, razon_social: d.emisor.RazonSocial, facturas: d.nFact, ventas: d.ventas, compras: d.compras.map(c => ({
            id: c.ID_Compra, proveedor: c.Proveedor.NombreFull, identificacion: c.Proveedor.Documento, comprobante: `${c.Establecimiento}-${c.PuntoEmision}-${c.Secuencial}`,
            fecha: c.FechaEmision, total: c.Total, iva: c.IVA, retenciones: c.RetencionLineas.length })), avisos: d.avisos });
    } catch (e) { fail(res, e); }
});

router.post('/:anio/:mes/generar', requierePermiso('contabilidad', 'crear'), async (req, res) => {
    try {
        const anio = int(req.params.anio), mes = int(req.params.mes);
        if (!(anio >= 2000 && anio <= 2100 && mes >= 1 && mes <= 12)) throw err(400, 'Año o mes inválido.');
        const d = await recopilar(req, anio, mes);
        if (dig(d.emisor.RUC).length !== 13) throw err(400, 'El RUC de la clínica debe tener 13 dígitos (Sucursales → datos de la clínica).');
        const incluir = !!(req.body && req.body.incluir_ventas_electronicas);
        const xml = ATS.construirATSXml({ emisor: d.emisor, anio, mes, ventasAgrupadas: d.ventas, compras: d.compras, incluirVentasElectronicas: incluir });
        const nombre = `AT${String(mes).padStart(2, '0')}${anio}`;
        const zip = ATS.zipUnArchivo(`${nombre}.xml`, xml);
        const huella = crypto.createHash('sha256').update(xml).digest('hex');
        const totalVentas = parseFloat(ATS.fmt2((xml.match(/<totalVentas>([\d.]+)<\/totalVentas>/) || [])[1]));
        const pool = await getConnection();
        const g = await pool.request().input('c', sql.Int, d.cli.ID_Clinica).input('r', sql.VarChar(13), dig(d.emisor.RUC)).input('a', sql.SmallInt, anio).input('m', sql.TinyInt, mes)
            .input('co', sql.Int, d.compras.length).input('v', sql.Int, d.nFact).input('t', sql.Decimal(14, 2), totalVentas || 0).input('h', sql.Char(64), huella)
            .input('av', sql.NVarChar(sql.MAX), JSON.stringify(d.avisos)).input('u', sql.Int, yo(req).id_usuario)
            .query('INSERT INTO ATS_Generaciones (ID_Clinica, RUC, Anio, Mes, Compras, Ventas, Total_Ventas, Huella, Avisos_JSON, ID_Usuario) OUTPUT INSERTED.ID_Generacion VALUES (@c, @r, @a, @m, @co, @v, @t, @h, @av, @u)');
        await auditoria.registrar(req, { accion: 'GENERAR_ATS', entidad: 'CONTABILIDAD', idEntidad: g.recordset[0].ID_Generacion,
            detalle: { periodo: `${mes}/${anio}`, ruc: d.emisor.RUC, compras: d.compras.length, facturas: d.nFact, ventas_electronicas_incluidas: incluir, huella } });
        res.json({ status: 'Success', nombre, xml, zip_base64: zip.toString('base64'), huella, avisos: d.avisos, compras: d.compras.length, facturas: d.nFact });
    } catch (e) { fail(res, e); }
});

router.get('/historial', requierePermiso('contabilidad', 'ver'), async (req, res) => {
    try {
        const pool = await getConnection();
        const r = await pool.request().input('c', sql.Int, CLI(req)).query(`SELECT TOP 60 A.ID_Generacion, A.RUC, A.Anio, A.Mes, A.Compras, A.Ventas, A.Total_Ventas, A.Huella, A.Fecha_Registro,
            CONCAT(U.Nombres, ' ', U.Apellidos) AS Usuario FROM ATS_Generaciones A LEFT JOIN Usuarios U ON U.ID_Usuario = A.ID_Usuario WHERE A.ID_Clinica = @c ORDER BY A.ID_Generacion DESC`);
        res.json({ status: 'Success', generaciones: r.recordset });
    } catch (e) { fail(res, e); }
});

module.exports = router;

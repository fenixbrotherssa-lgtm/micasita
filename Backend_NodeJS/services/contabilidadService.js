// ==========================================================
// AMETRA-OS — CONTABILIDAD DE PARTIDA DOBLE (motor) · portado de AMETRA Advanced (2026-12-14)
// ----------------------------------------------------------
// Adaptado del motor de Master Hotel (Omni Ledger). La operación de la clínica NO cambia:
// el motor lee los documentos que ya existen y genera sus asientos, cada uno UNA sola vez
// (índice único ID_Clinica + Origen + OrigenID sobre asientos CONFIRMADOS):
//   PAGO         cada cobro en caja (planes de tratamiento, cuotas, convenios, pagos en línea; IVA de la factura;
//                anulaciones = pago negativo)
//   GASTO        cada egreso/ingreso de "Ingresos y gastos" (nómina, comisiones médicas, pago a proveedores…)
//   INVENTARIO   un asiento por día con el COSTO de lo que salió/entró del kárdex (insumos asignados a los
//                doctores = aplicados a pacientes, salidas generales = mermas, reposiciones e ingresos iniciales)
//   (Las compras con comprobante y retenciones se registran en Contabilidad → Compras SRI para el ATS.)
//   CIERRE_CAJA  sobrante/faltante del arqueo de caja (los cierres automáticos "sin arqueo" no se contabilizan)
//
// Reglas que no se negocian:
//  - Todo asiento cuadra (también lo exige un CHECK en la base).
//  - Nada se borra. En un periodo abierto un asiento se ANULA (queda guardado con quién, cuándo y por qué);
//    en uno cerrado se REVIERTE con un asiento espejo fechado en el primer periodo abierto.
//  - Documento eliminado, anulado o cambiado → su asiento se anula/revierte y (si sigue vivo) se rehace.
//  - Nada se escribe dentro de un periodo cerrado: va al periodo abierto con nota.
//  - Solo se contabilizan días completos (hasta ayer), salvo que se pida otra fecha.
//  - Base de efectivo para los servicios de salud: el ingreso se reconoce al cobrar (los saldos de planes
//    y convenios pendientes se muestran como informativos en la conciliación).
// ==========================================================
const { sql } = require('../config/db');

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ORIGENES_AUTO = ['PAGO', 'GASTO', 'INVENTARIO', 'CIERRE_CAJA'];
const ymd = s => String(s).slice(0, 10);
const ym = s => String(s).slice(0, 7);
const errorHttp = (msg, http = 400) => Object.assign(new Error(msg), { http });

// Kárdex: signo y contrapartida de cada tipo de movimiento.
// AMETRA-OS: ASIGNACION = unidades entregadas al doctor (salen del stock al asignarse); CONSUMO son porciones del doctor
// (no mueven el stock: costo 0, se ignora).
const KARDEX = {
    ASIGNACION: [-1, 'COSTO_PACIENTES', 'ODONTOLOGIA'],
    SALIDA_GENERAL: [-1, 'MERMAS', null], AJUSTE_NEGATIVO: [-1, 'MERMAS', null], BAJA_VENCIDO: [-1, 'MERMAS', null], BAJA_ROTURA: [-1, 'MERMAS', null],
    AJUSTE_POSITIVO: [1, 'SOBRANTES', null], REPOSICION: [1, 'INVENTARIO_POR_LIQUIDAR', null], INGRESO_INICIAL: [1, 'INVENTARIO_POR_LIQUIDAR', null]
};
const NOMBRES_KARDEX = { COSTO_PACIENTES: 'Insumos y materiales asignados a los doctores (aplicados a pacientes)',
    MERMAS: 'Mermas, bajas y vencidos', SOBRANTES: 'Sobrantes de inventario', INVENTARIO_POR_LIQUIDAR: 'Reposiciones sin documento de compra' };

/** Grupo de tesorería según el método de pago escrito en caja. */
function tesoreria(metodo) {
    const m = String(metodo || '').toUpperCase();
    if (m.includes('FACTURA MANUAL')) return 'CXC_CLIENTES';
    if (m.includes('TRANSF') || m.includes('DEPOS')) return 'TESORERIA_TRANSFERENCIA';
    if (m.includes('TARJETA') || m.includes('PAYPHONE') || m.includes('DEBITO') || m.includes('DÉBITO') || m.includes('CREDITO') || m.includes('CRÉDITO')) return 'TESORERIA_TARJETA';
    return 'TESORERIA_EFECTIVO';
}

/** Área de servicio y cuenta de ingreso de un cobro (AMETRA-OS: la clínica es odontológica; solo una especialidad
 *  médica explícita va a "Consultas y atención médica"). */
const DENTAL = ['ODONT', 'ORTOD', 'ENDOD', 'PERIOD', 'IMPLANT', 'PROTES', 'ORAL', 'DENTAL', 'ESTETIC', 'OPERATOR', 'REHABILIT', 'MAXILO', 'GENERAL'];
function areaDePago(p) {
    const t = `${p.Especialidad || ''}`.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    if (!t || DENTAL.some(k => t.includes(k))) return { clave: 'INGRESO_ODONTOLOGIA', area: 'ODONTOLOGIA' };
    if (t.includes('LABORAT')) return { clave: 'INGRESO_LABORATORIO', area: 'LABORATORIO' };
    if (t.includes('IMAGEN') || t.includes('RADIOLOG')) return { clave: 'INGRESO_IMAGEN', area: 'IMAGEN' };
    return { clave: 'INGRESO_CONSULTAS', area: 'MEDICINA' };
}

/** Contexto de una clínica: cuentas por clave, periodos cerrados, fecha de inicio. */
async function contexto(pool, idClinica) {
    const [claves, cuentas, cerrados, hoy, cfg] = await Promise.all([
        pool.request().input('c', sql.Int, idClinica).query(`
            SELECT k.Clave, p.CuentaID, p.Codigo, p.Nombre, p.Tipo, p.EsMovimiento, p.Estado
            FROM ConfiguracionContable k JOIN PlanCuentas p ON p.CuentaID = k.CuentaID
            WHERE k.ID_Clinica = @c OR k.ID_Clinica IS NULL
            ORDER BY CASE WHEN k.ID_Clinica IS NULL THEN 1 ELSE 0 END`),
        pool.request().input('c', sql.Int, idClinica).query(`
            SELECT CuentaID, Codigo, Nombre, Tipo, Naturaleza, EsMovimiento, Estado FROM PlanCuentas WHERE ID_Clinica IS NULL OR ID_Clinica = @c`),
        pool.request().input('c', sql.Int, idClinica).query(`
            SELECT CONCAT(Anio, '-', RIGHT('0' + CAST(Mes AS VARCHAR(2)), 2)) AS P FROM PeriodosContables WHERE ID_Clinica = @c AND Estado = 'CERRADO'`),
        pool.request().query(`SELECT FORMAT(GETDATE(), 'yyyy-MM-dd') AS Hoy, FORMAT(DATEADD(day, -1, GETDATE()), 'yyyy-MM-dd') AS Ayer`),
        pool.request().input('c', sql.Int, idClinica).query(`SELECT Clave, Valor FROM Contabilidad_Config WHERE ID_Clinica = @c`)
    ]);
    const porClave = {};
    for (const c of claves.recordset) if (!porClave[c.Clave]) porClave[c.Clave] = c;   // la propia de la clínica primero
    const conf = Object.fromEntries(cfg.recordset.map(r => [r.Clave, r.Valor]));
    return {
        idClinica, porClave, conf,
        cuentas: new Map(cuentas.recordset.map(c => [c.CuentaID, c])),
        cerrados: new Set(cerrados.recordset.map(r => r.P)),
        hoy: hoy.recordset[0].Hoy, ayer: hoy.recordset[0].Ayer,
        inicio: /^\d{4}-\d{2}-\d{2}$/.test(conf.INICIO || '') ? conf.INICIO : null
    };
}

async function guardarConfig(pool, idClinica, clave, valor, quien) {
    await pool.request().input('c', sql.Int, idClinica).input('k', sql.VarChar(40), clave).input('v', sql.NVarChar(400), valor)
        .input('u', sql.NVarChar(100), quien && quien.nombreUsuario || null).query(`
        IF EXISTS (SELECT 1 FROM Contabilidad_Config WHERE ID_Clinica = @c AND Clave = @k)
            UPDATE Contabilidad_Config SET Valor = @v, Fecha_Actualizacion = GETDATE(), Actualizado_Por = @u WHERE ID_Clinica = @c AND Clave = @k
        ELSE INSERT INTO Contabilidad_Config (ID_Clinica, Clave, Valor, Actualizado_Por) VALUES (@c, @k, @v, @u)`);
}

/** Fecha contable: la del documento, u hoy si su mes está cerrado (nunca se escribe en un periodo cerrado). */
function fechaContable(ctx, fecha) {
    if (!ctx.cerrados.has(ym(fecha))) return { fecha: ymd(fecha), movida: false };
    if (ctx.cerrados.has(ym(ctx.hoy))) throw errorHttp('El periodo contable actual está cerrado: reábralo para registrar movimientos.');
    return { fecha: ctx.hoy, movida: true };
}

function cuentaDe(ctx, ref) {
    const c = typeof ref === 'number' ? ctx.cuentas.get(ref) : ctx.porClave[ref];
    if (!c) throw errorHttp(`No hay cuenta contable configurada para "${ref}". Revise Contabilidad → Cuentas automáticas.`);
    if (!c.EsMovimiento) throw errorHttp(`La cuenta ${c.Codigo} es de agrupación: no admite movimientos.`);
    if (c.Estado === false || c.Estado === 0) throw errorHttp(`La cuenta ${c.Codigo} está inactiva.`);
    return c;
}

/** Inserta un asiento dentro de la transacción. lineas: [{ cuenta: clave | CuentaID, debe, haber, glosa?, area? }] */
async function insertarAsiento(tx, ctx, a) {
    const lineas = [];
    for (const l of a.lineas) {
        const debe = r2(l.debe || 0), haber = r2(l.haber || 0);
        if (debe < 0 || haber < 0) throw errorHttp('Importes negativos no permitidos.');
        if (debe > 0 && haber > 0) throw errorHttp('Una línea no puede tener Debe y Haber a la vez.');
        if (debe === 0 && haber === 0) continue;
        lineas.push({ c: cuentaDe(ctx, l.cuenta), debe, haber, glosa: l.glosa || null, area: l.area || null });
    }
    if (lineas.length < 2) throw errorHttp('El asiento necesita al menos dos líneas con importe.');
    const td = r2(lineas.reduce((s, l) => s + l.debe, 0)), th = r2(lineas.reduce((s, l) => s + l.haber, 0));
    if (td !== th) throw errorHttp(`Asiento descuadrado: Debe ${td.toFixed(2)} ≠ Haber ${th.toFixed(2)}.`);
    const cab = await tx.request()
        .input('c', sql.Int, ctx.idClinica).input('f', sql.VarChar(10), a.fecha)
        .input('td', sql.NVarChar(30), a.tipoDocumento || a.origen)
        .input('ref', sql.NVarChar(80), a.referencia ? String(a.referencia).slice(0, 80) : null)
        .input('g', sql.NVarChar(500), String(a.glosa).slice(0, 500))
        .input('o', sql.NVarChar(20), a.origen).input('oid', sql.Int, a.origenId ?? null)
        .input('d', sql.Decimal(18, 2), td).input('rv', sql.Int, a.revierteId || null)
        .input('u', sql.Int, a.usuarioId || null).input('nu', sql.NVarChar(100), a.nombreUsuario || 'Sistema')
        .query(`DECLARE @n INT = (SELECT ISNULL(MAX(Numero), 0) + 1 FROM AsientoContable WITH (UPDLOCK, HOLDLOCK) WHERE ID_Clinica = @c);
                INSERT INTO AsientoContable (ID_Clinica, Numero, Fecha, TipoDocumento, Referencia, Glosa, Origen, OrigenID,
                                             TotalDebe, TotalHaber, RevierteAsientoID, UsuarioID, NombreUsuario)
                OUTPUT INSERTED.AsientoID, INSERTED.Numero
                VALUES (@c, @n, CAST(@f AS DATE), @td, @ref, @g, @o, @oid, @d, @d, @rv, @u, @nu)`);
    const { AsientoID, Numero } = cab.recordset[0];
    for (const [i, l] of lineas.entries()) {
        await tx.request()
            .input('a', sql.Int, AsientoID).input('c', sql.Int, l.c.CuentaID)
            .input('cod', sql.NVarChar(30), l.c.Codigo).input('nom', sql.NVarChar(200), l.c.Nombre)
            .input('d', sql.Decimal(18, 2), l.debe).input('h', sql.Decimal(18, 2), l.haber)
            .input('g', sql.NVarChar(300), l.glosa ? String(l.glosa).slice(0, 300) : null)
            .input('o', sql.Int, i + 1).input('ar', sql.NVarChar(30), l.area)
            .query(`INSERT INTO AsientoDetalle (AsientoID, CuentaID, Codigo, CuentaNombre, Debe, Haber, Glosa, Orden, Area)
                    VALUES (@a, @c, @cod, @nom, @d, @h, @g, @o, @ar)`);
    }
    return { asientoId: AsientoID, numero: Numero, total: td };
}

/** Crea un asiento en su propia transacción. Si el documento ya estaba contabilizado, devuelve null. */
async function asientoAislado(pool, ctx, a) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
        const r = await insertarAsiento(tx, ctx, a);
        await tx.commit();
        return r;
    } catch (e) {
        try { await tx.rollback(); } catch (_) { }
        if (e.number === 2601 || e.number === 2627) return null;   // ya contabilizado (índice único)
        throw e;
    }
}

// ---------------------------------------------------------------- reglas por documento

/** Cobro en caja (o su anulación, si el monto es negativo). */
function reglaPago(ctx, p) {
    const monto = r2(p.Monto), abs = Math.abs(monto);
    const { clave, area } = areaDePago(p);
    let iva = 0;
    if (p.Fac_Total > 0 && p.Fac_IVA > 0) iva = r2(Number(p.Fac_IVA) * abs / Number(p.Fac_Total));
    const tes = tesoreria(p.Metodo_Pago);
    const quien = p.Paciente || 'cobro';
    const conv = p.Es_Convenio ? ' (pago de convenio)' : '';
    const glosa = monto < 0 ? `Anulación de cobro #${p.ID_Pago}: ${p.Concepto || quien}` : `Cobro #${p.ID_Pago} · ${quien}${conv}${p.Concepto ? ' · ' + p.Concepto : ''}`;
    const lado = (cuenta, valor, g, ar) => monto >= 0 ? { cuenta, haber: valor, glosa: g, area: ar } : { cuenta, debe: valor, glosa: g, area: ar };
    const lineas = [
        monto >= 0 ? { cuenta: tes, debe: abs, glosa: p.Metodo_Pago || 'Cobro' } : { cuenta: tes, haber: abs, glosa: `Devolución ${p.Metodo_Pago || ''}`.trim() },
        lado(clave, r2(abs - iva), p.Especialidad || 'Servicios odontológicos', area)
    ];
    if (iva > 0) lineas.push(lado('IVA_VENTAS', iva, 'IVA cobrado'));
    return { origen: 'PAGO', tipoDocumento: monto < 0 ? 'ANULACION_COBRO' : 'COBRO', referencia: `Pago #${p.ID_Pago}`, glosa, lineas };
}

/** Movimiento de "Ingresos y gastos". */
function reglaGasto(ctx, g) {
    const monto = r2(Math.abs(g.Monto)), tes = tesoreria(g.Metodo_Pago);
    const glosa = `${g.Tipo} #${g.ID_Gasto} · ${g.Categoria || 'Sin categoría'}${g.Descripcion ? ': ' + g.Descripcion : ''}`;
    const esIngreso = String(g.Tipo || '').toUpperCase().startsWith('INGRESO');
    const cat = g.ID_Cuenta_Contable && ctx.cuentas.get(g.ID_Cuenta_Contable);
    if (esIngreso) {
        const cuenta = cat && cat.Tipo === 'INGRESO' ? g.ID_Cuenta_Contable : 'INGRESO_OTROS';
        return { origen: 'GASTO', tipoDocumento: 'INGRESO_VARIO', referencia: g.Referencia || `Gasto #${g.ID_Gasto}`, glosa,
            lineas: [{ cuenta: tes, debe: monto, glosa: g.Metodo_Pago }, { cuenta, haber: monto, glosa: g.Categoria }] };
    }
    return { origen: 'GASTO', tipoDocumento: g.Es_Comision ? 'COMISION_MEDICA' : 'EGRESO', referencia: g.Referencia || `Gasto #${g.ID_Gasto}`, glosa,
        lineas: [{ cuenta: cat ? g.ID_Cuenta_Contable : 'GASTO_GENERAL', debe: monto, glosa: g.Categoria }, { cuenta: tes, haber: monto, glosa: g.Metodo_Pago }] };
}

/** Asiento del día con el costo de lo que salió/entró del inventario (sin las entradas por documento). */
function reglaInventarioDia(ctx, dia, movs) {
    const grupos = new Map();   // "clave|area" → neto (+ = el inventario aumentó por esta contrapartida)
    let netoInv = 0;
    for (const k of movs) {
        const def = KARDEX[k.Tipo_Movimiento]; if (!def) continue;
        const valor = r2(Number(k.Valor) * def[0]);
        if (!valor) continue;
        const key = `${def[1]}|${def[2] || ''}`;
        grupos.set(key, r2((grupos.get(key) || 0) + valor));
        netoInv = r2(netoInv + valor);
    }
    const lineas = [];
    for (const [key, v] of grupos) {
        if (!v) continue;
        const [clave, area] = key.split('|');
        lineas.push(v > 0 ? { cuenta: clave, haber: v, area: area || null, glosa: NOMBRES_KARDEX[clave] }
                          : { cuenta: clave, debe: -v, area: area || null, glosa: NOMBRES_KARDEX[clave] });
    }
    if (netoInv > 0) lineas.unshift({ cuenta: 'INVENTARIO', debe: netoInv, glosa: 'Aumento neto del inventario' });
    if (netoInv < 0) lineas.unshift({ cuenta: 'INVENTARIO', haber: -netoInv, glosa: 'Disminución neta del inventario' });
    return { origen: 'INVENTARIO', tipoDocumento: 'COSTO_DIA', referencia: `Kárdex ${dia}`, glosa: `Costo de inventario del ${dia} (kárdex: asignaciones a doctores, salidas, reposiciones)`, lineas };
}

/** Sobrante/faltante del arqueo de caja por método. */
function reglaCierreCaja(ctx, c) {
    const lineas = [];
    for (const [met, sis, real] of [['Efectivo', c.Efectivo_Sistema, c.Efectivo_Real], ['Transferencia', c.Transferencia_Sistema, c.Transferencia_Real], ['Tarjeta', c.Tarjeta_Sistema, c.Tarjeta_Real]]) {
        const dif = r2(Number(real || 0) - Number(sis || 0));
        if (!dif) continue;
        const tes = tesoreria(met);
        if (dif > 0) lineas.push({ cuenta: tes, debe: dif, glosa: `Sobrante ${met}` }, { cuenta: 'SOBRANTES_CAJA', haber: dif, glosa: `Sobrante ${met}` });
        else lineas.push({ cuenta: 'FALTANTES_CAJA', debe: -dif, glosa: `Faltante ${met}` }, { cuenta: tes, haber: -dif, glosa: `Faltante ${met}` });
    }
    return { origen: 'CIERRE_CAJA', tipoDocumento: 'ARQUEO', referencia: `Caja #${c.ID_Caja}`,
        glosa: `Diferencia en el arqueo de la caja #${c.ID_Caja} (${c.Cajero || 'cajero'})${c.Observaciones ? ': ' + String(c.Observaciones).slice(0, 120) : ''}`, lineas };
}

// ---------------------------------------------------------------- motor

// Una corrida a la vez por base + clínica (la pantalla pone la contabilidad al día en cada pestaña y el cierre también).
const enFila = new WeakMap();
function contabilizar(pool, idClinica, o = {}) {
    if (!enFila.has(pool)) enFila.set(pool, new Map());
    const filas = enFila.get(pool), clave = String(idClinica);
    const turno = (filas.get(clave) || Promise.resolve()).catch(() => { }).then(() => contabilizarAhora(pool, idClinica, o));
    filas.set(clave, turno);
    turno.finally(() => { if (filas.get(clave) === turno) filas.delete(clave); }).catch(() => { });
    return turno;
}

const SQL_PAGOS = `
    SELECT p.ID_Pago, p.Monto, p.Metodo_Pago, p.Concepto, p.ID_Plan, FORMAT(p.Fecha_Pago, 'yyyy-MM-dd') AS Fecha,
           t.Especialidad, LTRIM(RTRIM(ISNULL(pa.Nombres, '') + ' ' + ISNULL(pa.Apellidos, ''))) AS Paciente,
           f.Importe_Total AS Fac_Total, f.Valor_Iva AS Fac_IVA,
           CASE WHEN EXISTS (SELECT 1 FROM Convenio_Movimientos cm WHERE cm.ID_Pago = p.ID_Pago) THEN 1 ELSE 0 END AS Es_Convenio
    FROM Pagos p
    LEFT JOIN Tratamientos_Plan t ON t.ID_Plan = p.ID_Plan
    LEFT JOIN Pacientes pa ON pa.ID_Paciente = p.ID_Paciente
    OUTER APPLY (SELECT TOP 1 Importe_Total, Valor_Iva FROM Facturacion_Documentos fd
                 WHERE fd.ID_Pago_Origen = p.ID_Pago AND ISNULL(fd.Estado_SRI, '') NOT IN ('ANULADO', 'ANULADA')
                 ORDER BY fd.ID_Facturacion DESC) f`;

async function contabilizarAhora(pool, idClinica, o = {}) {
    const ctx = await contexto(pool, idClinica);
    const res = { iniciado: !!ctx.inicio, asientos: 0, anulados: 0, revertidos: 0, rehechos: 0, errores: [] };
    if (!ctx.inicio) return res;
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(o.hasta || '') && o.hasta <= ctx.hoy ? o.hasta : ctx.ayer;
    if (hasta < ctx.inicio) return res;
    const quien = { usuarioId: o.usuarioId || null, nombreUsuario: o.nombreUsuario || 'Contabilización automática' };
    const rq = () => pool.request().input('c', sql.Int, idClinica).input('i', sql.VarChar(10), ctx.inicio).input('h', sql.VarChar(10), hasta);
    const ok = async (a, docId, etiqueta) => {
        try {
            const f = fechaContable(ctx, a.fecha);
            if (f.movida) a.glosa = `${a.glosa} (del ${a.fecha}, periodo cerrado)`;
            const r = await asientoAislado(pool, ctx, { ...a, ...quien, fecha: f.fecha, origenId: docId });
            if (r) res.asientos++;
        } catch (e) { res.errores.push(`${etiqueta}: ${e.message}`); }
    };

    // 1. Documentos eliminados, anulados o cambiados: su asiento se anula (periodo abierto) o se revierte (cerrado).
    //    Si el documento sigue vivo (cambió), el paso siguiente lo vuelve a contabilizar con los valores actuales.
    const invalidos = await pool.request().input('c', sql.Int, idClinica).query(`
        SELECT a.AsientoID, a.Origen, a.OrigenID, FORMAT(a.Fecha, 'yyyy-MM-dd') AS Fecha,
          CASE
            WHEN a.Origen = 'PAGO' AND NOT EXISTS (SELECT 1 FROM Pagos p WHERE p.ID_Pago = a.OrigenID) THEN 'eliminado'
            WHEN a.Origen = 'GASTO' AND NOT EXISTS (SELECT 1 FROM Gastos g WHERE g.ID_Gasto = a.OrigenID) THEN 'eliminado'
            -- Auditoría 2026-11-27: factura emitida (o anulada) DESPUÉS de contabilizar el pago → el IVA del asiento ya no coincide: se rehace
            WHEN a.Origen = 'PAGO' AND EXISTS (SELECT 1 FROM Pagos p WHERE p.ID_Pago = a.OrigenID)
                 AND ABS(ISNULL((SELECT SUM(ABS(d.Haber - d.Debe)) FROM AsientoDetalle d WHERE d.AsientoID = a.AsientoID
                        AND d.CuentaID = (SELECT TOP 1 cc.CuentaID FROM ConfiguracionContable cc WHERE cc.Clave = 'IVA_VENTAS' AND (cc.ID_Clinica = @c OR cc.ID_Clinica IS NULL) ORDER BY cc.ID_Clinica DESC)), 0)
                     - ISNULL((SELECT TOP 1 ABS(fd.Valor_Iva) FROM Facturacion_Documentos fd WHERE fd.ID_Pago_Origen = a.OrigenID AND ISNULL(fd.Estado_SRI, '') NOT IN ('ANULADO', 'ANULADA') ORDER BY fd.ID_Facturacion DESC), 0)) > 0.009
                 THEN 'facturado con otro IVA'
            WHEN a.Origen = 'GASTO' AND EXISTS (SELECT 1 FROM Gastos g WHERE g.ID_Gasto = a.OrigenID AND ABS(g.Monto) <> a.TotalDebe) THEN 'cambió de monto'
            WHEN a.Origen = 'CIERRE_CAJA' AND NOT EXISTS (SELECT 1 FROM Caja k WHERE k.ID_Caja = a.OrigenID AND k.Estado = 'CERRADA') THEN 'reabierto'
          END AS Motivo
        FROM AsientoContable a
        WHERE a.ID_Clinica = @c AND a.Estado = 'CONFIRMADO' AND a.Origen IN ('PAGO','GASTO','CIERRE_CAJA')
          AND NOT EXISTS (SELECT 1 FROM AsientoContable r WHERE r.RevierteAsientoID = a.AsientoID AND r.Estado = 'CONFIRMADO')`);
    for (const h of invalidos.recordset.filter(x => x.Motivo)) {
        const motivo = `El documento de origen (${h.Origen} #${h.OrigenID}) fue ${h.Motivo} en la operación.`;
        try {
            if (!ctx.cerrados.has(ym(h.Fecha))) { await anular(pool, ctx, h.AsientoID, motivo, quien); res.anulados++; }
            else {
                await revertir(pool, ctx, h.AsientoID, motivo, quien); res.revertidos++;
                // Si el documento sigue vivo (cambió) en un periodo cerrado, el asiento corregido lo registra el contador.
                if (h.Motivo === 'cambió de monto' || h.Motivo === 'reabierto' || h.Motivo === 'facturado con otro IVA') res.errores.push(`${h.Origen} #${h.OrigenID} cambió en un periodo cerrado: se revirtió su asiento; registre el asiento corregido manualmente.`);
            }
        } catch (e) { res.errores.push(`Asiento #${h.AsientoID}: ${e.message}`); }
    }

    // El documento ya contabilizado (asiento CONFIRMADO, aunque esté revertido) no se vuelve a contabilizar.
    const vivo = (origen, col) => `NOT EXISTS (SELECT 1 FROM AsientoContable a WHERE a.ID_Clinica = @c AND a.Origen = '${origen}'
        AND a.OrigenID = ${col} AND a.Estado = 'CONFIRMADO')`;

    // 2. Cobros
    const pagos = await rq().query(`${SQL_PAGOS}
        WHERE p.ID_Clinica = @c AND p.Monto <> 0
          AND p.Fecha_Pago >= CAST(@i AS DATE) AND p.Fecha_Pago < DATEADD(day, 1, CAST(@h AS DATE))
          AND ${vivo('PAGO', 'p.ID_Pago')}
        ORDER BY p.Fecha_Pago, p.ID_Pago`);
    for (const p of pagos.recordset) await ok({ ...reglaPago(ctx, p), fecha: p.Fecha }, p.ID_Pago, `Cobro #${p.ID_Pago}`);

    // 3. Ingresos y gastos (nómina, comisiones, proveedores…)
    const gastos = await rq().query(`
        SELECT g.ID_Gasto, g.Tipo, g.Categoria, g.Monto, g.Descripcion, g.Metodo_Pago, g.Referencia, FORMAT(g.Fecha, 'yyyy-MM-dd') AS Fecha,
               gc.ID_Cuenta_Contable, CASE WHEN EXISTS (SELECT 1 FROM Comisiones_Liquidacion l WHERE l.ID_Gasto = g.ID_Gasto) THEN 1 ELSE 0 END AS Es_Comision
        FROM Gastos g
        OUTER APPLY (SELECT TOP 1 ID_Cuenta_Contable FROM Gastos_Categorias x WHERE x.Nombre_Categoria = g.Categoria ORDER BY x.Activo DESC, x.ID_Categoria) gc
        WHERE g.ID_Clinica = @c AND g.Monto <> 0
          AND g.Fecha >= CAST(@i AS DATE) AND g.Fecha < DATEADD(day, 1, CAST(@h AS DATE))
          AND ${vivo('GASTO', 'g.ID_Gasto')}
        ORDER BY g.Fecha, g.ID_Gasto`);
    for (const g of gastos.recordset) await ok({ ...reglaGasto(ctx, g), fecha: g.Fecha }, g.ID_Gasto, `${g.Tipo} #${g.ID_Gasto}`);

    // 4. Inventario: un asiento por día completo con el costo (costo del movimiento; si no tiene, el de la ficha)
    // Auditoría 2026-11-27: el asiento diario de inventario es único por día → solo días COMPLETOS (hasta ayer), aunque se pida contabilizar hasta hoy
    const kdx = await rq().input('hk', sql.VarChar(10), hasta < ctx.ayer ? hasta : ctx.ayer).query(`
        SELECT FORMAT(k.Fecha_Movimiento, 'yyyy-MM-dd') AS Dia, k.Tipo_Movimiento,
               CAST(ISNULL(k.Cantidad_Unidades, 0) * COALESCE(k.Costo_Unitario, i.Precio_Unitario, 0) AS DECIMAL(18,4)) AS Valor
        FROM Inventario_Movimientos k
        LEFT JOIN Inventario i ON i.ID_Item = k.ID_Item
        WHERE ISNULL(k.ID_Clinica, i.ID_Clinica) = @c
          AND k.Fecha_Movimiento >= CAST(@i AS DATE) AND k.Fecha_Movimiento < DATEADD(day, 1, CAST(@hk AS DATE))
          AND k.Tipo_Movimiento IN (${Object.keys(KARDEX).map(x => `'${x}'`).join(',')})
          AND ${vivo('INVENTARIO', "CAST(FORMAT(k.Fecha_Movimiento, 'yyyyMMdd') AS INT)")}`);
    const dias = new Map();
    for (const k of kdx.recordset) { if (!dias.has(k.Dia)) dias.set(k.Dia, []); dias.get(k.Dia).push(k); }
    for (const [dia, movs] of [...dias].sort()) {
        const a = reglaInventarioDia(ctx, dia, movs);
        if (a.lineas.length >= 2) await ok({ ...a, fecha: dia }, parseInt(dia.replace(/-/g, ''), 10), `Inventario ${dia}`);
    }

    // 5. Arqueos de caja con diferencia
    const cajas = await rq().query(`
        SELECT k.ID_Caja, FORMAT(k.Fecha_Cierre, 'yyyy-MM-dd') AS Fecha, k.Efectivo_Sistema, k.Efectivo_Real, k.Transferencia_Sistema, k.Transferencia_Real,
               k.Tarjeta_Sistema, k.Tarjeta_Real, k.Observaciones, ISNULL(k.Nombre_Usuario, '') AS Cajero
        FROM Caja k
        WHERE k.ID_Clinica = @c AND k.Estado = 'CERRADA' AND k.Fecha_Cierre IS NOT NULL
          AND ISNULL(k.Observaciones, '') NOT LIKE 'CIERRE AUTOM%'
          AND k.Fecha_Cierre >= CAST(@i AS DATE) AND k.Fecha_Cierre < DATEADD(day, 1, CAST(@h AS DATE))
          AND (ISNULL(k.Efectivo_Real, 0) <> ISNULL(k.Efectivo_Sistema, 0) OR ISNULL(k.Transferencia_Real, 0) <> ISNULL(k.Transferencia_Sistema, 0)
               OR ISNULL(k.Tarjeta_Real, 0) <> ISNULL(k.Tarjeta_Sistema, 0))
          AND ${vivo('CIERRE_CAJA', 'k.ID_Caja')}`);
    for (const c of cajas.recordset) await ok({ ...reglaCierreCaja(ctx, c), fecha: c.Fecha }, c.ID_Caja, `Arqueo de caja #${c.ID_Caja}`);
    return res;
}

/** Valor del inventario a costo: cantidad × costo unitario de la ficha. Usa @c. */
const SQL_VALOR_INVENTARIO = `SELECT SUM(ISNULL(i.Cantidad, 0) * ISNULL(i.Precio_Unitario, 0))
    FROM Inventario i
    WHERE i.ID_Clinica = @c AND ISNULL(i.Activo, 1) = 1 AND ISNULL(i.Cantidad, 0) > 0`;

/** Fecha de inicio y saldo de apertura del inventario (valorizado a costo de la ficha). */
async function iniciar(pool, idClinica, inicio, quien) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio || '')) throw errorHttp('Indique la fecha de inicio (AAAA-MM-DD).');
    const ctx0 = await contexto(pool, idClinica);
    if (ctx0.inicio) throw errorHttp(`La contabilidad de esta clínica ya inició el ${ctx0.inicio}.`);
    if (inicio > ctx0.hoy) throw errorHttp('La fecha de inicio no puede ser futura.');
    const ya = await pool.request().input('c', sql.Int, idClinica).query('SELECT COUNT(*) AS n FROM AsientoContable WHERE ID_Clinica = @c');
    if (ya.recordset[0].n) throw errorHttp('Esta clínica ya tiene asientos.');
    // Inventario a la fecha de inicio = valor actual − movimientos posteriores (con su signo y costo)
    const signo = `CASE WHEN k.Tipo_Movimiento IN ('AJUSTE_POSITIVO','REPOSICION','INGRESO_INICIAL') THEN 1
                        WHEN k.Tipo_Movimiento IN ('ASIGNACION','SALIDA_GENERAL','AJUSTE_NEGATIVO','BAJA_VENCIDO','BAJA_ROTURA') THEN -1 ELSE 0 END`;
    const v = await pool.request().input('c', sql.Int, idClinica).input('i', sql.VarChar(10), inicio).query(`
        SELECT ISNULL((${SQL_VALOR_INVENTARIO}), 0)
             - ISNULL((SELECT SUM(ISNULL(k.Cantidad_Unidades, 0) * COALESCE(k.Costo_Unitario, i.Precio_Unitario, 0) * (${signo}))
                       FROM Inventario_Movimientos k LEFT JOIN Inventario i ON i.ID_Item = k.ID_Item
                       WHERE ISNULL(k.ID_Clinica, i.ID_Clinica) = @c AND k.Fecha_Movimiento >= CAST(@i AS DATE)), 0) AS Inventario`);
    const inv = Math.max(0, r2(v.recordset[0].Inventario));
    let asiento = null;
    if (inv > 0) {
        asiento = await asientoAislado(pool, ctx0, {
            origen: 'APERTURA', tipoDocumento: 'APERTURA', origenId: idClinica, fecha: inicio, ...quien,
            glosa: 'Saldo de apertura: inventario de insumos y materiales valorizado al costo a la fecha de inicio',
            lineas: [{ cuenta: 'INVENTARIO', debe: inv, glosa: 'Inventario valorizado', area: 'ODONTOLOGIA' }, { cuenta: 'APERTURA_PATRIMONIO', haber: inv, glosa: 'Contrapartida de apertura' }]
        });
    }
    await guardarConfig(pool, idClinica, 'INICIO', inicio, quien);
    return { inventario: inv, asiento };
}

/** Anula un asiento (solo en periodo abierto). Queda guardado con quién, cuándo y por qué. */
async function anular(pool, ctx, asientoId, motivo, quien) {
    const a = await pool.request().input('a', sql.Int, asientoId).input('c', sql.Int, ctx.idClinica)
        .query(`SELECT Estado, FORMAT(Fecha, 'yyyy-MM-dd') AS Fecha FROM AsientoContable WHERE AsientoID = @a AND ID_Clinica = @c`);
    if (!a.recordset.length) throw errorHttp('Asiento no encontrado en esta clínica.', 404);
    if (a.recordset[0].Estado === 'ANULADO') throw errorHttp('El asiento ya está anulado.');
    if (ctx.cerrados.has(ym(a.recordset[0].Fecha))) throw errorHttp('El asiento está en un periodo cerrado: use "Revertir".');
    await pool.request().input('a', sql.Int, asientoId).input('p', sql.NVarChar(100), quien.nombreUsuario || 'Sistema')
        .input('m', sql.NVarChar(300), String(motivo).slice(0, 300))
        .query(`UPDATE AsientoContable SET Estado = 'ANULADO', AnuladoPor = @p, FechaAnulacion = GETDATE(), MotivoAnulacion = @m
                WHERE AsientoID = @a AND Estado = 'CONFIRMADO'`);
}

/** Revierte un asiento con su espejo (Debe ↔ Haber), fechado hoy. Sirve para periodos cerrados. */
async function revertir(pool, ctx, asientoId, motivo, quien) {
    const a = await pool.request().input('a', sql.Int, asientoId).input('c', sql.Int, ctx.idClinica).query(`
        SELECT a.Numero, a.Estado, a.Origen, a.OrigenID,
               (SELECT COUNT(*) FROM AsientoContable r WHERE r.RevierteAsientoID = a.AsientoID AND r.Estado = 'CONFIRMADO') AS YaRevertido
        FROM AsientoContable a WHERE a.AsientoID = @a AND a.ID_Clinica = @c`);
    if (!a.recordset.length) throw errorHttp('Asiento no encontrado en esta clínica.', 404);
    const cab = a.recordset[0];
    if (cab.Estado === 'ANULADO') throw errorHttp('El asiento está anulado: no hay nada que revertir.');
    if (cab.YaRevertido) throw errorHttp('El asiento ya fue revertido.');
    if (cab.Origen === 'REVERSO') throw errorHttp('Un reverso no se revierte: registre un asiento nuevo.');
    const det = await pool.request().input('a', sql.Int, asientoId)
        .query('SELECT CuentaID, Debe, Haber, Glosa, Area FROM AsientoDetalle WHERE AsientoID = @a ORDER BY Orden');
    const f = fechaContable(ctx, ctx.hoy);
    return asientoAislado(pool, ctx, {
        origen: 'REVERSO', tipoDocumento: 'REVERSO', origenId: asientoId, revierteId: asientoId, fecha: f.fecha, ...quien,
        referencia: `Revierte N.º ${cab.Numero}`, glosa: `Reverso del asiento N.º ${cab.Numero}: ${motivo}`,
        lineas: det.recordset.map(l => ({ cuenta: l.CuentaID, debe: Number(l.Haber), haber: Number(l.Debe), glosa: l.Glosa, area: l.Area }))
    });
}

/** Rehace los asientos automáticos desde una fecha (solo periodos abiertos), con las cuentas actuales. */
async function reprocesar(pool, idClinica, desde, quien, o = {}) {
    const ctx = await contexto(pool, idClinica);
    if (!ctx.inicio) throw errorHttp('La contabilidad de esta clínica todavía no inició.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde || '')) throw errorHttp('Indique desde qué fecha rehacer.');
    const r = await pool.request().input('c', sql.Int, idClinica).input('d', sql.VarChar(10), desde).query(`
        SELECT AsientoID, FORMAT(Fecha, 'yyyy-MM-dd') AS Fecha FROM AsientoContable a
        WHERE ID_Clinica = @c AND Estado = 'CONFIRMADO' AND Fecha >= CAST(@d AS DATE)
          AND Origen IN (${ORIGENES_AUTO.map(x => `'${x}'`).join(',')})
          AND NOT EXISTS (SELECT 1 FROM AsientoContable r WHERE r.RevierteAsientoID = a.AsientoID AND r.Estado = 'CONFIRMADO')`);
    let anulados = 0;
    for (const a of r.recordset) {
        if (ctx.cerrados.has(ym(a.Fecha))) continue;
        await anular(pool, ctx, a.AsientoID, `Reproceso desde ${desde}`, quien);
        anulados++;
    }
    const c = await contabilizar(pool, idClinica, { ...quien, hasta: o.hasta });
    return { ...c, anulados: anulados + c.anulados };
}

/** Asiento manual del contador (ajustes, depreciación, provisiones, bancos, retenciones…). */
async function asientoManual(pool, idClinica, d, quien) {
    const ctx = await contexto(pool, idClinica);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha || '')) throw errorHttp('Indique la fecha del asiento.');
    if (d.fecha > ctx.hoy) throw errorHttp('La fecha del asiento no puede ser futura.');
    if (ctx.cerrados.has(ym(d.fecha))) throw errorHttp(`El periodo ${ym(d.fecha)} está cerrado.`);
    if (!String(d.glosa || '').trim()) throw errorHttp('Escriba la glosa (descripción) del asiento.');
    const lineas = (d.lineas || []).map(l => {
        const id = parseInt(l.cuentaId, 10);
        if (!ctx.cuentas.has(id)) throw errorHttp('Una cuenta del asiento no existe en el plan de esta clínica.');
        return { cuenta: id, debe: Number(l.debe) || 0, haber: Number(l.haber) || 0, glosa: l.glosa, area: l.area || null };
    });
    return asientoAislado(pool, ctx, {
        origen: 'MANUAL', tipoDocumento: d.apertura ? 'APERTURA' : 'MANUAL', fecha: d.fecha, referencia: d.referencia,
        glosa: String(d.glosa).trim(), lineas, ...quien
    });
}

module.exports = { contexto, guardarConfig, contabilizar, iniciar, anular, revertir, reprocesar, asientoManual,
    reglaPago, reglaGasto, reglaInventarioDia, reglaCierreCaja, tesoreria, SQL_VALOR_INVENTARIO, areaDePago, r2, ORIGENES_AUTO,
    asientoAislado, fechaContable };

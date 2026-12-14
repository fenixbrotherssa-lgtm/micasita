// ============================================================
//  services/ats.js — Generador del XML del ATS (esquema oficial at.xsd) · AMETRA-OS
//  CasRodsoft Development
//
//  Copiado de Master Hotel (utils/ats.js), portado del Facturador v0.3.1, cuyo ATS
//  de nov-2026 fue ACEPTADO por el SRI. No depende de la base de
//  datos: recibe los datos ya agrupados.
//  Guía: C:\facturacion-electronica\docs\ats\GUIA_CORRECCION_ATS.md
//
//  Orden de <iva>: TipoIDInformante, IdInformante, razonSocial, Anio,
//  Mes, numEstabRuc, totalVentas, codigoOperativo, compras?, ventas?,
//  ventasEstablecimiento.
//
//  Reglas:
//   - Etiquetas con las mayúsculas exactas del XSD (numEstabRuc,
//     totalVentas, parteRelVtas, formaPago...).
//   - Compras: 01 RUC / 02 cédula / 03 pasaporte.
//     Ventas:  04 RUC / 05 cédula / 06 pasaporte / 07 consumidor final.
//   - Las ventas con comprobante ELECTRÓNICO no se reportan (el SRI ya
//     las tiene), salvo que se pida (incluirVentasElectronicas).
//   - Nunca <compras> ni <ventas> vacíos; <ventasEstablecimiento> siempre.
//   - Las notas de crédito (04) restan del total de ventas.
//   - razonSocial / denoProv / denoCli: solo [A-Z0-9 ].
// ============================================================

const escapeXml = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function textoATS(t, max = 300) {
    return String(t ?? '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[ñÑ]/g, 'N')
        .toUpperCase()
        .replace(/[^A-Z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
        .trim();
}

function soloDigitos(t) {
    return String(t ?? '').replace(/\D/g, '');
}

const CONSUMIDOR_FINAL = '9999999999999';

/** Tipo de identificación para VENTAS (tabla 4 de la ficha técnica). */
function tipoIdentificacion(documento) {
    const d = String(documento || '').trim();
    if (d === CONSUMIDOR_FINAL) return '07';
    if (/^\d{13}$/.test(d)) return '04';
    if (/^\d{10}$/.test(d)) return '05';
    return '06';
}

/** Tipo de identificación para COMPRAS (tabla 2 de la ficha técnica). */
function tipoIdentificacionProveedor(documento) {
    const d = String(documento || '').trim();
    if (/^\d{13}$/.test(d)) return '01';
    if (/^\d{10}$/.test(d)) return '02';
    return '03';
}

/** RUC con tercer dígito 9 (sociedad privada) o 6 (pública) → 02; resto persona natural → 01. */
function tipoPersona(documento) {
    return /^\d{2}[69]/.test(String(documento || '')) ? '02' : '01';
}

function num(n) {
    const v = parseFloat(n);
    return Number.isFinite(v) ? v : 0;
}

function fmt2(n) {
    return (Math.round(num(n) * 100) / 100).toFixed(2);
}

/** Acepta Date o texto ISO ('YYYY-MM-DD...') y devuelve dd/mm/aaaa. */
function formatearFecha(fecha) {
    if (!fecha) return '';
    const iso = fecha instanceof Date ? fecha.toISOString() : String(fecha);
    const [y, m, d] = iso.substring(0, 10).split('-');
    if (!y || !m || !d) return '';
    return `${d}/${m}/${y}`;
}

function pad(n, len) {
    return soloDigitos(n).slice(-len).padStart(len, '0');
}

/** Reparte la retención de IVA en el campo del XSD según su porcentaje. */
const CAMPO_RET_IVA = { 10: 'valRetBien10', 20: 'valRetServ20', 30: 'valorRetBienes', 50: 'valRetServ50', 70: 'valorRetServicios', 100: 'valRetServ100' };

function camposRetencionIva(compra) {
    const campos = { valRetBien10: 0, valRetServ20: 0, valorRetBienes: 0, valRetServ50: 0, valorRetServicios: 0, valRetServ100: 0 };
    const lineas = (compra.RetencionLineas || []).filter((l) => l.TipoImpuesto === 'IVA');
    if (lineas.length > 0) {
        lineas.forEach((l) => {
            const campo = CAMPO_RET_IVA[Math.round(num(l.PorcentajeRetener))] || 'valorRetBienes';
            campos[campo] += num(l.ValorRetenido);
        });
    } else if (num(compra.ValorRetencionIva) > 0) {
        // Valor manual sin detalle: deducir el porcentaje a partir del IVA de la compra.
        const iva = num(compra.IVA);
        const pctCalc = iva > 0 ? (num(compra.ValorRetencionIva) / iva) * 100 : 30;
        const pct = [10, 20, 30, 50, 70, 100].reduce((a, b) => (Math.abs(b - pctCalc) < Math.abs(a - pctCalc) ? b : a));
        campos[CAMPO_RET_IVA[pct]] += num(compra.ValorRetencionIva);
    }
    return campos;
}

function construirDetalleCompra(c) {
    const docProv = String(c.Proveedor.Documento || '').trim();
    const tpIdProv = tipoIdentificacionProveedor(docProv);
    const ret = camposRetencionIva(c);
    const lineasRenta = (c.RetencionLineas || []).filter((l) => l.TipoImpuesto === 'RENTA');
    const r = c.Retencion;

    let x = `
        <detalleCompras>
            <codSustento>${escapeXml(pad(c.SustentoTributario || '01', 2))}</codSustento>
            <tpIdProv>${tpIdProv}</tpIdProv>
            <idProv>${escapeXml(docProv)}</idProv>
            <tipoComprobante>${escapeXml(pad(c.TipoComprobante || '01', 2))}</tipoComprobante>`;
    if (tpIdProv === '03') {
        x += `
            <tipoProv>${tipoPersona(docProv)}</tipoProv>
            <denoProv>${escapeXml(textoATS(c.Proveedor.NombreFull, 300) || 'PROVEEDOR')}</denoProv>`;
    }
    x += `
            <parteRel>${c.ParteRel ? 'SI' : 'NO'}</parteRel>
            <fechaRegistro>${formatearFecha(c.FechaRegistro || c.FechaEmision)}</fechaRegistro>
            <establecimiento>${pad(c.Establecimiento || '001', 3)}</establecimiento>
            <puntoEmision>${pad(c.PuntoEmision || '001', 3)}</puntoEmision>
            <secuencial>${pad(c.Secuencial, 9)}</secuencial>
            <fechaEmision>${formatearFecha(c.FechaEmision)}</fechaEmision>
            <autorizacion>${escapeXml(soloDigitos(c.Autorizacion) || '0000000000')}</autorizacion>
            <baseNoGraIva>${fmt2(c.BaseNoGraIva)}</baseNoGraIva>
            <baseImponible>${fmt2(c.BaseImponible0)}</baseImponible>
            <baseImpGrav>${fmt2(c.BaseImponible)}</baseImpGrav>
            <baseImpExe>${fmt2(c.BaseImpExe)}</baseImpExe>
            <montoIce>${fmt2(c.MontoIce)}</montoIce>
            <montoIva>${fmt2(c.IVA)}</montoIva>
            <valRetBien10>${fmt2(ret.valRetBien10)}</valRetBien10>
            <valRetServ20>${fmt2(ret.valRetServ20)}</valRetServ20>
            <valorRetBienes>${fmt2(ret.valorRetBienes)}</valorRetBienes>
            <valRetServ50>${fmt2(ret.valRetServ50)}</valRetServ50>
            <valorRetServicios>${fmt2(ret.valorRetServicios)}</valorRetServicios>
            <valRetServ100>${fmt2(ret.valRetServ100)}</valRetServ100>
            <totbasesImpReemb>0.00</totbasesImpReemb>
            <pagoExterior>
                <pagoLocExt>01</pagoLocExt>
                <paisEfecPago>NA</paisEfecPago>
                <aplicConvDobTrib>NA</aplicConvDobTrib>
                <pagExtSujRetNorLeg>NA</pagExtSujRetNorLeg>
            </pagoExterior>
            <formasDePago>
                <formaPago>${escapeXml(pad(c.FormaPago || '01', 2))}</formaPago>
            </formasDePago>`;

    if (lineasRenta.length > 0) {
        x += `
            <air>${lineasRenta.map((l) => `
                <detalleAir>
                    <codRetAir>${escapeXml(String(l.CodigoRetencion).trim())}</codRetAir>
                    <baseImpAir>${fmt2(l.BaseImponible)}</baseImpAir>
                    <porcentajeAir>${fmt2(l.PorcentajeRetener)}</porcentajeAir>
                    <valRetAir>${fmt2(l.ValorRetenido)}</valRetAir>
                </detalleAir>`).join('')}
            </air>`;
    }

    if (r && r.ClaveAcceso) {
        x += `
            <estabRetencion1>${pad(r.Establecimiento || '001', 3)}</estabRetencion1>
            <ptoEmiRetencion1>${pad(r.PuntoEmision || '001', 3)}</ptoEmiRetencion1>
            <secRetencion1>${pad(r.Secuencial, 9)}</secRetencion1>
            <autRetencion1>${escapeXml(soloDigitos(r.ClaveAcceso))}</autRetencion1>
            <fechaEmiRet1>${formatearFecha(r.FechaEmision)}</fechaEmiRet1>`;
    }

    x += `
        </detalleCompras>`;
    return x;
}

function construirDetalleVenta(v) {
    const tpId = v.tipoId;
    let x = `
        <detalleVentas>
            <tpIdCliente>${tpId}</tpIdCliente>
            <idCliente>${escapeXml(v.identificacion)}</idCliente>`;
    if (tpId !== '07') {
        x += `
            <parteRelVtas>NO</parteRelVtas>`;
    }
    if (tpId === '06') {
        x += `
            <tipoCliente>${tipoPersona(v.identificacion)}</tipoCliente>
            <denoCli>${escapeXml(textoATS(v.nombre, 300) || 'CLIENTE')}</denoCli>`;
    }
    x += `
            <tipoComprobante>${v.tipoComprobante}</tipoComprobante>
            <tipoEmision>${v.tipoEmision || 'E'}</tipoEmision>
            <numeroComprobantes>${v.numeroComprobantes}</numeroComprobantes>
            <baseNoGraIva>${fmt2(v.baseNoGraIva)}</baseNoGraIva>
            <baseImponible>${fmt2(v.baseImponible0)}</baseImponible>
            <baseImpGrav>${fmt2(v.baseImpGrav)}</baseImpGrav>
            <montoIva>${fmt2(v.montoIva)}</montoIva>
            <montoIce>0.00</montoIce>
            <valorRetIva>${fmt2(v.valorRetIva)}</valorRetIva>
            <valorRetRenta>${fmt2(v.valorRetRenta)}</valorRetRenta>`;
    if (v.tipoComprobante !== '04') {
        const formas = (v.formasPago && v.formasPago.length ? v.formasPago : ['01']);
        x += `
            <formasDePago>${formas.map((f) => `
                <formaPago>${escapeXml(pad(f, 2))}</formaPago>`).join('')}
            </formasDePago>`;
    }
    x += `
        </detalleVentas>`;
    return x;
}

/** Base total de una venta agrupada (la nota de crédito resta). */
function baseVenta(v) {
    const base = num(v.baseImpGrav) + num(v.baseImponible0) + num(v.baseNoGraIva);
    return v.tipoComprobante === '04' ? -base : base;
}

/**
 * Construye el XML del ATS.
 * @param {object}  p.emisor   { RUC, RazonSocial, establecimientos: ['001', ...] }
 * @param {Array}   p.ventasAgrupadas  { tipoId, identificacion, nombre, tipoComprobante, tipoEmision,
 *                    codEstab, numeroComprobantes, baseImpGrav, baseImponible0, baseNoGraIva, montoIva,
 *                    valorRetIva, valorRetRenta, formasPago[] }
 * @param {Array}   p.compras
 * @param {boolean} [p.incluirVentasElectronicas=false]
 */
function construirATSXml({ emisor, anio, mes, ventasAgrupadas = [], compras = [], incluirVentasElectronicas = false }) {
    const ventas = ventasAgrupadas.filter((v) => incluirVentasElectronicas || (v.tipoEmision || 'E') !== 'E');

    // Un <ventaEst> por establecimiento del RUC (aunque no tenga ventas a reportar).
    const estabs = new Map();
    (emisor.establecimientos && emisor.establecimientos.length ? emisor.establecimientos : ['001'])
        .forEach((e) => estabs.set(pad(e, 3), 0));
    ventas.forEach((v) => {
        const e = pad(v.codEstab || '001', 3);
        estabs.set(e, (estabs.get(e) || 0) + baseVenta(v));
    });
    const listaEstab = Array.from(estabs.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([codEstab, total]) => ({ codEstab, total: Math.max(0, total) }));
    const totalVentas = listaEstab.reduce((s, e) => s + e.total, 0);

    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<iva>
    <TipoIDInformante>R</TipoIDInformante>
    <IdInformante>${escapeXml(soloDigitos(emisor.RUC))}</IdInformante>
    <razonSocial>${escapeXml(textoATS(emisor.RazonSocial, 300))}</razonSocial>
    <Anio>${String(anio).trim()}</Anio>
    <Mes>${String(parseInt(mes, 10)).padStart(2, '0')}</Mes>
    <numEstabRuc>${String(listaEstab.length).padStart(3, '0')}</numEstabRuc>
    <totalVentas>${fmt2(totalVentas)}</totalVentas>
    <codigoOperativo>IVA</codigoOperativo>`;

    if (compras.length > 0) {
        xml += `
    <compras>${compras.map(construirDetalleCompra).join('')}
    </compras>`;
    }

    if (ventas.length > 0) {
        xml += `
    <ventas>${ventas.map(construirDetalleVenta).join('')}
    </ventas>`;
    }

    xml += `
    <ventasEstablecimiento>${listaEstab.map((e) => `
        <ventaEst>
            <codEstab>${e.codEstab}</codEstab>
            <ventasEstab>${fmt2(e.total)}</ventasEstab>
            <ivaComp>0.00</ivaComp>
        </ventaEst>`).join('')}
    </ventasEstablecimiento>
</iva>
`;
    return xml;
}

/**
 * Revisiones previas a generar: avisos legibles para el usuario
 * (datos que el validador del SRI rechazaría).
 */
function validarDatosATS({ emisor, compras = [] }) {
    const avisos = [];
    if (soloDigitos(emisor.RUC).length !== 13) avisos.push('El RUC de la empresa debe tener 13 dígitos (revise Sedes → RUC).');
    if (!textoATS(emisor.RazonSocial)) avisos.push('Falta la razón social de la empresa.');
    compras.forEach((c) => {
        const ref = `Compra ${c.Establecimiento || '001'}-${c.PuntoEmision || '001'}-${c.Secuencial} (${c.Proveedor.NombreFull})`;
        const aut = soloDigitos(c.Autorizacion);
        if (!(aut.length === 10 || aut.length === 37 || aut.length === 49)) {
            avisos.push(`${ref}: el número de autorización debe tener 10 (físico) o 49 dígitos (electrónico).`);
        }
        if (!soloDigitos(c.Secuencial)) avisos.push(`${ref}: secuencial vacío.`);
        const lineasRenta = (c.RetencionLineas || []).filter((l) => l.TipoImpuesto === 'RENTA');
        if (lineasRenta.length === 0 && num(c.ValorRetencionRenta) > 0) {
            avisos.push(`${ref}: tiene retención de renta manual sin código; emítala desde Retenciones para que se reporte el código (AIR).`);
        }
    });
    return avisos;
}

// ── ZIP mínimo (un archivo, deflate) sin dependencias: el portal del SRI acepta el XML comprimido ──
const zlib = require('zlib');
const TABLA_CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = TABLA_CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function zipUnArchivo(nombre, contenido) {
    const datos = Buffer.from(contenido, 'utf8'), comp = zlib.deflateRawSync(datos, { level: 9 }), nom = Buffer.from(nombre, 'utf8');
    const d = new Date(), hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const crc = crc32(datos);
    const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(8, 8);
    loc.writeUInt16LE(hora, 10); loc.writeUInt16LE(dia, 12); loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(datos.length, 22); loc.writeUInt16LE(nom.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(hora, 12); cen.writeUInt16LE(dia, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(datos.length, 24); cen.writeUInt16LE(nom.length, 28);
    const tamLocal = loc.length + nom.length + comp.length, tamCentral = cen.length + nom.length;
    const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10); fin.writeUInt32LE(tamCentral, 12); fin.writeUInt32LE(tamLocal, 16);
    return Buffer.concat([loc, nom, comp, cen, nom, fin]);
}

module.exports = {
    zipUnArchivo, crc32,
    construirATSXml, validarDatosATS, tipoIdentificacion, tipoIdentificacionProveedor,
    formatearFecha, textoATS, soloDigitos, pad, num, fmt2
};

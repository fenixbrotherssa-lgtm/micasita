// =====================================================================
//  SELLO VISIBLE DE LA FIRMA ELECTRÓNICA (estilo FirmaEC, v4.9.0)
//  QR con los datos del firmante + "Firmado electrónicamente por: NOMBRE".
//  Antes el PDF firmado solo traía un recuadro de texto: el médico no veía
//  el QR de su firma aunque el documento sí estaba firmado (PAdES).
//  El QR de la izquierda del documento sigue siendo el de VERIFICACIÓN.
// =====================================================================
const QRCode = require('qrcode');

const limpio = v => String(v == null ? '' : v).trim();

/** Fecha ISO con la zona local (-05:00), como la escribe FirmaEC. */
function fechaIsoLocal(f) {
    const d = f ? new Date(f) : new Date();
    const p = n => String(Math.abs(Math.trunc(n))).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
        + `${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

/** Texto que lleva el QR del firmante. */
function textoSello(firma) {
    return [
        `FIRMADO POR: ${limpio(firma.titular).toUpperCase()}`,
        firma.razon ? `RAZON: ${limpio(firma.razon)}` : '',
        firma.ubicacion ? `LOCALIZACION: ${limpio(firma.ubicacion)}` : '',
        `FECHA: ${fechaIsoLocal(firma.fecha)}`,
        'VALIDAR CON: www.firmadigital.gob.ec'
    ].filter(Boolean).join('\n')
        // Sin tildes ni eñes: con caracteres no ASCII varios lectores de QR no decodifican el código
        .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E\n]/g, '');
}

/** Matriz del QR del firmante. Se dibuja como VECTOR (cuadros nítidos): una imagen escalada
 *  dentro del PDF deformaba los módulos y algunos lectores no la leían. */
async function qrSello(firma) {
    return QRCode.create(textoSello(firma), { errorCorrectionLevel: 'M' }).modules;   // { size, data }
}

function dibujarQrVector(doc, m, x, y, lado) {
    const q = 2;                              // zona de silencio (módulos en blanco alrededor)
    const k = lado / (m.size + q * 2);
    doc.save().rect(x, y, lado, lado).fill('#ffffff');
    doc.fillColor('#000000');
    for (let f = 0; f < m.size; f++) {
        for (let c = 0; c < m.size; c++) {
            if (m.data[f * m.size + c]) doc.rect(x + (c + q) * k, y + (f + q) * k, k + 0.02, k + 0.02);
        }
    }
    doc.fill('#000000').restore();
}

/**
 * Dibuja el sello en (x, y) dentro de un ancho w. Devuelve la altura usada.
 * @param {PDFKit.PDFDocument} doc
 * @param {object} firma { titular, emisor, razon, ubicacion, fecha }
 * @param {object} qr matriz de qrSello(firma)
 * @param {object} o { x, y, w, qr (tamaño del QR en pt), escala (1 = A4, ~0.75 = A5) }
 */
function dibujarSello(doc, firma, qr, o) {
    const k = o.escala || 1;
    const lado = o.qr || 58 * k;
    const nombre = limpio(firma.titular).toUpperCase();
    // Ancho del bloque: QR + texto, centrado en el espacio disponible
    const wTexto = Math.min(o.w - lado - 8 * k, 190 * k);
    const x0 = o.x + Math.max(0, (o.w - (lado + 8 * k + wTexto)) / 2);
    dibujarQrVector(doc, qr, x0, o.y, lado);
    const xt = x0 + lado + 8 * k;
    doc.fillColor('#475569').font('Helvetica').fontSize(7 * k)
        .text('Firmado electrónicamente por:', xt, o.y + 4 * k, { width: wTexto });
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10.5 * k)
        .text(nombre, xt, doc.y + 2 * k, { width: wTexto, lineGap: 0 });
    doc.fillColor('#64748b').font('Helvetica').fontSize(6 * k)
        .text(`${firma.emisor ? 'Certificado: ' + limpio(firma.emisor) + ' · ' : ''}Validar en FirmaEC`, xt, doc.y + 2 * k, { width: wTexto });
    return Math.max(lado, doc.y - o.y);
}

module.exports = { qrSello, dibujarSello, textoSello, fechaIsoLocal };

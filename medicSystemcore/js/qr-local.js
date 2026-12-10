// v4.9.0 — QR sin internet. Antes las impresiones (receta de la historia, etiqueta de inventario)
// cargaban qrcodejs desde cdnjs dentro de la ventana de impresión: la CSP de la app no lo permite y
// sin internet tampoco servía el respaldo de api.qrserver.com → la hoja salía sin QR.
// Ahora el QR se genera aquí (librería local) y viaja a la ventana como imagen (data URL).
(function () {
    window.ametraQR = function (texto, opciones) {
        const o = Object.assign({ tam: 160, oscuro: '#0f172a', claro: '#ffffff', nivel: 'M' }, opciones || {});
        if (typeof QRCode === 'undefined') return null;
        const div = document.createElement('div');
        div.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
        document.body.appendChild(div);
        try {
            new QRCode(div, { text: String(texto || ''), width: o.tam, height: o.tam, colorDark: o.oscuro, colorLight: o.claro, correctLevel: QRCode.CorrectLevel[o.nivel] || QRCode.CorrectLevel.M });
            const cv = div.querySelector('canvas');
            return cv ? cv.toDataURL('image/png') : ((div.querySelector('img') || {}).src || null);
        } catch (e) {
            console.warn('[QR local]', e);
            return null;
        } finally {
            div.remove();
        }
    };
})();

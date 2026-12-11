// ==========================================================
// VISOR DE IMÁGENES CLÍNICAS (RX / DICOM)  · CasRodsoft Development
// v4.9.0: traído de AMETRA Advanced a AMETRA-OS (odontograma: panorámica / periapicales sobre la arcada)
// ----------------------------------------------------------
// Motor propio, sin servicios externos (funciona sin internet):
//   · Lector DICOM propio: Explicit/Implicit VR Little Endian, 8/16 bits, con signo, MONOCHROME1/2,
//     RGB, rescale slope/intercept, ventana del equipo, espaciado de píxel (mediciones en mm reales)
//     y JPEG baseline encapsulado. JPG/PNG/WEBP también.
//   · Herramientas: mover/zoom al cursor, ventana-nivel (brillo/contraste), invertir, rotar, voltear,
//     distancia (mm calibrados), ángulo, ángulo de Cobb, calibración manual para RX escaneadas.
//   · Estudios privados por paciente (/api/imagenes), vinculables a la atención y a la zona del esqueleto;
//     mediciones guardadas sin alterar el archivo original.
//   ametraVisorRX.panel(contenedor, { idPaciente, idEncuentro, area, editable, region, lado, zona, alto })
// ==========================================================
(function () {
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const base = () => (window.api && window.api.baseURL) || '';
    const token = () => (window.api && window.api.getToken) ? window.api.getToken() : '';
    const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const cacheArchivos = new Map();   // id_imagen → ArrayBuffer

    // ======================= LECTOR DICOM =======================
    const VR_LARGO = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'OD', 'OL', 'UC', 'UR', 'OV', 'SV', 'UV']);
    const TS_IMPLICITO = '1.2.840.10008.1.2', TS_BIG = '1.2.840.10008.1.2.2', TS_JPEG_BASE = '1.2.840.10008.1.2.4.50';
    function leerDicom(buf) {
        const dv = new DataView(buf), u8 = new Uint8Array(buf);
        const ascii = (o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8[o + i]); return s; };
        let p = ascii(128, 4) === 'DICM' ? 132 : 0;
        const tags = {};
        let ts = TS_IMPLICITO, pixel = null;
        const texto = (o, n) => ascii(o, n).replace(/\0/g, '').trim();
        // Recorrido real de secuencias de largo indefinido (ítems y elementos anidados)
        function cabecera(q, explicito) {
            const g = dv.getUint16(q, true);
            if (g === 0xFFFE) return { g, e: dv.getUint16(q + 2, true), len: dv.getUint32(q + 4, true), v: q + 8 };
            if (explicito) { const vr = ascii(q + 4, 2); return VR_LARGO.has(vr) ? { g, len: dv.getUint32(q + 8, true), v: q + 12 } : { g, len: dv.getUint16(q + 6, true), v: q + 8 }; }
            return { g, len: dv.getUint32(q + 4, true), v: q + 8 };
        }
        function saltarSecuencia(q, explicito) {
            while (q + 8 <= buf.byteLength) {
                const h = cabecera(q, explicito);
                if (h.g === 0xFFFE && h.e === 0xE0DD) return h.v;
                if (h.g === 0xFFFE && h.e === 0xE000) {
                    if (h.len !== 0xFFFFFFFF) { q = h.v + h.len; continue; }
                    q = h.v;
                    while (q + 8 <= buf.byteLength) {
                        const k = cabecera(q, explicito);
                        if (k.g === 0xFFFE && k.e === 0xE00D) { q = k.v; break; }
                        q = k.len === 0xFFFFFFFF ? saltarSecuencia(k.v, explicito) : k.v + k.len;
                    }
                    continue;
                }
                return q;
            }
            return buf.byteLength;
        }
        while (p + 8 <= buf.byteLength) {
            const g = dv.getUint16(p, true), e = dv.getUint16(p + 2, true);
            const meta = g === 0x0002;
            const explicito = meta || ts !== TS_IMPLICITO;
            let vr = null, len, cab;
            if (g === 0xFFFE) { len = dv.getUint32(p + 4, true); cab = 8; vr = 'ITEM'; }
            else if (explicito) {
                vr = ascii(p + 4, 2);
                if (VR_LARGO.has(vr)) { len = dv.getUint32(p + 8, true); cab = 12; } else { len = dv.getUint16(p + 6, true); cab = 8; }
            } else { len = dv.getUint32(p + 4, true); cab = 8; }
            const v = p + cab;
            const clave = ((g << 16) | e) >>> 0;
            if (clave === 0x7FE00010) {
                if (len === 0xFFFFFFFF) {   // encapsulado: [tabla de offsets][fragmentos…][delimitador]
                    let q = v; const frags = [];
                    while (q + 8 <= buf.byteLength) {
                        const ig = dv.getUint16(q, true), ie = dv.getUint16(q + 2, true), il = dv.getUint32(q + 4, true);
                        if (ig === 0xFFFE && ie === 0xE0DD) break;
                        frags.push([q + 8, il]); q += 8 + il;
                    }
                    pixel = { encapsulado: true, frags: frags.slice(1) };
                } else pixel = { offset: v, len };
                break;
            }
            if (len === 0xFFFFFFFF) { p = saltarSecuencia(v, explicito); continue; }
            if (g === 0xFFFE) { p = v; continue; }
            if (v + len > buf.byteLength) break;
            tags[clave] = { o: v, len, vr };
            if (clave === 0x00020010) ts = texto(v, len);
            p = v + len;
        }
        const us = k => tags[k] ? dv.getUint16(tags[k].o, true) : null;
        const str = k => tags[k] ? texto(tags[k].o, tags[k].len) : '';
        const num = k => { const s = str(k).split('\\')[0]; return s === '' ? null : parseFloat(s); };
        const filas = us(0x00280010), cols = us(0x00280011);
        const esp = (str(0x00280030) || str(0x00181164)).split('\\').map(parseFloat);
        const info = {
            ts, filas, cols, bits: us(0x00280100) || 16, bitsAlm: us(0x00280101) || 16, signo: us(0x00280103) || 0, muestras: us(0x00280002) || 1,
            fotometria: str(0x00280004) || 'MONOCHROME2', pendiente: num(0x00281053) ?? 1, intercepto: num(0x00281052) ?? 0,
            wc: num(0x00281050), ww: num(0x00281051), espaciado: esp.length === 2 && esp.every(x => x > 0) ? esp : null,
            modalidad: str(0x00080060), fecha: str(0x00080020), region: str(0x00180015), serie: str(0x0008103E), estudio: str(0x00081030), cuadros: parseInt(str(0x00280008), 10) || 1,
            planar: us(0x00280006) || 0
        };
        if (ts === TS_BIG) throw new Error('DICOM Big Endian no soportado. Exporte el estudio como DICOM estándar (Little Endian) o JPG.');
        if (!pixel) throw new Error('El archivo DICOM no contiene imagen.');
        if (!filas || !cols) throw new Error('DICOM sin dimensiones de imagen.');
        if (pixel.encapsulado) {
            if (ts !== TS_JPEG_BASE) throw new Error(`Compresión DICOM no soportada todavía (${ts}). Exporte desde el equipo como DICOM sin compresión o JPG.`);
            const [o, n] = pixel.frags[0];
            return { info, jpeg: new Blob([u8.slice(o, o + n)], { type: 'image/jpeg' }) };
        }
        const n = filas * cols;
        if (info.muestras === 3) {
            const rgb = u8.subarray(pixel.offset, pixel.offset + n * 3);
            return { info, rgb: info.planar ? (() => { const x = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { x[i * 3] = rgb[i]; x[i * 3 + 1] = rgb[n + i]; x[i * 3 + 2] = rgb[2 * n + i]; } return x; })() : rgb };
        }
        const val = new Float32Array(n);
        if (info.bits === 16) {
            for (let i = 0; i < n; i++) { const off = pixel.offset + i * 2; val[i] = (info.signo ? dv.getInt16(off, true) : dv.getUint16(off, true)) * info.pendiente + info.intercepto; }
        } else if (info.bits === 8) {
            for (let i = 0; i < n; i++) val[i] = (info.signo ? dv.getInt8(pixel.offset + i) : u8[pixel.offset + i]) * info.pendiente + info.intercepto;
        } else if (info.bits === 32) {
            for (let i = 0; i < n; i++) { const off = pixel.offset + i * 4; val[i] = (info.signo ? dv.getInt32(off, true) : dv.getUint32(off, true)) * info.pendiente + info.intercepto; }
        } else throw new Error(`Profundidad de bits no soportada (${info.bits}).`);
        return { info, val };
    }

    // ======================= ESTILOS =======================
    const CSS = `<style id="vrx-css">
    .vrx { display: flex; flex-direction: column; gap: 8px; min-width: 0; width: 100%; }
    .vrx-tira { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; align-items: stretch; }
    .vrx-mini { flex: 0 0 auto; width: 118px; border-radius: 11px; border: 1px solid var(--am-borde, #E2E8F0); background: var(--am-vidrio-fuerte, #fff); padding: 6px 8px; cursor: pointer; font-size: 11px; line-height: 1.3; color: var(--am-texto-2, #475569); text-align: left; }
    .vrx-mini b { display: block; color: var(--am-texto, #0F172A); font-size: 11.5px; }
    .vrx-mini.on { border-color: #3355FF; box-shadow: 0 0 0 2px rgba(51,85,255,.25); }
    .vrx-mini.subir { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: #3355FF; font-weight: 600; border-style: dashed; }
    .vrx-lienzo { position: relative; border-radius: 18px; overflow: hidden; background: #000; border: 1px solid rgba(255,255,255,.08); user-select: none; }
    .vrx-lienzo canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; }
    .vrx-barra { position: absolute; top: 10px; left: 10px; right: 10px; display: flex; flex-wrap: wrap; gap: 6px; z-index: 2; pointer-events: none; }
    .vrx-barra > * { pointer-events: auto; }
    .vrx-g { display: inline-flex; background: rgba(15,23,42,.78); border: 1px solid rgba(255,255,255,.12); border-radius: 11px; padding: 3px; backdrop-filter: blur(8px); }
    .vrx-g button { border: 0; background: transparent; color: #CBD5E1; font: 600 11.5px Inter, sans-serif; padding: 6px 8px; border-radius: 8px; cursor: pointer; white-space: nowrap; }
    .vrx-g button:hover { background: rgba(255,255,255,.1); color: #fff; }
    .vrx-g button.on { background: #3355FF; color: #fff; }
    .vrx-g button:disabled { opacity: .35; cursor: default; }
    .vrx-info { position: absolute; left: 12px; bottom: 10px; z-index: 2; font: 500 11px Inter, sans-serif; color: rgba(226,232,240,.88); text-shadow: 0 1px 2px #000; pointer-events: none; line-height: 1.45; }
    .vrx-info2 { position: absolute; right: 12px; bottom: 10px; z-index: 2; font: 500 11px Inter, sans-serif; color: rgba(226,232,240,.88); text-shadow: 0 1px 2px #000; pointer-events: none; text-align: right; line-height: 1.45; }
    .vrx-vacio { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #94A3B8; font: 500 13px Inter, sans-serif; text-align: center; padding: 30px; }
    .vrx-vacio i { font-size: 34px; color: #475569; }
    .vrx-lienzo.completa { position: fixed !important; inset: 12px; z-index: 9000; height: auto !important; border-radius: 16px; }
    </style>`;

    // ======================= PANEL =======================
    async function panel(cont, op) {
        op = Object.assign({ alto: 640, editable: true }, op || {});
        if (!document.getElementById('vrx-css')) document.head.insertAdjacentHTML('beforeend', CSS);
        const raiz = document.createElement('div');
        raiz.className = 'vrx';
        raiz.innerHTML = `<div class="vrx-tira"></div>
            <div class="vrx-lienzo" style="height:${op.alto}px">
                <canvas></canvas>
                <div class="vrx-barra">
                    <div class="vrx-g" data-g="herr">
                        <button data-h="mover" class="on" title="Mover y acercar (rueda)"><i class="fas fa-hand"></i></button>
                        <button data-h="vn" title="Ventana / nivel: arrastre horizontal = contraste, vertical = brillo"><i class="fas fa-circle-half-stroke"></i></button>
                        <button data-h="dist" title="Medir distancia"><i class="fas fa-ruler"></i></button>
                        <button data-h="ang" title="Medir ángulo (3 puntos)"><i class="fas fa-angle-left"></i>°</button>
                        <button data-h="cobb" title="Ángulo de Cobb (2 líneas)">Cobb</button>
                        <button data-h="cal" title="Calibrar con una distancia conocida (RX escaneada)"><i class="fas fa-compass-drafting"></i></button>
                    </div>
                    <div class="vrx-g">
                        <button data-a="inv" title="Invertir"><i class="fas fa-circle-half-stroke fa-flip-horizontal"></i> Inv</button>
                        <button data-a="rot" title="Rotar 90°"><i class="fas fa-rotate-right"></i></button>
                        <button data-a="flip" title="Voltear horizontal"><i class="fas fa-left-right"></i></button>
                        <button data-a="ajustar" title="Ajustar a la pantalla"><i class="fas fa-expand"></i></button>
                        <button data-a="deshacer" title="Quitar la última medición"><i class="fas fa-eraser"></i></button>
                        <button data-a="guardar" title="Guardar mediciones en el estudio"><i class="fas fa-floppy-disk"></i></button>
                        <button data-a="completa" title="Pantalla completa"><i class="fas fa-up-right-and-down-left-from-center"></i></button>
                    </div>
                </div>
                <div class="vrx-info"></div><div class="vrx-info2"></div>
                <div class="vrx-vacio"><i class="fas fa-x-ray"></i><div>Sin estudios de imagen.<br>${op.editable ? 'Suba una radiografía (JPG, PNG o DICOM) con el botón <b>Subir estudio</b>.' : ''}</div></div>
            </div>`;
        cont.appendChild(raiz);
        // v4.10.0: "capa" opcional (p. ej. el Mapa RX del odontograma): una herramienta más en la barra que recibe
        // los clics/movimientos en coordenadas de la imagen y dibuja encima. Sin op.capa el visor queda igual que antes.
        if (op.capa) raiz.querySelector('[data-g=herr]').insertAdjacentHTML('afterbegin', `<button data-h="capa" title="${esc(op.capa.titulo || 'Capa')}">${op.capa.icono || '<i class="fas fa-layer-group"></i>'}</button>`);
        const lienzo = raiz.querySelector('.vrx-lienzo'), cv = lienzo.querySelector('canvas'), ctx = cv.getContext('2d');
        const info = raiz.querySelector('.vrx-info'), info2 = raiz.querySelector('.vrx-info2'), vacio = raiz.querySelector('.vrx-vacio');

        let estudios = [], actual = null;
        // Imagen fuente: lum (Float32 valores) o color (canvas)
        let F = null;     // { w, h, val, min, max, color: canvas|null, info }
        let V = null;     // estado de vista: { zoom, cx, cy, rot, flip, inv, wc, ww }
        let medidas = [], calib = null, herr = 'mover', enCurso = null, sucio = false;
        const off = document.createElement('canvas');   // imagen ya ventaneada

        // ----- lista -----
        async function cargarLista(seleccionar) {
            if (!op.idPaciente) { estudios = []; pintarTira(); return; }
            try { const r = await window.api.get(`/imagenes/paciente/${op.idPaciente}`); estudios = (r && r.data) || []; if (op.soloEstudio) estudios = estudios.filter(x => x.ID_Img_Estudio === op.soloEstudio); } catch (e) { estudios = []; }
            // Galería clínica heredada (Archivos_Multimedia): se muestra aquí para no subir dos veces la misma imagen
            if (op.incluirGaleria !== false) {
                try {
                    const g = await window.api.get(`/pacientes/imagenes/${op.idPaciente}`);
                    const lista = Array.isArray(g) ? g : ((g && (g.data || g.imagenes)) || []);
                    const srv = base().replace(/\/api\/?$/, '');
                    lista.forEach(x => {
                        const arch = x.archivo || x.URL_Archivo; if (!arch) return;
                        const ext = String(arch).split('.').pop().toLowerCase();
                        const fmt = ext === 'dcm' ? 'dcm' : ext === 'png' ? 'png' : ext === 'webp' ? 'webp' : ['jpg', 'jpeg'].includes(ext) ? 'jpg' : null;
                        if (!fmt) return;
                        const tipo = String(x.tipo || x.Tipo_Archivo || '').toUpperCase();
                        estudios.push({ ID_Imagen: 'g' + (x.ID_Archivo || arch), legado: true, url: x.url_firmada ? `${srv}${x.url_firmada}` : `${srv}/uploads/clinico/${encodeURIComponent(arch)}`, Modalidad: /RX|RAYO|RADIO/.test(tipo) ? 'RX' : /FOTO/.test(tipo) ? 'FOTO' : 'OTRO', Region: 'Galería clínica', Formato: fmt, Fecha_Estudio: String(x.fecha || x.Fecha_Subida || '').slice(0, 10), Anotaciones_JSON: null });
                    });
                } catch (_) { /* la galería es opcional */ }
            }
            pintarTira();
            const elegido = seleccionar ? estudios.find(x => x.ID_Imagen === seleccionar) : (actual ? estudios.find(x => x.ID_Imagen === actual.ID_Imagen) : null)
                || (op.zona ? estudios.find(x => x.Zona === op.zona) : null) || (op.preferir ? estudios.find(op.preferir) : null) || estudios[0];
            if (elegido) abrir(elegido); else { vacio.style.display = 'flex'; F = null; dibujar(); }
        }
        const MOD = { RX: 'RX', TC: 'TC', RM: 'RM', ECO: 'Eco', FOTO: 'Foto', OTRO: 'Otro' };
        function pintarTira() {
            const tira = raiz.querySelector('.vrx-tira');
            tira.innerHTML = (op.editable ? `<button type="button" class="vrx-mini subir"><i class="fas fa-cloud-arrow-up" style="font-size:16px"></i>Subir estudio</button>` : '') +
                estudios.map(s => `<button type="button" class="vrx-mini ${actual && actual.ID_Imagen === s.ID_Imagen ? 'on' : ''}" data-id="${s.ID_Imagen}">
                    <b>${esc(MOD[s.Modalidad] || s.Modalidad)}${s.Proyeccion ? ' · ' + esc(s.Proyeccion) : ''}</b>${esc(s.Region || 'Sin región')}${s.Lado ? ' ' + (s.Lado === 'D' ? 'der.' : s.Lado === 'I' ? 'izq.' : '') : ''}<br>
                    <span style="color:#94A3B8">${esc(s.Fecha_Estudio || String(s.Fecha_Registro || '').slice(0, 10))}${s.Formato === 'dcm' ? ' · DICOM' : ''}${s.legado ? ' · galería' : ''}</span></button>`).join('');
            tira.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const s = estudios.find(x => String(x.ID_Imagen) === b.dataset.id); if (s) abrir(s); });
            const sb = tira.querySelector('.subir'); if (sb) sb.onclick = subir;
            // v4.11.0: cámara intraoral y equipos conectados (js/equipos-imagen.js), justo después de "Subir estudio"
            if (op.editable && op.idPaciente && window.ametraEquipos) {
                const extra = document.createElement('div'); extra.style.display = 'contents';
                if (sb) sb.after(extra); else tira.prepend(extra);
                window.ametraEquipos.botonesTira(extra, ctxEquipos());
            }
        }
        const ctxEquipos = () => ({
            idPaciente: op.idPaciente, elemento: raiz, recargar: (id) => cargarLista(id),
            nombre: op.nombrePaciente || ((document.getElementById('paciente_nombre_odo') || {}).textContent || '').replace(/^\s*Paciente:\s*/i, '').trim()
        });
        if (op.editable && window.ametraEquipos) window.ametraEquipos.registrar(ctxEquipos(), pintarTira);

        async function bajar(s) {
            if (cacheArchivos.has(s.ID_Imagen)) return cacheArchivos.get(s.ID_Imagen);
            const r = s.legado ? await fetch(s.url) : await fetch(`${base()}/imagenes/${s.ID_Imagen}/archivo`, { headers: { Authorization: `Bearer ${token()}` } });
            if (!r.ok) throw new Error('No se pudo abrir el estudio (' + r.status + ')');
            const b = await r.arrayBuffer();
            cacheArchivos.set(s.ID_Imagen, b);
            return b;
        }
        const imagenDeBlob = blob => new Promise((ok, mal) => { const u = URL.createObjectURL(blob); const im = new Image(); im.onload = () => { ok(im); setTimeout(() => URL.revokeObjectURL(u), 1000); }; im.onerror = () => mal(new Error('Imagen no legible')); im.src = u; });

        async function abrir(s) {
            if (sucio && actual && actual.ID_Imagen !== s.ID_Imagen) await guardarMedidas(true);
            actual = s; pintarTira();
            vacio.style.display = 'flex'; vacio.innerHTML = '<i class="fas fa-spinner fa-spin"></i><div>Abriendo estudio…</div>';
            try {
                const buf = await bajar(s);
                let fuente;
                if (s.Formato === 'dcm') {
                    const d = leerDicom(buf);
                    if (d.jpeg) fuente = desdeImagen(await imagenDeBlob(d.jpeg), d.info);
                    else if (d.rgb) { const c = document.createElement('canvas'); c.width = d.info.cols; c.height = d.info.filas; const id = c.getContext('2d').createImageData(c.width, c.height); for (let i = 0, n = c.width * c.height; i < n; i++) { id.data[i * 4] = d.rgb[i * 3]; id.data[i * 4 + 1] = d.rgb[i * 3 + 1]; id.data[i * 4 + 2] = d.rgb[i * 3 + 2]; id.data[i * 4 + 3] = 255; } c.getContext('2d').putImageData(id, 0, 0); fuente = { w: c.width, h: c.height, color: c, info: d.info }; }
                    else {
                        let min = Infinity, max = -Infinity; for (let i = 0; i < d.val.length; i++) { const x = d.val[i]; if (x < min) min = x; if (x > max) max = x; }
                        fuente = { w: d.info.cols, h: d.info.filas, val: d.val, min, max, info: d.info };
                    }
                } else fuente = desdeImagen(await imagenDeBlob(new Blob([buf], { type: s.Formato === 'png' ? 'image/png' : s.Formato === 'webp' ? 'image/webp' : 'image/jpeg' })), null);
                F = fuente;
                let an = {}; try { an = JSON.parse(s.Anotaciones_JSON || '{}') || {}; } catch (_) { an = {}; }
                medidas = an.medidas || []; calib = an.calib || null; sucio = false;
                const mono1 = F.info && F.info.fotometria === 'MONOCHROME1';
                V = { zoom: 1, cx: F.w / 2, cy: F.h / 2, rot: an.vista ? an.vista.rot || 0 : 0, flip: an.vista ? !!an.vista.flip : false, inv: an.vista ? !!an.vista.inv : mono1,
                    wc: an.vista && an.vista.wc != null ? an.vista.wc : (F.info && F.info.wc != null && F.val ? F.info.wc : (F.val ? (F.min + F.max) / 2 : 128)),
                    ww: an.vista && an.vista.ww != null ? an.vista.ww : (F.info && F.info.ww != null && F.val ? F.info.ww : (F.val ? Math.max(1, F.max - F.min) : 256)) };
                vacio.style.display = 'none';
                ventanear(); ajustar();
                if (op.capa && op.capa.alAbrir) op.capa.alAbrir(s, capaApi);
            } catch (e) {
                F = null; vacio.style.display = 'flex'; vacio.innerHTML = `<i class="fas fa-triangle-exclamation" style="color:#F59E0B"></i><div>${esc(e.message)}</div>`; dibujar();
            }
        }
        function desdeImagen(im, inf) {
            // Grises → valores para ventana/nivel; color (fotos clínicas) → se conserva el color
            const maxLado = 4096, k = Math.min(1, maxLado / Math.max(im.naturalWidth, im.naturalHeight));
            const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
            const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(im, 0, 0, w, h);
            const d = g.getImageData(0, 0, w, h).data;
            let sat = 0; for (let i = 0; i < d.length; i += 4 * 97) sat += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
            if (sat / (d.length / (4 * 97)) > 12) return { w, h, color: c, info: inf };
            const val = new Float32Array(w * h); for (let i = 0, j = 0; i < val.length; i++, j += 4) val[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
            return { w, h, val, min: 0, max: 255, info: inf };
        }
        function ventanear() {
            if (!F) return;
            off.width = F.w; off.height = F.h;
            const g = off.getContext('2d');
            if (F.color) { g.filter = `contrast(${(256 / Math.max(1, V.ww)) * 100}%) brightness(${100 + (128 - V.wc) / 1.28}%)${V.inv ? ' invert(1)' : ''}`; g.drawImage(F.color, 0, 0); g.filter = 'none'; return; }
            const id = g.createImageData(F.w, F.h), o = id.data, lo = V.wc - V.ww / 2, k = 255 / Math.max(1e-6, V.ww);
            for (let i = 0, j = 0; i < F.val.length; i++, j += 4) {
                let x = (F.val[i] - lo) * k; x = x < 0 ? 0 : x > 255 ? 255 : x; if (V.inv) x = 255 - x;
                o[j] = o[j + 1] = o[j + 2] = x; o[j + 3] = 255;
            }
            g.putImageData(id, 0, 0);
        }

        // ----- transformaciones imagen ↔ pantalla -----
        function matriz() {
            const W = cv.width, H = cv.height, r = V.rot * Math.PI / 180;
            return new DOMMatrix().translate(W / 2, H / 2).rotate(V.rot).scale(V.flip ? -V.zoom : V.zoom, V.zoom).translate(-V.cx, -V.cy);
        }
        const aPantalla = (x, y) => { const p = matriz().transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; };
        const aImagen = (sx, sy) => { const p = matriz().inverse().transformPoint(new DOMPoint(sx, sy)); return [p.x, p.y]; };
        function ajustar() {
            if (!F) return;
            const r = V.rot % 180 !== 0, w = r ? F.h : F.w, h = r ? F.w : F.h;
            V.zoom = Math.min(cv.width / w, cv.height / h) * 0.94; V.cx = F.w / 2; V.cy = F.h / 2; dibujar();
        }

        // ----- mediciones -----
        const pxmm = () => calib ? calib : (F && F.info && F.info.espaciado ? { mmPorPx: (F.info.espaciado[0] + F.info.espaciado[1]) / 2, fuente: 'DICOM' } : null);
        const largo = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
        const fmtLargo = px => { const c = pxmm(); return c ? `${(px * c.mmPorPx).toFixed(1)} mm` : `${px.toFixed(0)} px`; };
        const anguloEntre = (a, v, b) => { const a1 = Math.atan2(a[1] - v[1], a[0] - v[0]), a2 = Math.atan2(b[1] - v[1], b[0] - v[0]); let d = Math.abs(a1 - a2) * 180 / Math.PI; return d > 180 ? 360 - d : d; };
        const cobb = (p) => { const d1 = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]), d2 = Math.atan2(p[3][1] - p[2][1], p[3][0] - p[2][0]); let d = Math.abs(d1 - d2) * 180 / Math.PI % 180; return d > 90 ? 180 - d : d; };
        const NPUNTOS = { dist: 2, ang: 3, cobb: 4, cal: 2 };
        function textoMedida(m) {
            if (m.t === 'dist') return fmtLargo(largo(m.p[0], m.p[1]));
            if (m.t === 'ang') return `${anguloEntre(m.p[0], m.p[1], m.p[2]).toFixed(1)}°`;
            if (m.t === 'cobb') return `Cobb ${cobb(m.p).toFixed(1)}°`;
            return '';
        }

        function dibujar() {
            const W = cv.width, H = cv.height;
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
            if (!F) { info.textContent = ''; info2.textContent = ''; return; }
            ctx.setTransform(matriz()); ctx.imageSmoothingEnabled = V.zoom < 2; ctx.drawImage(off, 0, 0);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            const dpr = cv.width / Math.max(1, cv.clientWidth);
            const linea = (pts, color) => { ctx.strokeStyle = color; ctx.lineWidth = 2 * dpr; ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = aPantalla(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); };
            const punto = (p, color) => { const [x, y] = aPantalla(p[0], p[1]); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 4 * dpr, 0, 7); ctx.fill(); };
            const rotulo = (p, t, color) => { const [x, y] = aPantalla(p[0], p[1]); ctx.font = `600 ${13 * dpr}px Inter, sans-serif`; const w = ctx.measureText(t).width; ctx.fillStyle = 'rgba(15,23,42,.85)'; ctx.fillRect(x + 8 * dpr, y - 18 * dpr, w + 12 * dpr, 22 * dpr); ctx.fillStyle = color; ctx.fillText(t, x + 14 * dpr, y - 2 * dpr); };
            const pintarM = (m, prov) => {
                const col = m.t === 'cobb' ? '#F472B6' : m.t === 'ang' ? '#FBBF24' : m.t === 'cal' ? '#34D399' : '#38BDF8';
                if (m.t === 'cobb') { if (m.p.length >= 2) linea(m.p.slice(0, 2), col); if (m.p.length >= 4) linea(m.p.slice(2, 4), col); else if (m.p.length === 3 && prov) linea([m.p[2], prov], col); if (m.p.length === 1 && prov) linea([m.p[0], prov], col); }
                else linea(prov ? m.p.concat([prov]) : m.p, col);
                m.p.forEach(p => punto(p, col));
                if (m.p.length === NPUNTOS[m.t]) rotulo(m.t === 'ang' ? m.p[1] : m.p[m.p.length - 1], textoMedida(m), col);
            };
            medidas.forEach(m => pintarM(m));
            if (enCurso) pintarM(enCurso, enCurso.prov);
            if (op.capa && op.capa.dibujar) { try { op.capa.dibujar(ctx, capaApi); } catch (e) { console.warn('[visor-rx] capa:', e); } ctx.setTransform(1, 0, 0, 1, 0, 0); }
            const c = pxmm();
            const I = F.info || {};
            info.innerHTML = `${esc(MOD[actual && actual.Modalidad] || '')}${actual && actual.Proyeccion ? ' · ' + esc(actual.Proyeccion) : ''}${actual && actual.Region ? ' · ' + esc(actual.Region) : ''}<br>${F.w}×${F.h}${I.modalidad ? ' · DICOM ' + esc(I.modalidad) : ''}${I.fecha ? ' · ' + esc(I.fecha.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1')) : ''}`;
            info2.innerHTML = `Zoom ${(V.zoom * 100).toFixed(0)}% · V ${V.ww.toFixed(0)} / N ${V.wc.toFixed(0)}${V.inv ? ' · invertida' : ''}<br>${c ? (c.fuente === 'DICOM' ? `Calibrada DICOM (${c.mmPorPx.toFixed(3)} mm/px)` : `Calibración manual (${c.mmPorPx.toFixed(3)} mm/px)`) : 'Sin calibrar: distancias en píxeles'}`;
        }

        // ----- interacción -----
        let arr = null, capaArr = false;
        // API que recibe la capa: conversión de coordenadas, redibujo y zoom a una zona de la imagen
        const capaApi = {
            aPantalla, aImagen, redibujar: () => dibujar(),
            dpr: () => cv.width / Math.max(1, cv.clientWidth),
            zoom: () => (V ? V.zoom : 1),
            imagen: () => (F ? { w: F.w, h: F.h } : null),
            estudio: () => actual,
            lienzo: () => off,
            enfocar: (x, y, ancho) => { if (!F || !V) return; V.cx = x; V.cy = y; if (ancho) V.zoom = Math.min(40, cv.width / ancho); dibujar(); },
            ajustar: () => ajustar(),
            herramienta: (h) => { const b = raiz.querySelector(`[data-h="${h}"]`); if (b) b.click(); }
        };
        const pos = e => { const r = cv.getBoundingClientRect(), d = cv.width / Math.max(1, r.width); return [(e.clientX - r.left) * d, (e.clientY - r.top) * d]; };
        cv.addEventListener('contextmenu', e => e.preventDefault());
        cv.addEventListener('pointerdown', e => {
            if (!F) return;
            try { cv.setPointerCapture(e.pointerId); } catch (_) { }
            const [sx, sy] = pos(e);
            if (herr === 'capa' && e.button === 0 && op.capa && op.capa.presionar && op.capa.presionar(aImagen(sx, sy), e, capaApi)) { capaArr = true; return; }
            if (['dist', 'ang', 'cobb', 'cal'].includes(herr) && e.button === 0) {
                const p = aImagen(sx, sy);
                if (!enCurso) enCurso = { t: herr, p: [] };
                enCurso.p.push(p);
                if (enCurso.p.length === NPUNTOS[herr]) {
                    const m = enCurso; enCurso = null;
                    if (m.t === 'cal') calibrar(m); else { medidas.push(m); sucio = true; }
                }
                dibujar(); return;
            }
            arr = { sx, sy, boton: e.button, wc: V.wc, ww: V.ww, cx: V.cx, cy: V.cy };
        });
        cv.addEventListener('pointermove', e => {
            if (!F) return;
            const [sx, sy] = pos(e);
            if (enCurso) { enCurso.prov = aImagen(sx, sy); dibujar(); return; }
            if (herr === 'capa' && op.capa && op.capa.mover && (capaArr || !arr)) { op.capa.mover(aImagen(sx, sy), e, capaApi, capaArr); if (capaArr) return; }
            if (!arr) return;
            const dx = sx - arr.sx, dy = sy - arr.sy;
            if (herr === 'vn' || arr.boton === 2) {
                const rango = F.val ? Math.max(1, F.max - F.min) : 256;
                V.ww = Math.max(1, arr.ww + dx * rango / 600); V.wc = arr.wc + dy * rango / 600; ventanear();
            } else {
                const m = matriz().inverse(), a = m.transformPoint(new DOMPoint(arr.sx, arr.sy)), b = m.transformPoint(new DOMPoint(sx, sy));
                V.cx = arr.cx - (b.x - a.x); V.cy = arr.cy - (b.y - a.y);
                // tras mover, recalcular desde el estado inicial para evitar deriva
                arr.sx = sx; arr.sy = sy; arr.cx = V.cx; arr.cy = V.cy;
            }
            dibujar();
        });
        const soltar = (e) => {
            if (capaArr) { capaArr = false; if (op.capa && op.capa.soltar && e) { const [sx, sy] = pos(e); op.capa.soltar(aImagen(sx, sy), e, capaApi); } }
            arr = null;
        };
        cv.addEventListener('pointerup', soltar); cv.addEventListener('pointercancel', soltar);
        cv.addEventListener('wheel', e => {
            if (!F) return; e.preventDefault();
            const [sx, sy] = pos(e), antes = aImagen(sx, sy);
            V.zoom = Math.min(40, Math.max(0.05, V.zoom * Math.exp(-e.deltaY * 0.0015)));
            const despues = aImagen(sx, sy); V.cx += antes[0] - despues[0]; V.cy += antes[1] - despues[1];
            dibujar();
        }, { passive: false });
        window.addEventListener('keydown', function tecla(e) {
            if (!raiz.isConnected) { window.removeEventListener('keydown', tecla); return; }
            if (e.key === 'Escape' && enCurso) { enCurso = null; dibujar(); }
            if (e.key === 'Escape' && lienzo.classList.contains('completa')) { lienzo.classList.remove('completa'); redimensionar(); }
        });

        async function calibrar(m) {
            const px = largo(m.p[0], m.p[1]);
            if (!window.Swal) return;
            const r = await Swal.fire({ title: 'Calibrar medición', input: 'number', inputLabel: `Longitud real de la línea trazada (${px.toFixed(0)} px), en milímetros`, inputPlaceholder: 'Ej. 25 (marcador de calibración)', showCancelButton: true, confirmButtonText: 'Calibrar', cancelButtonText: 'Cancelar',
                inputValidator: v => (!(parseFloat(v) > 0) ? 'Ingrese los milímetros reales' : undefined) });
            if (!r.isConfirmed) return;
            calib = { mmPorPx: parseFloat(r.value) / px, fuente: 'MANUAL', referencia_mm: parseFloat(r.value) };
            sucio = true; dibujar();
        }

        raiz.querySelectorAll('[data-h]').forEach(b => b.onclick = () => {
            herr = b.dataset.h; enCurso = null;
            raiz.querySelectorAll('[data-h]').forEach(x => x.classList.toggle('on', x === b));
            cv.style.cursor = herr === 'mover' ? 'grab' : herr === 'vn' ? 'ns-resize' : herr === 'capa' ? 'pointer' : 'crosshair';
            if (op.capa && op.capa.activar) op.capa.activar(herr === 'capa', capaApi);
            dibujar();
        });
        const acc = {
            inv: () => { if (!F) return; V.inv = !V.inv; ventanear(); dibujar(); sucio = true; },
            rot: () => { if (!F) return; V.rot = (V.rot + 90) % 360; ajustar(); sucio = true; },
            flip: () => { if (!F) return; V.flip = !V.flip; dibujar(); sucio = true; },
            ajustar: () => ajustar(),
            deshacer: () => { if (enCurso) enCurso = null; else if (medidas.length) { medidas.pop(); sucio = true; } dibujar(); },
            guardar: () => guardarMedidas(false),
            completa: () => { lienzo.classList.toggle('completa'); redimensionar(); }
        };
        raiz.querySelectorAll('[data-a]').forEach(b => b.onclick = () => acc[b.dataset.a] && acc[b.dataset.a]());
        if (!op.editable) { raiz.querySelector('[data-a=guardar]').disabled = true; raiz.querySelector('[data-h=cal]').disabled = true; }

        async function guardarMedidas(silencioso) {
            if (!actual || !op.editable) return;
            if (actual.legado) { if (!silencioso && window.Swal) Swal.fire('Imagen de la galería', 'Las mediciones de la galería clínica no se guardan. Para conservarlas, suba la imagen como estudio clínico (botón "Subir estudio").', 'info'); return; }
            const anotaciones = { medidas: medidas.map(m => ({ t: m.t, p: m.p.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]), valor: textoMedida(m) })), calib, vista: { rot: V.rot, flip: V.flip, inv: V.inv, wc: V.wc, ww: V.ww } };
            try {
                await window.api.put(`/imagenes/${actual.ID_Imagen}`, { anotaciones });
                actual.Anotaciones_JSON = JSON.stringify(anotaciones); sucio = false;
                if (!silencioso && window.Swal) Swal.fire({ icon: 'success', title: 'Mediciones guardadas', text: `${anotaciones.medidas.length} medición(es) en el estudio.`, timer: 1500, showConfirmButton: false });
            } catch (e) { if (!silencioso && window.Swal) Swal.fire('No se pudo guardar', e.message || '', 'error'); }
        }

        async function subir() {
            if (!window.Swal) return;
            const r = await Swal.fire({
                title: 'Subir estudio de imagen', width: 620, showCancelButton: true, confirmButtonText: 'Subir', cancelButtonText: 'Cancelar', focusConfirm: false,
                html: `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;text-align:left;font-size:12px;font-weight:600;color:#4F5A6E">
                    <label style="grid-column:1/-1">Archivo (JPG, PNG, WEBP o DICOM .dcm · máx. 60 MB)<input id="vrx-f" type="file" accept=".jpg,.jpeg,.png,.webp,.dcm,.dicom,image/*,application/dicom" class="swal2-file" style="margin:4px 0 0;width:100%"></label>
                    <label>Modalidad<select id="vrx-m" class="swal2-select" style="margin:4px 0 0;width:100%">${['RX', 'TC', 'RM', 'ECO', 'MG', 'DXA', 'FL', 'FOTO', 'OTRO'].map(m => `<option value="${m}" ${op.modalidad === m ? 'selected' : ''}>${{ RX: 'Radiografía', TC: 'Tomografía', RM: 'Resonancia', ECO: 'Ecografía', MG: 'Mamografía', DXA: 'Densitometría', FL: 'Fluoroscopia', FOTO: 'Foto clínica', OTRO: 'Otro' }[m]}</option>`).join('')}</select></label>
                    <label>Proyección<select id="vrx-p" class="swal2-select" style="margin:4px 0 0;width:100%"><option value="">—</option>${['Panorámica', 'Periapical', 'Aleta de mordida (bitewing)', 'Oclusal', 'Cefalométrica lateral', 'CBCT / tomografía', 'Foto intraoral', 'Foto extraoral', 'AP', 'PA', 'Lateral', 'Oblicua', 'Corte axial', 'Corte coronal', 'Corte sagital'].map(x => `<option>${x}</option>`).join('')}</select></label>
                    <label>Región<input id="vrx-r" class="swal2-input" style="margin:4px 0 0;width:100%" value="${esc(op.region || '')}" placeholder="Ej. Maxilar y mandíbula, pieza 36, sector anterior"></label>
                    <label>Lado<select id="vrx-l" class="swal2-select" style="margin:4px 0 0;width:100%"><option value="">—</option><option value="D" ${op.lado === 'D' ? 'selected' : ''}>Derecho</option><option value="I" ${op.lado === 'I' ? 'selected' : ''}>Izquierdo</option><option value="C" ${op.lado === 'C' ? 'selected' : ''}>Central / bilateral</option></select></label>
                    <label>Fecha del estudio<input id="vrx-d" type="date" class="swal2-input" style="margin:4px 0 0;width:100%" value="${hoy()}"></label>
                    <label style="grid-column:1/-1">Descripción / informe<textarea id="vrx-t" class="swal2-textarea" style="margin:4px 0 0;width:100%;height:70px" placeholder="Hallazgos, control post-endodoncia, etc."></textarea></label></div>`,
                preConfirm: () => {
                    const f = document.getElementById('vrx-f').files[0];
                    if (!f) { Swal.showValidationMessage('Seleccione el archivo'); return false; }
                    if (f.size > 60 * 1024 * 1024) { Swal.showValidationMessage('El archivo pasa de 60 MB'); return false; }
                    return { f, modalidad: document.getElementById('vrx-m').value, proyeccion: document.getElementById('vrx-p').value, region: document.getElementById('vrx-r').value, lado: document.getElementById('vrx-l').value, fecha_estudio: document.getElementById('vrx-d').value, descripcion: document.getElementById('vrx-t').value };
                }
            });
            if (!r.value) return;
            const fd = new FormData();
            fd.append('archivo', r.value.f);
            ['modalidad', 'proyeccion', 'region', 'lado', 'fecha_estudio', 'descripcion'].forEach(k => fd.append(k, r.value[k] || ''));
            if (op.idEncuentro) fd.append('id_encuentro', op.idEncuentro);
            if (op.idImgEstudio) fd.append('id_img_estudio', op.idImgEstudio);
            if (op.area) fd.append('area', op.area);
            if (op.zona) fd.append('zona', op.zona);
            Swal.fire({ title: 'Subiendo estudio…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
            try {
                const resp = await fetch(`${base()}/imagenes/paciente/${op.idPaciente}`, { method: 'POST', headers: { Authorization: `Bearer ${token()}` }, body: fd });
                const j = await resp.json().catch(() => ({}));
                if (!resp.ok) throw new Error(j.message || 'Error ' + resp.status);
                Swal.close();
                await cargarLista(j.id_imagen);
                if (op.alSubir) op.alSubir(j);
            } catch (e) { Swal.fire('No se pudo subir', e.message || '', 'error'); }
        }

        function redimensionar() {
            const d = Math.min(2, window.devicePixelRatio || 1), w = Math.min(4000, lienzo.clientWidth), h = Math.min(4000, lienzo.clientHeight);
            if (!w || !h) return;
            if (Math.round(w * d) === cv.width && Math.round(h * d) === cv.height) return;
            const antes = cv.width;
            cv.width = Math.round(w * d); cv.height = Math.round(h * d);
            if (F && antes && antes !== cv.width && V) V.zoom *= cv.width / antes;
            dibujar();
        }
        const ro = new ResizeObserver(redimensionar); ro.observe(lienzo);
        redimensionar();
        await cargarLista();

        return {
            elemento: raiz,
            recargar: (id) => cargarLista(id),
            contexto: (o) => Object.assign(op, o || {}),
            guardar: () => guardarMedidas(true),
            estudios: () => estudios.slice(),
            actual: () => actual,
            medidas: () => medidas.map(m => ({ t: m.t, valor: textoMedida(m) })),
            capa: capaApi,
            captura: (w) => { if (!F) return null; const c = document.createElement('canvas'), k = (w || 320) / cv.width; c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k); c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8); },
            destruir: () => { ro.disconnect(); raiz.remove(); }
        };
    }

    window.ametraVisorRX = { panel, leerDicom };

})();

// =====================================================================================================
// v4.11.0 EQUIPOS DE IMAGEN (configuración por PC, en localStorage 'ametra_equipos')
//  · Cámara intraoral (USB, se ve como cámara web): vista en vivo, captura con botón / Espacio / Enter / el botón
//    de la propia cámara o un pedal (tecla aprendida), pieza por foto y guardado como estudio FOTO del paciente.
//  · Sensores RX, panorámicos y escáneres: "carpeta de intercambio". El programa del equipo guarda cada imagen en
//    una carpeta; la app de escritorio la vigila (main.js) y pregunta a qué paciente va. Nunca borra ni mueve nada.
// Todo se guarda con la ruta de siempre: POST /api/imagenes/paciente/:id (formato real verificado en el servidor).
// Lo usa el visor RX del odontograma (js/visor-rx.js): botones "Cámara intraoral", "Del equipo" y "Equipos".
// =====================================================================================================
(function () {
    const CLAVE = 'ametra_equipos';
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const base = () => (window.api && window.api.baseURL) || (window.appConfig && window.appConfig.baseURL) || 'http://localhost:8000/api';
    const token = () => (window.api && window.api.getToken) ? window.api.getToken() : '';
    const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const E = window._electronEquipos || null;
    const PIEZAS = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
    const TIPOS = {
        RX_PERI: { t: 'Sensor RX intraoral', modalidad: 'RX', proyeccion: 'Periapical' },
        RX_PANO: { t: 'Panorámico', modalidad: 'RX', proyeccion: 'Panorámica' },
        RX_CEFA: { t: 'Cefalométrico', modalidad: 'RX', proyeccion: 'Cefalométrica lateral' },
        CBCT: { t: 'Tomógrafo (CBCT)', modalidad: 'TC', proyeccion: 'CBCT / tomografía' },
        FOTO: { t: 'Cámara / escáner de fotos', modalidad: 'FOTO', proyeccion: 'Foto intraoral' }
    };

    function leerCfg() {
        let c = {}; try { c = JSON.parse(localStorage.getItem(CLAVE) || '{}') || {}; } catch (_) { c = {}; }
        c.camara = Object.assign({ deviceId: '', etiqueta: '', res: '1920x1080', espejo: false, tecla: null, teclaNombre: '' }, c.camara || {});
        c.carpetas = Array.isArray(c.carpetas) ? c.carpetas : [];
        return c;
    }
    function guardarCfg(c) { try { localStorage.setItem(CLAVE, JSON.stringify(c)); } catch (_) { } }

    // ---------------------------------------------------------------- estilos
    const CSS = `<style id="eqi-css">
    .eqi-fondo { position: fixed; inset: 0; z-index: 9500; background: rgba(2,6,23,.72); display: flex; align-items: center; justify-content: center; padding: 18px; font-family: Inter, system-ui, sans-serif; }
    .eqi-caja { background: #0f172a; color: #e2e8f0; border: 1px solid rgba(255,255,255,.1); border-radius: 18px; width: min(1180px, 100%); max-height: 100%; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 30px 80px rgba(0,0,0,.5); }
    .eqi-caja.claro { background: #fff; color: #0f172a; width: min(860px, 100%); }
    .eqi-cab { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid rgba(148,163,184,.18); }
    .eqi-cab h3 { margin: 0; font-size: 15px; font-weight: 700; flex: 1; }
    .eqi-cab small { font-weight: 500; color: #94a3b8; }
    .eqi-x { border: 0; background: transparent; color: inherit; font-size: 20px; cursor: pointer; padding: 2px 8px; border-radius: 8px; }
    .eqi-x:hover { background: rgba(148,163,184,.18); }
    .eqi-cuerpo { display: flex; gap: 14px; padding: 14px 16px; min-height: 0; flex: 1; }
    .eqi-video { position: relative; flex: 1; min-width: 0; background: #000; border-radius: 14px; overflow: hidden; display: flex; align-items: center; justify-content: center; aspect-ratio: 16/10; }
    .eqi-video video { width: 100%; height: 100%; object-fit: contain; }
    .eqi-video .eqi-msg { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center; text-align: center; color: #94a3b8; font-size: 13px; padding: 30px; }
    .eqi-video .eqi-msg i { font-size: 34px; color: #475569; }
    .eqi-flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; transition: opacity .25s; }
    .eqi-lado { width: 250px; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
    .eqi-lado label { font-size: 11px; font-weight: 600; color: #94a3b8; display: flex; flex-direction: column; gap: 4px; }
    .eqi-lado select, .eqi-lado input[type=text] { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 9px; padding: 7px 8px; font-size: 12.5px; }
    .eqi-btn { border: 0; border-radius: 11px; padding: 10px 14px; font: 700 13px Inter, sans-serif; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
    .eqi-btn.prim { background: #0891b2; color: #fff; }
    .eqi-btn.prim:hover { background: #0e7490; }
    .eqi-btn.ok { background: #16a34a; color: #fff; }
    .eqi-btn.sec { background: rgba(148,163,184,.16); color: inherit; }
    .eqi-btn:disabled { opacity: .45; cursor: default; }
    .eqi-btn.grande { padding: 16px; font-size: 15px; }
    .eqi-tiras { display: flex; flex-direction: column; gap: 8px; overflow-y: auto; min-height: 60px; flex: 1; }
    .eqi-foto { display: flex; gap: 8px; align-items: center; background: #1e293b; border-radius: 10px; padding: 6px; }
    .eqi-foto img { width: 86px; height: 56px; object-fit: cover; border-radius: 7px; background: #000; }
    .eqi-foto select { flex: 1; min-width: 0; background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 7px; font-size: 11.5px; padding: 4px; }
    .eqi-foto button { border: 0; background: transparent; color: #f87171; cursor: pointer; font-size: 14px; }
    .eqi-ayuda { font-size: 11.5px; color: #94a3b8; line-height: 1.45; }
    .eqi-ayuda kbd { background: #334155; color: #e2e8f0; border-radius: 5px; padding: 1px 6px; font: 600 11px Inter, sans-serif; }
    .eqi-sec { padding: 14px 18px; border-bottom: 1px solid #e2e8f0; }
    .eqi-sec h4 { margin: 0 0 4px; font-size: 14px; display: flex; align-items: center; gap: 8px; }
    .eqi-sec p { margin: 0 0 10px; font-size: 12px; color: #64748b; line-height: 1.5; }
    .eqi-fila { display: grid; grid-template-columns: 1.1fr 1fr 1.6fr auto auto; gap: 8px; align-items: center; margin-bottom: 8px; }
    .eqi-fila input, .eqi-fila select, .eqi-cfg select { border: 1px solid #cbd5e1; border-radius: 9px; padding: 7px 8px; font-size: 12.5px; background: #fff; color: #0f172a; min-width: 0; }
    .eqi-ruta { font-size: 11.5px; color: #334155; background: #f1f5f9; border-radius: 9px; padding: 7px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
    .eqi-estado { font-size: 11px; font-weight: 600; white-space: nowrap; }
    .eqi-cfg { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; font-size: 12px; font-weight: 600; color: #475569; }
    .eqi-cfg label { display: flex; flex-direction: column; gap: 4px; }
    .eqi-mini-video { width: 100%; aspect-ratio: 16/9; background: #000; border-radius: 12px; overflow: hidden; }
    .eqi-mini-video video { width: 100%; height: 100%; object-fit: contain; }
    .eqi-aviso { position: fixed; right: 18px; bottom: 18px; z-index: 9400; background: #0f172a; color: #e2e8f0; border: 1px solid #0891b2; border-radius: 14px; padding: 12px 14px; font: 500 12.5px Inter, sans-serif; box-shadow: 0 14px 40px rgba(0,0,0,.35); max-width: 340px; display: flex; gap: 10px; align-items: flex-start; }
    .eqi-aviso i { color: #22d3ee; font-size: 18px; margin-top: 2px; }
    .eqi-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; max-height: 52vh; overflow: auto; text-align: left; }
    .eqi-item { border: 1px solid #e2e8f0; border-radius: 11px; padding: 6px; font-size: 11px; color: #475569; display: flex; flex-direction: column; gap: 4px; cursor: pointer; }
    .eqi-item.on { border-color: #0891b2; box-shadow: 0 0 0 2px rgba(8,145,178,.25); }
    .eqi-item .pv { height: 90px; border-radius: 8px; background: #0f172a center/cover no-repeat; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 22px; }
    </style>`;
    const css = () => { if (!document.getElementById('eqi-css')) document.head.insertAdjacentHTML('beforeend', CSS); };

    // ---------------------------------------------------------------- subida
    async function subir(idPaciente, blob, nombre, campos) {
        const fd = new FormData();
        fd.append('archivo', blob, nombre);
        Object.entries(campos || {}).forEach(([k, v]) => { if (v != null && v !== '') fd.append(k, v); });
        const r = await fetch(`${base()}/imagenes/paciente/${idPaciente}`, { method: 'POST', headers: { Authorization: `Bearer ${token()}` }, body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || 'Error ' + r.status);
        return j;
    }

    // ---------------------------------------------------------------- cámara
    async function abrirCamara(deviceId, res) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Este equipo no permite usar cámaras.');
        const [w, h] = String(res || '1920x1080').split('x').map(Number);
        const video = res === 'max' ? { width: { ideal: 4096 }, height: { ideal: 2160 } } : { width: { ideal: w }, height: { ideal: h } };
        if (deviceId) video.deviceId = { exact: deviceId };
        try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); }
        catch (e) {
            if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return abrirCamara('', res);   // la cámara guardada ya no está: usar la que haya
            throw e;
        }
    }
    const camaras = async () => { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (_) { return []; } };
    const errorCamara = e => e && e.name === 'NotAllowedError' ? 'Windows no dio permiso para usar la cámara. Revise Configuración de Windows → Privacidad → Cámara y permita el acceso a las aplicaciones de escritorio.'
        : e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') ? 'No se detecta ninguna cámara. Conecte la cámara intraoral por USB y espere unos segundos a que Windows la reconozca.'
        : e && e.name === 'NotReadableError' ? 'La cámara está ocupada por otro programa (por ejemplo, el software del fabricante). Ciérrelo y vuelva a intentar.'
        : (e && e.message) || 'No se pudo abrir la cámara.';
    const nombreTecla = e => e.code === 'Space' ? 'Espacio' : e.key && e.key.length === 1 ? e.key.toUpperCase() : (e.key || e.code);

    // captura intraoral. op: { idPaciente, nombre, alGuardar(ids) }
    async function capturar(op) {
        op = op || {};
        if (!op.idPaciente) { if (window.Swal) Swal.fire('Seleccione un paciente', 'Abra primero el odontograma del paciente.', 'info'); return; }
        css();
        const cfg = leerCfg();
        const fotos = [];   // { blob, url, pieza }
        let flujo = null, piezaActual = '', cerrado = false;
        const fondo = document.createElement('div');
        fondo.className = 'eqi-fondo';
        fondo.innerHTML = `<div class="eqi-caja">
            <div class="eqi-cab"><i class="fas fa-camera" style="color:#22d3ee"></i><h3>Cámara intraoral <small>· ${esc(op.nombre || 'Paciente')}</small></h3>
                <button class="eqi-x" data-x="cerrar" title="Cerrar (Esc)">×</button></div>
            <div class="eqi-cuerpo">
                <div class="eqi-video"><video autoplay playsinline muted></video><div class="eqi-flash"></div>
                    <div class="eqi-msg"><i class="fas fa-spinner fa-spin"></i><div>Abriendo la cámara…</div></div></div>
                <div class="eqi-lado">
                    <label>Cámara<select data-c="cam"></select></label>
                    <label>Pieza o zona de la próxima foto<select data-c="pieza"><option value="">Boca / zona general</option>
                        <optgroup label="Superior">${PIEZAS.slice(0, 16).map(p => `<option>${p}</option>`).join('')}</optgroup>
                        <optgroup label="Inferior">${PIEZAS.slice(16).map(p => `<option>${p}</option>`).join('')}</optgroup></select></label>
                    <button class="eqi-btn prim grande" data-x="foto" disabled><i class="fas fa-camera"></i> Capturar</button>
                    <div class="eqi-ayuda">También captura con <kbd>Espacio</kbd>, <kbd>Enter</kbd>${cfg.camara.tecla ? ` o el botón de la cámara (<kbd>${esc(cfg.camara.teclaNombre)}</kbd>)` : ''}. Configure el botón de la cámara o un pedal en <b>Equipos</b>.</div>
                    <div class="eqi-tiras"></div>
                    <label style="flex-direction:row;align-items:center;gap:6px;color:#cbd5e1"><input type="checkbox" data-c="espejo" ${cfg.camara.espejo ? 'checked' : ''}> Imagen en espejo</label>
                    <button class="eqi-btn ok" data-x="guardar" disabled><i class="fas fa-floppy-disk"></i> Guardar</button>
                </div>
            </div></div>`;
        document.body.appendChild(fondo);
        const q = s => fondo.querySelector(s);
        const video = q('video'), msg = q('.eqi-msg'), selCam = q('[data-c=cam]'), selPieza = q('[data-c=pieza]'), btnFoto = q('[data-x=foto]'), btnGuardar = q('[data-x=guardar]'), chkEspejo = q('[data-c=espejo]');
        const espejo = () => { video.style.transform = chkEspejo.checked ? 'scaleX(-1)' : ''; };
        espejo();

        async function encender(deviceId) {
            if (flujo) flujo.getTracks().forEach(t => t.stop());
            flujo = null; btnFoto.disabled = true;
            msg.style.display = 'flex'; msg.innerHTML = '<i class="fas fa-spinner fa-spin"></i><div>Abriendo la cámara…</div>';
            try {
                flujo = await abrirCamara(deviceId, cfg.camara.res);
                if (cerrado) { flujo.getTracks().forEach(t => t.stop()); return; }
                video.srcObject = flujo; await video.play().catch(() => { });
                msg.style.display = 'none'; btnFoto.disabled = false;
                const actual = flujo.getVideoTracks()[0];
                const lista = await camaras();
                const idAct = actual && actual.getSettings().deviceId;
                selCam.innerHTML = lista.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === idAct ? 'selected' : ''}>${esc(d.label || 'Cámara ' + (i + 1))}</option>`).join('');
            } catch (e) {
                msg.style.display = 'flex'; msg.innerHTML = `<i class="fas fa-video-slash"></i><div>${esc(errorCamara(e))}</div><button class="eqi-btn sec" data-x="reintentar"><i class="fas fa-rotate"></i> Reintentar</button>`;
                const r = msg.querySelector('[data-x=reintentar]'); if (r) r.onclick = () => encender(selCam.value || cfg.camara.deviceId);
            }
        }

        function pintarFotos() {
            const t = q('.eqi-tiras');
            t.innerHTML = fotos.length ? fotos.map((f, i) => `<div class="eqi-foto"><img src="${f.url}"><select data-i="${i}"><option value="">Boca / general</option>${PIEZAS.map(p => `<option ${String(p) === f.pieza ? 'selected' : ''}>${p}</option>`).join('')}</select><button data-b="${i}" title="Descartar"><i class="fas fa-trash"></i></button></div>`).reverse().join('')
                : '<div class="eqi-ayuda" style="text-align:center;padding:14px 4px">Las fotos capturadas aparecen aquí. Puede cambiar la pieza de cada una antes de guardar.</div>';
            t.querySelectorAll('select[data-i]').forEach(s => s.onchange = () => { fotos[+s.dataset.i].pieza = s.value; });
            t.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { const f = fotos.splice(+b.dataset.b, 1)[0]; URL.revokeObjectURL(f.url); pintarFotos(); });
            btnGuardar.disabled = !fotos.length;
            btnGuardar.innerHTML = `<i class="fas fa-floppy-disk"></i> Guardar ${fotos.length ? fotos.length + ' foto' + (fotos.length > 1 ? 's' : '') : ''}`;
        }

        function tomar() {
            if (btnFoto.disabled || !video.videoWidth) return;
            const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
            const x = c.getContext('2d');
            if (chkEspejo.checked) { x.translate(c.width, 0); x.scale(-1, 1); }
            x.drawImage(video, 0, 0);
            const fl = q('.eqi-flash'); fl.style.transition = 'none'; fl.style.opacity = '.7'; requestAnimationFrame(() => { fl.style.transition = 'opacity .3s'; fl.style.opacity = '0'; });
            c.toBlob(b => { if (!b) return; fotos.push({ blob: b, url: URL.createObjectURL(b), pieza: piezaActual }); pintarFotos(); }, 'image/jpeg', 0.92);
        }

        async function guardar() {
            if (!fotos.length) return;
            btnGuardar.disabled = true; btnFoto.disabled = true;
            const ids = []; let fallo = null;
            for (let i = 0; i < fotos.length; i++) {
                btnGuardar.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Guardando ${i + 1} de ${fotos.length}…`;
                const f = fotos[i];
                const sello = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
                try {
                    const j = await subir(op.idPaciente, f.blob, `intraoral-${sello}-${i + 1}.jpg`, {
                        modalidad: 'FOTO', proyeccion: 'Foto intraoral', region: f.pieza ? 'Pieza ' + f.pieza : 'Boca / zona general',
                        fecha_estudio: hoy(), descripcion: 'Cámara intraoral' + (selCam.selectedOptions[0] ? ' · ' + selCam.selectedOptions[0].textContent : ''), area: 'ODONTOLOGIA'
                    });
                    ids.push(j.id_imagen); f.ok = true;
                } catch (e) { fallo = e; break; }
            }
            fotos.filter(f => f.ok).forEach(f => URL.revokeObjectURL(f.url));
            for (let i = fotos.length - 1; i >= 0; i--) if (fotos[i].ok) fotos.splice(i, 1);
            pintarFotos(); btnFoto.disabled = !flujo;
            if (ids.length && op.alGuardar) { try { op.alGuardar(ids); } catch (_) { } }
            if (fallo) { if (window.Swal) Swal.fire('No se pudo guardar', `${ids.length} foto(s) guardada(s). Error: ${fallo.message}. Las fotos que faltan siguen en la lista.`, 'error'); return; }
            cerrar(true);
            if (window.Swal) Swal.fire({ icon: 'success', title: `${ids.length} foto${ids.length > 1 ? 's' : ''} guardada${ids.length > 1 ? 's' : ''}`, text: 'Quedan en los estudios de imagen del paciente.', timer: 1800, showConfirmButton: false });
        }

        async function cerrar(forzar) {
            if (!forzar && fotos.length && window.Swal) {
                const r = await Swal.fire({ icon: 'warning', title: 'Hay fotos sin guardar', text: `${fotos.length} foto(s) se perderán.`, showCancelButton: true, confirmButtonText: 'Salir sin guardar', cancelButtonText: 'Volver', confirmButtonColor: '#dc2626' });
                if (!r.isConfirmed) return;
            }
            cerrado = true;
            if (flujo) flujo.getTracks().forEach(t => t.stop());
            fotos.forEach(f => URL.revokeObjectURL(f.url));
            window.removeEventListener('keydown', tecla, true);
            fondo.remove();
        }

        function tecla(e) {
            if (!fondo.isConnected || document.querySelector('.swal2-container')) return;
            if (e.target && /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName) && e.code !== 'Escape' && e.code !== cfg.camara.tecla) return;
            if (e.code === 'Escape') { e.preventDefault(); cerrar(); return; }
            if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || (cfg.camara.tecla && e.code === cfg.camara.tecla)) { e.preventDefault(); e.stopPropagation(); tomar(); }
        }
        window.addEventListener('keydown', tecla, true);
        q('[data-x=cerrar]').onclick = () => cerrar();
        btnFoto.onclick = tomar;
        btnGuardar.onclick = guardar;
        selPieza.onchange = () => { piezaActual = selPieza.value; };
        selCam.onchange = () => { cfg.camara.deviceId = selCam.value; cfg.camara.etiqueta = selCam.selectedOptions[0] ? selCam.selectedOptions[0].textContent : ''; guardarCfg(Object.assign(leerCfg(), { camara: cfg.camara })); encender(selCam.value); };
        chkEspejo.onchange = () => { espejo(); const c = leerCfg(); c.camara.espejo = chkEspejo.checked; guardarCfg(c); };
        pintarFotos();
        encender(cfg.camara.deviceId);
        return { tomar, cerrar: () => cerrar(true), fotos: () => fotos.length };
    }

    // ---------------------------------------------------------------- carpeta de intercambio
    const estadoCarpetas = {};   // id → { ok, error }
    const pendientes = [];       // { id, ruta, nombre, bytes, fecha, equipo }
    let destino = null;          // { idPaciente, nombre, recargar, elemento }
    let lote = null, avisoEl = null;

    async function vigilar() {
        if (!E) return;
        const activas = leerCfg().carpetas.filter(c => c.activa !== false && c.ruta);
        const r = await E.vigilar(activas.map(c => ({ id: c.id, ruta: c.ruta }))).catch(() => []);
        Object.keys(estadoCarpetas).forEach(k => delete estadoCarpetas[k]);
        (r || []).forEach(x => { estadoCarpetas[x.id] = x; });
        return r;
    }

    function destinoValido() {
        return destino && destino.elemento && destino.elemento.isConnected && destino.elemento.offsetParent !== null ? destino : null;
    }

    function avisar(texto) {
        css();
        if (avisoEl) avisoEl.remove();
        avisoEl = document.createElement('div');
        avisoEl.className = 'eqi-aviso';
        avisoEl.innerHTML = `<i class="fas fa-satellite-dish"></i><div>${texto}</div><button class="eqi-x" style="font-size:16px;margin:-4px -6px 0 0">×</button>`;
        avisoEl.querySelector('button').onclick = () => { avisoEl.remove(); avisoEl = null; };
        document.body.appendChild(avisoEl);
        const el = avisoEl; setTimeout(() => { if (el.isConnected) el.remove(); }, 12000);
    }

    function alLlegar(a) {
        const c = leerCfg().carpetas.find(x => x.id === a.id);
        if (!c || pendientes.some(p => p.ruta === a.ruta)) return;
        pendientes.push(Object.assign({}, a, { equipo: c }));
        refrescarTiras();
        clearTimeout(lote);
        // un sensor puede mandar varias tomas seguidas (serie periapical): se agrupan en un solo aviso
        lote = setTimeout(() => {
            const d = destinoValido();
            if (d && !document.querySelector('.swal2-container') && !document.querySelector('.eqi-fondo')) importar(d);
            else avisar(`<b>${pendientes.length} imagen(es) nuevas</b> del equipo <b>${esc(c.nombre)}</b>.<br>Abra el odontograma del paciente y pulse <b>Del equipo</b> en los estudios de imagen para guardarlas.`);
        }, 1500);
    }
    if (E) E.alLlegar(alLlegar);

    const vistaPrevia = async (p) => {
        if (/\.(dcm|dicom)$/i.test(p.nombre)) return null;
        try { const buf = await E.leer(p.ruta); return URL.createObjectURL(new Blob([buf], { type: /\.png$/i.test(p.nombre) ? 'image/png' : /\.webp$/i.test(p.nombre) ? 'image/webp' : 'image/jpeg' })); } catch (_) { return null; }
    };

    // guarda las imágenes recibidas en el paciente d (con confirmación y selección)
    async function importar(d, lista) {
        d = d || destinoValido();
        if (!d || !window.Swal) return;
        lista = lista || pendientes.slice();
        if (!lista.length) { Swal.fire('Sin imágenes nuevas', 'Todavía no llegó ninguna imagen de los equipos configurados. Puede traer las últimas de la carpeta con "Buscar en la carpeta".', 'info'); return; }
        const vistas = await Promise.all(lista.map(vistaPrevia));
        const marcadas = new Set(lista.map((_, i) => i));
        const r = await Swal.fire({
            title: 'Imágenes recibidas de los equipos', width: 760, showCancelButton: true, confirmButtonText: 'Guardar en el paciente', cancelButtonText: 'Después', confirmButtonColor: '#0891b2',
            html: `<div style="text-align:left;font-size:13px;margin-bottom:10px">Se guardarán en <b>${esc(d.nombre || 'el paciente abierto')}</b>. Toque una imagen para quitarla de la selección.</div>
                <div class="eqi-lista">${lista.map((p, i) => `<div class="eqi-item on" data-i="${i}"><div class="pv" style="${vistas[i] ? `background-image:url('${vistas[i]}')` : ''}">${vistas[i] ? '' : '<i class="fas fa-x-ray"></i>'}</div>
                    <b style="color:#0f172a">${esc(TIPOS[p.equipo.tipo] ? TIPOS[p.equipo.tipo].proyeccion : '')}</b>${esc(p.equipo.nombre)}<br><span style="color:#94a3b8">${esc(p.nombre)} · ${new Date(p.fecha).toLocaleTimeString()}</span></div>`).join('')}</div>`,
            didOpen: () => { css(); document.querySelectorAll('.eqi-item').forEach(el => el.onclick = () => { const i = +el.dataset.i; if (marcadas.has(i)) marcadas.delete(i); else marcadas.add(i); el.classList.toggle('on', marcadas.has(i)); }); }
        });
        vistas.forEach(u => u && URL.revokeObjectURL(u));
        if (!r.isConfirmed) { refrescarTiras(); return; }
        const elegidas = lista.filter((_, i) => marcadas.has(i));
        Swal.fire({ title: 'Guardando imágenes…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const ids = []; let fallo = null;
        for (const p of elegidas) {
            try {
                const buf = await E.leer(p.ruta);
                const t = TIPOS[p.equipo.tipo] || TIPOS.RX_PERI;
                const j = await subir(d.idPaciente, new Blob([buf]), p.nombre, { modalidad: t.modalidad, proyeccion: t.proyeccion, region: p.equipo.tipo === 'RX_PANO' ? 'Maxilar y mandíbula' : '', fecha_estudio: hoy(), descripcion: 'Recibida del equipo ' + p.equipo.nombre, area: 'ODONTOLOGIA' });
                ids.push(j.id_imagen);
            } catch (e) { fallo = { p, e }; break; }
            const k = pendientes.findIndex(x => x.ruta === p.ruta); if (k >= 0) pendientes.splice(k, 1);
        }
        // las no elegidas también salen de la bandeja (el archivo sigue en la carpeta del equipo)
        lista.filter((_, i) => !marcadas.has(i)).forEach(p => { const k = pendientes.findIndex(x => x.ruta === p.ruta); if (k >= 0) pendientes.splice(k, 1); });
        refrescarTiras();
        if (ids.length && d.recargar) { try { await d.recargar(ids[ids.length - 1]); } catch (_) { } }
        if (fallo) Swal.fire('No se pudo guardar', `${ids.length} imagen(es) guardada(s). "${fallo.p.nombre}": ${fallo.e.message}`, 'error');
        else Swal.fire({ icon: 'success', title: `${ids.length} imagen${ids.length !== 1 ? 'es' : ''} guardada${ids.length !== 1 ? 's' : ''}`, timer: 1600, showConfirmButton: false });
    }

    // trae a mano las últimas imágenes de las carpetas (las que llegaron con la app cerrada)
    async function buscarEnCarpetas(d) {
        if (!E) return;
        await vigilar();
        const cs = leerCfg().carpetas.filter(c => c.activa !== false && c.ruta && estadoCarpetas[c.id] && estadoCarpetas[c.id].ok);
        if (!cs.length) { if (window.Swal) Swal.fire('Sin equipos configurados', 'Configure primero la carpeta de cada equipo en "Equipos".', 'info'); return; }
        const todas = [];
        for (const c of cs) (await E.recientes(c.ruta, 12)).forEach(x => todas.push(Object.assign(x, { id: c.id, equipo: c })));
        todas.sort((a, b) => b.fecha - a.fecha);
        importar(d, todas.slice(0, 24));
    }

    const tiras = new Set();
    function refrescarTiras() { tiras.forEach(f => { try { f(); } catch (_) { } }); }

    // ---------------------------------------------------------------- configuración
    async function configurar() {
        css();
        const cfg = leerCfg();
        let flujo = null;
        const fondo = document.createElement('div');
        fondo.className = 'eqi-fondo';
        fondo.innerHTML = `<div class="eqi-caja claro">
            <div class="eqi-cab"><i class="fas fa-plug" style="color:#0891b2"></i><h3>Equipos de imagen <small>· solo esta computadora</small></h3><button class="eqi-x" data-x="cerrar">×</button></div>
            <div style="overflow:auto">
            <div class="eqi-sec">
                <h4><i class="fas fa-camera" style="color:#0891b2"></i> Cámara intraoral</h4>
                <p>Conecte la cámara por USB: Windows la reconoce como una cámara web. Elíjala aquí, pruébela y, si tiene botón de captura o usa un pedal, enséñele a AMETRA cuál es.</p>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start">
                    <div class="eqi-cfg" style="grid-template-columns:1fr">
                        <label>Cámara<select data-c="cam"><option value="">Detectando…</option></select></label>
                        <label>Calidad<select data-c="res"><option value="1280x720">HD (1280 × 720)</option><option value="1920x1080">Full HD (1920 × 1080)</option><option value="max">Máxima que permita la cámara</option></select></label>
                        <label>Botón de la cámara o pedal<div style="display:flex;gap:8px;align-items:center"><button class="eqi-btn sec" data-x="aprender" style="padding:7px 10px;font-size:12px"><i class="fas fa-hand-pointer"></i> Aprender botón</button><span data-c="tecla" style="font-weight:500;color:#334155"></span></div></label>
                        <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-c="espejo" ${cfg.camara.espejo ? 'checked' : ''}> Imagen en espejo</label>
                    </div>
                    <div><div class="eqi-mini-video"><video autoplay playsinline muted></video></div>
                        <div style="display:flex;gap:8px;margin-top:8px;align-items:center"><button class="eqi-btn sec" data-x="probar" style="padding:7px 12px;font-size:12px"><i class="fas fa-play"></i> Probar cámara</button><span data-c="info" style="font-size:11.5px;color:#64748b"></span></div></div>
                </div>
            </div>
            <div class="eqi-sec">
                <h4><i class="fas fa-x-ray" style="color:#0891b2"></i> Sensores RX, panorámicos y escáneres</h4>
                <p>En el programa del equipo (el software del sensor, del panorámico o del escáner) active la opción de <b>exportar o guardar cada imagen en una carpeta</b> (JPG, PNG o DICOM) y elija aquí esa misma carpeta. AMETRA detecta cada imagen nueva y le pregunta a qué paciente va. Los archivos de la carpeta nunca se borran ni se mueven.</p>
                ${E ? '<div data-c="carpetas"></div><button class="eqi-btn sec" data-x="agregar" style="padding:7px 12px;font-size:12px"><i class="fas fa-plus"></i> Agregar equipo</button>'
                    : '<p style="color:#b45309"><i class="fas fa-circle-info"></i> La conexión por carpeta está disponible en la aplicación de escritorio de AMETRA OS.</p>'}
            </div>
            <div class="eqi-sec" style="border:0;display:flex;justify-content:flex-end;gap:8px"><button class="eqi-btn prim" data-x="listo"><i class="fas fa-check"></i> Listo</button></div>
            </div></div>`;
        document.body.appendChild(fondo);
        const q = s => fondo.querySelector(s);
        const video = q('video'), selCam = q('[data-c=cam]'), selRes = q('[data-c=res]'), info = q('[data-c=info]');
        selRes.value = cfg.camara.res;
        const pintarTecla = () => { q('[data-c=tecla]').innerHTML = cfg.camara.tecla ? `Captura con <b>${esc(cfg.camara.teclaNombre)}</b> <a href="#" data-x="quitar" style="font-size:11px">quitar</a>` : '<span style="color:#94a3b8">Solo Espacio / Enter</span>'; const a = q('[data-x=quitar]'); if (a) a.onclick = ev => { ev.preventDefault(); cfg.camara.tecla = null; cfg.camara.teclaNombre = ''; guardarCfg(cfg); pintarTecla(); }; };
        pintarTecla();

        async function listarCamaras() {
            const l = await camaras();
            selCam.innerHTML = l.length ? l.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cfg.camara.deviceId ? 'selected' : ''}>${esc(d.label || 'Cámara ' + (i + 1))}</option>`).join('') : '<option value="">No se detecta ninguna cámara</option>';
        }
        async function probar() {
            if (flujo) flujo.getTracks().forEach(t => t.stop());
            info.textContent = 'Abriendo…';
            try {
                flujo = await abrirCamara(selCam.value, selRes.value);
                video.srcObject = flujo; video.style.transform = q('[data-c=espejo]').checked ? 'scaleX(-1)' : '';
                const s = flujo.getVideoTracks()[0].getSettings();
                info.textContent = `Funciona · ${s.width || '?'} × ${s.height || '?'}`; info.style.color = '#16a34a';
                await listarCamaras();
                if (s.deviceId) { selCam.value = s.deviceId; cfg.camara.deviceId = s.deviceId; cfg.camara.etiqueta = selCam.selectedOptions[0] ? selCam.selectedOptions[0].textContent : ''; guardarCfg(cfg); }
            } catch (e) { info.textContent = errorCamara(e); info.style.color = '#b91c1c'; }
        }
        selCam.onchange = () => { cfg.camara.deviceId = selCam.value; cfg.camara.etiqueta = selCam.selectedOptions[0] ? selCam.selectedOptions[0].textContent : ''; guardarCfg(cfg); probar(); };
        selRes.onchange = () => { cfg.camara.res = selRes.value; guardarCfg(cfg); if (flujo) probar(); };
        q('[data-c=espejo]').onchange = e => { cfg.camara.espejo = e.target.checked; guardarCfg(cfg); video.style.transform = e.target.checked ? 'scaleX(-1)' : ''; };
        q('[data-x=probar]').onclick = probar;
        q('[data-x=aprender]').onclick = () => {
            const b = q('[data-x=aprender]'); b.innerHTML = '<i class="fas fa-ear-listen"></i> Presione el botón de la cámara…';
            const oir = e => {
                if (['Escape', 'Tab'].includes(e.code)) { window.removeEventListener('keydown', oir, true); b.innerHTML = '<i class="fas fa-hand-pointer"></i> Aprender botón'; return; }
                e.preventDefault(); e.stopPropagation();
                window.removeEventListener('keydown', oir, true);
                cfg.camara.tecla = e.code; cfg.camara.teclaNombre = nombreTecla(e); guardarCfg(cfg);
                b.innerHTML = '<i class="fas fa-hand-pointer"></i> Aprender botón'; pintarTecla();
            };
            window.addEventListener('keydown', oir, true);
        };

        // carpetas
        function pintarCarpetas() {
            const cont = q('[data-c=carpetas]'); if (!cont) return;
            cont.innerHTML = cfg.carpetas.length ? cfg.carpetas.map((c, i) => {
                const st = estadoCarpetas[c.id];
                const est = c.activa === false ? '<span class="eqi-estado" style="color:#94a3b8">Pausado</span>' : !c.ruta ? '<span class="eqi-estado" style="color:#b45309">Elija la carpeta</span>'
                    : st && st.ok ? '<span class="eqi-estado" style="color:#16a34a"><i class="fas fa-circle" style="font-size:8px"></i> Conectado</span>' : `<span class="eqi-estado" style="color:#b91c1c" title="${esc(st && st.error)}"><i class="fas fa-triangle-exclamation"></i> ${esc((st && st.error) || 'Sin conexión')}</span>`;
                return `<div class="eqi-fila" data-i="${i}">
                    <input data-k="nombre" value="${esc(c.nombre)}" placeholder="Nombre del equipo">
                    <select data-k="tipo">${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}" ${c.tipo === k ? 'selected' : ''}>${t.t}</option>`).join('')}</select>
                    <div class="eqi-ruta" data-k="ruta" title="${esc(c.ruta || 'Elegir carpeta…')}"><i class="fas fa-folder-open" style="color:#0891b2"></i> ${esc(c.ruta || 'Elegir carpeta…')}</div>
                    <div style="display:flex;gap:6px;align-items:center">${est}<input type="checkbox" data-k="activa" title="Activo" ${c.activa !== false ? 'checked' : ''}></div>
                    <button class="eqi-x" data-k="borrar" title="Quitar equipo" style="font-size:14px;color:#b91c1c"><i class="fas fa-trash"></i></button></div>`;
            }).join('') : '<p style="color:#94a3b8">Todavía no hay equipos conectados por carpeta.</p>';
            cont.querySelectorAll('.eqi-fila').forEach(f => {
                const c = cfg.carpetas[+f.dataset.i];
                f.querySelector('[data-k=nombre]').onchange = e => { c.nombre = e.target.value.trim() || 'Equipo'; guardar(); };
                f.querySelector('[data-k=tipo]').onchange = e => { c.tipo = e.target.value; guardar(); };
                f.querySelector('[data-k=activa]').onchange = e => { c.activa = e.target.checked; guardar(true); };
                f.querySelector('[data-k=ruta]').onclick = async () => { const r = await E.elegirCarpeta(); if (r) { c.ruta = r; guardar(true); } };
                f.querySelector('[data-k=borrar]').onclick = () => { cfg.carpetas.splice(+f.dataset.i, 1); guardar(true); };
            });
        }
        async function guardar(reVigilar) { guardarCfg(cfg); if (reVigilar) await vigilar(); pintarCarpetas(); }
        const ag = q('[data-x=agregar]');
        if (ag) ag.onclick = async () => {
            const r = await E.elegirCarpeta(); if (!r) return;
            const nombre = r.split(/[\\/]/).filter(Boolean).pop() || 'Equipo';
            cfg.carpetas.push({ id: 'eq' + Date.now().toString(36), nombre, tipo: /pano|ortho|pan/i.test(nombre) ? 'RX_PANO' : /foto|cam|scan/i.test(nombre) ? 'FOTO' : 'RX_PERI', ruta: r, activa: true });
            guardar(true);
        };
        pintarCarpetas();
        await listarCamaras();

        const cerrar = () => { if (flujo) flujo.getTracks().forEach(t => t.stop()); fondo.remove(); refrescarTiras(); };
        q('[data-x=cerrar]').onclick = cerrar; q('[data-x=listo]').onclick = cerrar;
        return { cerrar };
    }

    // ---------------------------------------------------------------- integración con el visor RX
    // Devuelve el HTML de los botones de la tira y engancha los eventos. ctx: { idPaciente, nombre, recargar, elemento }
    function botonesTira(tira, ctx) {
        const n = pendientes.length;
        tira.insertAdjacentHTML('beforeend', `
            <button type="button" class="vrx-mini subir" data-eqi="cam" title="Tomar fotos con la cámara intraoral conectada a esta PC"><i class="fas fa-camera" style="font-size:16px"></i>Cámara intraoral</button>
            ${E && leerCfg().carpetas.length ? `<button type="button" class="vrx-mini subir" data-eqi="equipo" title="Imágenes recibidas de los sensores / panorámicos conectados por carpeta" style="${n ? 'border-color:#0891b2;color:#0891b2;background:rgba(8,145,178,.08)' : ''}"><i class="fas fa-satellite-dish" style="font-size:16px"></i>Del equipo${n ? ` (${n})` : ''}</button>` : ''}
            <button type="button" class="vrx-mini subir" data-eqi="cfg" title="Conectar cámaras intraorales, sensores RX y panorámicos" style="width:84px;color:#64748b"><i class="fas fa-plug" style="font-size:16px"></i>Equipos</button>`);
        const b = s => tira.querySelector(`[data-eqi=${s}]`);
        b('cam').onclick = () => capturar({ idPaciente: ctx.idPaciente, nombre: ctx.nombre, alGuardar: ids => ctx.recargar && ctx.recargar(ids[ids.length - 1]) });
        if (b('equipo')) b('equipo').onclick = () => pendientes.length ? importar(ctx) : buscarEnCarpetas(ctx);
        b('cfg').onclick = configurar;
    }
    // el visor avisa qué paciente está abierto y cómo repintar su tira cuando llegan imágenes
    function registrar(ctx, repintar) {
        destino = ctx;
        tiras.forEach(f => { if (!f._el || !f._el.isConnected) tiras.delete(f); });
        repintar._el = ctx.elemento; tiras.add(repintar);
    }

    window.ametraEquipos = { capturar, configurar, importar, buscarEnCarpetas, botonesTira, registrar, vigilar, pendientes: () => pendientes.slice(), _cfg: leerCfg };
    if (E) setTimeout(vigilar, 1500);
})();

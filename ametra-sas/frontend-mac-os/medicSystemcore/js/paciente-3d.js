// ==========================================================
// v4.10.0 — Etapa B del Mapa RX: la radiografía dentro del 3D + MODO PACIENTE
//  · "RX en 3D": la panorámica calibrada (js/mapa-rx.js) se vuelve a "enrollar" siguiendo la arcada del modelo 3D:
//    cada pieza de la RX cae sobre su diente 3D (se alinea pieza por pieza, no por estimación). Se ve como un
//    holograma radiográfico dentro de la boca, con intensidad regulable.
//  · "Modo paciente": pantalla completa para explicarle al paciente, en lenguaje sencillo, qué tiene cada pieza,
//    con el recorte de su propia radiografía, y una simulación ORIENTATIVA de cómo quedaría al terminar el tratamiento.
// Todo es de solo lectura: no guarda nada ni cambia el odontograma. Si no hay RX calibrada, el modo paciente
// funciona igual (sin recortes) y la RX en 3D explica cómo activarla.
// ==========================================================
(function () {
    'use strict';

    const INICIALES = ['Caries', 'Fractura', 'Ausente', 'Raiz', 'Extraer', 'Periodontitis', 'Supernumerario'];
    const REHAB = ['Protesis', 'Protesis Fija', 'Protesis Removible', 'Implante', 'Puente', 'Corona', 'Corona Fija'];
    const LEGO = {
        Caries: { t: 'Caries', c: '#ef4444', d: 'Hay una cavidad producida por caries. Se limpia y se rellena con resina del color del diente.' },
        Fractura: { t: 'Fractura', c: '#f59e0b', d: 'La pieza tiene una parte fracturada. Según su tamaño se repara con resina o se protege con una corona.' },
        Raiz: { t: 'Resto radicular', c: '#9ca3af', d: 'Solo queda la raíz de esta pieza. Normalmente se retira y luego se planifica cómo reponerla.' },
        Extraer: { t: 'Indicada para extracción', c: '#dc2626', d: 'Esta pieza no se puede conservar. Se retira y después se planifica su reposición (implante, puente o prótesis).' },
        Ausente: { t: 'Pieza ausente', c: '#64748b', d: 'Falta esta pieza. El espacio se puede rehabilitar con implante, puente o prótesis para recuperar la función.' },
        Periodontitis: { t: 'Encía y hueso afectados', c: '#a855f7', d: 'La encía y el hueso que sostienen la pieza están inflamados. Se trata con limpieza profunda y controles periódicos.' },
        Supernumerario: { t: 'Pieza adicional', c: '#14b8a6', d: 'Es una pieza de más. El doctor evaluará si conviene retirarla.' }
    };
    const RESULTADO = {
        Caries: 'Restaurada con resina del color del diente.', Fractura: 'Reparada y protegida.',
        Raiz: 'Retirada. El espacio queda listo para reponer la pieza.', Extraer: 'Retirada. El espacio queda listo para reponer la pieza.',
        Ausente: 'Pendiente de rehabilitar (implante, puente o prótesis), según el plan que indique su odontólogo.',
        Periodontitis: 'Encía y hueso controlados con limpiezas y controles periódicos.', Supernumerario: 'Evaluada por el doctor.'
    };
    const CARA = { Centro: 'cara de masticación', Superior: 'cara externa (hacia el labio o la mejilla)', Inferior: 'cara interna (hacia el paladar o la lengua)', Derecha: 'cara lateral', Izquierda: 'cara lateral', General: 'toda la pieza', Raiz: 'raíz' };
    const PIEZA_COMPLETA = ['Extraer', 'Raiz', 'Ausente', 'Periodontitis', 'Supernumerario'];
    const ORDEN = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nombrePieza = n => (typeof NOMBRES_DIENTES !== 'undefined' && NOMBRES_DIENTES[n]) || 'Pieza';
    const fecha = h => new Date(h.Fecha || 0).getTime();

    // ---------- hallazgos activos (patología sin tratamiento posterior en la misma cara) ----------
    function activosDe(hist) {
        return hist.filter(h => {
            if (!INICIALES.includes(h.Estado)) return false;
            // ausente: activo hasta que se rehabilite (implante, prótesis, puente, corona)
            if (h.Estado === 'Ausente') return !hist.some(e => REHAB.includes(e.Estado) && fecha(e) >= fecha(h));
            // extraer es una indicación pendiente aunque se haya guardado como evolución; termina al registrarse ausente/rehabilitación
            if (h.Estado === 'Extraer') return !hist.some(e => (e.Estado === 'Ausente' || REHAB.includes(e.Estado)) && fecha(e) > fecha(h));
            if (h.Tipo_Registro === 'Evolucion') return false;
            return !hist.some(e => e !== h && e.Tipo_Registro === 'Evolucion' && e.Cara_Diente === h.Cara_Diente && fecha(e) >= fecha(h));
        });
    }
    function hallazgosActivos() {
        const data = (window.odontogramaState || {}).data || {};
        return Object.keys(data).map(n => ({ n: String(n), act: activosDe(data[n] || []) })).filter(x => x.act.length)
            .sort((a, b) => (ORDEN.indexOf(+a.n) + 100 * (ORDEN.indexOf(+a.n) < 0)) - (ORDEN.indexOf(+b.n) + 100 * (ORDEN.indexOf(+b.n) < 0)));
    }
    // Simulación orientativa: las patologías tratables desaparecen; lo que se extrae queda como espacio.
    function simularResultado() {
        const data = (window.odontogramaState || {}).data || {}, sim = {}, ahora = new Date().toISOString();
        Object.keys(data).forEach(n => {
            const hist = data[n] || [], act = activosDe(hist).filter(h => h.Estado !== 'Ausente');
            let nuevo = hist.filter(h => !act.includes(h));
            if (act.some(h => h.Estado === 'Extraer' || h.Estado === 'Raiz')) nuevo = nuevo.concat([{ Numero_Diente: +n, Cara_Diente: 'General', Estado: 'Ausente', Tipo_Registro: 'Inicial', Fecha: ahora }]);
            sim[n] = nuevo;
        });
        return sim;
    }

    // ======================= RX EN 3D =======================
    let cinta = null, intensidad = 0.9;

    function centrosDientes(model) {
        const cajas = {};
        model.updateMatrixWorld(true);
        model.traverse(o => {
            if (!o.isMesh) return;
            const m = (o.name || '').match(/^([1-4][1-8])_?.*_([A-Z])$/i) || (o.name || '').match(/^([1-4][1-8])_([A-Z])/i);
            if (!m || m[2].toUpperCase() === 'R') return;   // corona: todas las caras menos la raíz
            const b = new THREE.Box3().setFromObject(o);
            if (b.isEmpty()) return;
            (cajas[m[1]] = cajas[m[1]] || new THREE.Box3()).union(b);
        });
        const c = {}; Object.keys(cajas).forEach(n => { c[n] = cajas[n].getCenter(new THREE.Vector3()); });
        return c;
    }

    function quitarCinta() {
        if (!cinta) return;
        try {
            cinta.parent && cinta.parent.remove(cinta);
            let tex = null;
            cinta.traverse(o => { if (o.isMesh) { o.geometry.dispose(); tex = o.material.map || tex; o.material.dispose(); } });
            if (tex) tex.dispose();
        } catch (_) { }
        cinta = null;
    }

    // Una cinta por arcada: sigue la curva de los dientes 3D de esa arcada y toma de la RX la franja superior o
    // inferior (cortada en la línea de oclusión). El modelo 3D tiene la boca abierta y la RX está en oclusión: por eso
    // cada arcada se ancla por separado y la escala vertical sale de la horizontal (largo de la arcada), no de la apertura.
    function cintaArcada(C, P, img, tex, der, izq, filaDesde, filaHasta) {
        const ctrl = [];
        for (let k = 8; k >= 1; k--) { const n = String(der * 10 + k); if (C[n] && P[n]) ctrl.push({ x: C[n].x, y: C[n].y, z: C[n].z, u: P[n].x, v: P[n].y }); }
        for (let k = 1; k <= 8; k++) { const n = String(izq * 10 + k); if (C[n] && P[n]) ctrl.push({ x: C[n].x, y: C[n].y, z: C[n].z, u: P[n].x, v: P[n].y }); }
        if (ctrl.length < 6) return null;
        // escala: unidades 3D por píxel de RX, medida a lo largo de la arcada
        let largo3 = 0; for (let i = 1; i < ctrl.length; i++) largo3 += Math.hypot(ctrl[i].x - ctrl[i - 1].x, ctrl[i].z - ctrl[i - 1].z);
        const largoU = Math.abs(ctrl[ctrl.length - 1].u - ctrl[0].u);
        if (largoU < 10) return null;
        const kh = largo3 / largoU, kv = kh / 1.2;   // la panorámica alarga ~20 % lo vertical
        const y3 = ctrl.reduce((s, c) => s + c.y, 0) / ctrl.length, vi = ctrl.reduce((s, c) => s + c.v, 0) / ctrl.length;
        const aY = fila => y3 + (vi - fila) * kv;
        const ext = (a, b) => ({ x: a.x + (a.x - b.x) * 1.2, z: a.z + (a.z - b.z) * 1.2, u: a.u + (a.u - b.u) * 1.2 });
        ctrl.unshift(ext(ctrl[0], ctrl[1])); ctrl.push(ext(ctrl[ctrl.length - 1], ctrl[ctrl.length - 2]));
        const curva = new THREE.CatmullRomCurve3(ctrl.map(c => new THREE.Vector3(c.x, 0, c.z)));
        const N = 160, pos = [], uv = [], idx = [];
        for (let i = 0; i <= N; i++) {
            const t = i / N, p = curva.getPoint(t);
            const f = t * (ctrl.length - 1), j = Math.min(ctrl.length - 2, Math.floor(f)), r = f - j;
            const u = Math.min(img.w, Math.max(0, ctrl[j].u + (ctrl[j + 1].u - ctrl[j].u) * r));
            pos.push(p.x, aY(filaDesde), p.z, p.x, aY(filaHasta), p.z);
            uv.push(u / img.w, 1 - filaDesde / img.h, u / img.w, 1 - filaHasta / img.h);
            if (i < N) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xd6f4ff, transparent: true, opacity: intensidad, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
        const m = new THREE.Mesh(geo, mat); m.renderOrder = 999;
        return m;
    }

    // Curva de contraste para el holograma: el tejido blando (gris medio) pasa a negro = transparente con mezcla
    // aditiva; esmalte, raíces, hueso y metales quedan brillantes. Percentiles sobre la zona central (dientes).
    function realzar(g, w, h) {
        const d = g.getImageData(0, 0, w, h), px = d.data, hist = new Uint32Array(256);
        const x0 = Math.round(w * 0.25), x1 = Math.round(w * 0.75), y0 = Math.round(h * 0.3), y1 = Math.round(h * 0.75);
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const i = (y * w + x) * 4; hist[(px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) | 0]++; }
        let tot = 0; for (let i = 0; i < 256; i++) tot += hist[i];
        const pct = q => { let a = 0; for (let i = 0; i < 256; i++) { a += hist[i]; if (a >= tot * q) return i; } return 255; };
        const lo = pct(0.45), hi = Math.max(lo + 10, pct(0.995));
        const lut = new Uint8Array(256);
        for (let i = 0; i < 256; i++) { const t = Math.min(1, Math.max(0, (i - lo) / (hi - lo))); lut[i] = Math.round(255 * Math.pow(t, 1.6)); }
        for (let i = 0; i < px.length; i += 4) { const l = lut[(px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) | 0]; px[i] = px[i + 1] = px[i + 2] = l; }
        g.putImageData(d, 0, 0);
    }

    function construirCinta() {
        const v = window.visor3D, d = window.ametraMapaRX && window.ametraMapaRX.datos();
        if (!v || !v.model || !d || !window.THREE) return false;
        const P = d.piezas, img = d.api.imagen(), lienzo = d.api.lienzo();
        if (!img || !lienzo) return false;
        const C = centrosDientes(v.model);
        const prom = ns => { const a = ns.filter(n => P[n]).map(n => P[n].y); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
        const ySup = prom(['16', '11', '21', '26']), yInf = prom(['46', '41', '31', '36']);
        if (ySup == null || yInf == null) return false;
        const oclusion = (ySup + yInf) / 2;
        const raiz = Math.max(...Object.values(P).map(q => q.L || 0)) * 1.05;   // alto de la franja: un diente completo
        // copia de la imagen (ventana/nivel actual del visor) para que la textura no cambie sola
        const copia = document.createElement('canvas'), escala = Math.min(1, 4096 / Math.max(img.w, img.h));
        copia.width = Math.round(img.w * escala); copia.height = Math.round(img.h * escala);
        const g = copia.getContext('2d');
        g.drawImage(lienzo, 0, 0, copia.width, copia.height);
        realzar(g, copia.width, copia.height);
        const tex = new THREE.CanvasTexture(copia);
        const sup = cintaArcada(C, P, img, tex, 1, 2, Math.max(0, oclusion - raiz), oclusion);
        const inf = cintaArcada(C, P, img, tex, 4, 3, oclusion, Math.min(img.h, oclusion + raiz));
        if (!sup && !inf) { tex.dispose(); return false; }
        quitarCinta();
        cinta = new THREE.Group(); cinta.name = 'cintaRX';
        [sup, inf].forEach(m => m && cinta.add(m));
        v.scene.add(cinta);
        return true;
    }

    // ======================= BOTONES DEL VISOR 3D =======================
    const CSS = `<style id="p3d-css">
    .p3d-barra { position:absolute; top:14px; right:14px; z-index:6; display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
    .p3d-barra button { border:1px solid #22d3ee; border-radius:10px; padding:8px 14px; font:800 12px Inter,sans-serif; cursor:pointer; background:rgba(15,23,42,.85); color:#e2e8f0; }
    .p3d-barra button.on { background:#22d3ee; color:#0f172a; }
    .p3d-barra button.pac { border-color:#a78bfa; } .p3d-barra button.pac:hover { background:#7c3aed; color:#fff; }
    .p3d-rango { position:absolute; top:56px; right:14px; z-index:6; background:rgba(15,23,42,.88); border:1px solid rgba(255,255,255,.12); border-radius:12px; padding:8px 12px; color:#cbd5e1; font:600 11px Inter,sans-serif; display:flex; align-items:center; gap:8px; }
    .p3d-rango input { width:130px; accent-color:#22d3ee; }
    .p3d-rango button { border:0; background:rgba(255,255,255,.1); color:#e2e8f0; border-radius:8px; padding:4px 8px; font:700 10.5px Inter,sans-serif; cursor:pointer; }
    .p3d-aviso { position:absolute; left:50%; top:14px; transform:translateX(-50%); z-index:6; background:rgba(124,58,237,.92); color:#fff; border-radius:10px; padding:7px 14px; font:700 12px Inter,sans-serif; pointer-events:none; text-align:center; }
    .p3d-panel { position:fixed; top:0; right:0; bottom:0; width:420px; z-index:9401; background:#f8fafc; display:flex; flex-direction:column; font-family:Inter,sans-serif; box-shadow:-10px 0 30px rgba(0,0,0,.25); }
    .p3d-panel header { padding:20px 22px 14px; background:#0f172a; color:#fff; }
    .p3d-panel header .t { font:800 18px Inter,sans-serif; } .p3d-panel header .s { color:#94a3b8; font-size:12.5px; margin-top:3px; }
    .p3d-seg { display:flex; background:rgba(255,255,255,.08); border-radius:12px; padding:4px; margin-top:14px; }
    .p3d-seg button { flex:1; border:0; background:none; color:#cbd5e1; font:800 12.5px Inter,sans-serif; padding:9px 6px; border-radius:9px; cursor:pointer; }
    .p3d-seg button.on { background:#fff; color:#0f172a; }
    .p3d-res { padding:14px 22px 6px; color:#334155; font-size:13px; line-height:1.5; }
    .p3d-lista { flex:1; overflow-y:auto; padding:6px 16px 16px; }
    .p3d-item { background:#fff; border:1px solid #e2e8f0; border-radius:14px; padding:12px; margin-top:10px; display:flex; gap:12px; cursor:pointer; transition:border-color .15s, box-shadow .15s; }
    .p3d-item:hover, .p3d-item.on { border-color:#22d3ee; box-shadow:0 0 0 3px rgba(34,211,238,.2); }
    .p3d-item img { width:72px; height:96px; object-fit:cover; border-radius:9px; background:#000; flex:0 0 auto; }
    .p3d-item .num { font:800 14px Inter,sans-serif; color:#0f172a; } .p3d-item .nom { color:#64748b; font-size:11.5px; margin-bottom:6px; }
    .p3d-item .hz { font-size:12.5px; color:#1e293b; line-height:1.45; margin-top:4px; } .p3d-item .hz b { display:inline-flex; align-items:center; gap:6px; }
    .p3d-item .hz i.pt { width:9px; height:9px; border-radius:50%; display:inline-block; }
    .p3d-item .hz .ex { color:#475569; font-size:12px; }
    .p3d-pie { padding:12px 16px; border-top:1px solid #e2e8f0; display:flex; gap:8px; background:#fff; }
    .p3d-pie button { flex:1; border:0; border-radius:10px; padding:11px; font:800 12.5px Inter,sans-serif; cursor:pointer; }
    .p3d-legal { font-size:10.5px; color:#94a3b8; padding:0 22px 8px; line-height:1.4; }
    </style>`;

    function montarBotones() {
        const v = window.visor3D; if (!v || !v.contenedor) return;
        const cont = v.contenedor;
        if (!document.getElementById('p3d-css')) document.head.insertAdjacentHTML('beforeend', CSS);
        let barra = cont.querySelector('.p3d-barra');
        if (!barra) {
            barra = document.createElement('div'); barra.className = 'p3d-barra';
            barra.innerHTML = `<button data-b="rx3d" title="Ver la radiografía del paciente dentro del modelo 3D, alineada pieza por pieza"><i class="fas fa-x-ray"></i> RX del paciente en 3D</button>
                <button data-b="pac" class="pac" title="Pantalla completa para explicarle el diagnóstico al paciente"><i class="fas fa-user"></i> Modo paciente</button>`;
            cont.appendChild(barra);
            barra.querySelector('[data-b=rx3d]').onclick = () => alternarRX3D();
            barra.querySelector('[data-b=pac]').onclick = () => abrirModoPaciente();
        }
        // el visor se reconstruye al cambiar de paciente: la cinta anterior ya no existe
        if (cinta && cinta.parent !== v.scene) { cinta = null; pintarBotonRX(); }
    }
    function pintarBotonRX() {
        const v = window.visor3D; if (!v || !v.contenedor) return;
        const b = v.contenedor.querySelector('[data-b=rx3d]'); if (b) b.classList.toggle('on', !!cinta);
        let r = v.contenedor.querySelector('.p3d-rango');
        if (!cinta) { if (r) r.remove(); return; }
        if (!r) {
            r = document.createElement('div'); r.className = 'p3d-rango';
            r.innerHTML = `<i class="fas fa-sun"></i> Intensidad <input type="range" min="15" max="100" value="${Math.round(intensidad * 100)}"><button title="Volver a tomar la RX (si cambió el contraste o la calibración)"><i class="fas fa-rotate"></i></button>`;
            v.contenedor.appendChild(r);
            r.querySelector('input').oninput = e => { intensidad = e.target.value / 100; if (cinta) cinta.traverse(o => { if (o.isMesh) o.material.opacity = intensidad; }); };
            r.querySelector('button').onclick = () => { if (!construirCinta()) avisarSinRX(); };
        }
    }
    function avisarSinRX() {
        if (!window.Swal) return;
        Swal.fire({ icon: 'info', title: 'Primero ubique las piezas en la RX', html: 'Abra la radiografía del paciente con el botón <b>RX / DICOM</b> (arriba) y calíbrela con <b>Mapa → Calibrar piezas</b> (6 toques). Después la RX aparece dentro del 3D alineada pieza por pieza.', confirmButtonText: 'Entendido', didOpen: el => { const c = el.closest('.swal2-container'); if (c) c.style.zIndex = '10100'; } });
    }
    function alternarRX3D(forzar) {
        const v = window.visor3D; if (!v) return;
        if (pac && pac.simulando) return;   // en la simulación la RX (de hoy) no se muestra
        const encender = forzar !== undefined ? forzar : !cinta;
        if (!encender) { quitarCinta(); pintarBotonRX(); return; }
        if ((window.odontogramaState || {}).tipoPaciente === 'nino') {
            if (window.Swal) Swal.fire({ icon: 'info', title: 'Dentición temporal', text: 'La RX en 3D trabaja con dentición permanente (pacientes de 12 años en adelante).', didOpen: el => { const c = el.closest('.swal2-container'); if (c) c.style.zIndex = '10100'; } });
            return;
        }
        if (!construirCinta()) { avisarSinRX(); return; }
        if (v.modoRX && !v.modoRX() && v.rx) v.rx(true);   // dientes translúcidos para ver la RX adentro
        pintarBotonRX();
    }

    // ======================= MODO PACIENTE =======================
    let pac = null;   // { panel, estiloPrevio, simulando, tecla, aviso }

    function abrirModoPaciente() {
        const v = window.visor3D; if (!v || !v.contenedor || pac) return;
        const cont = v.contenedor;
        pac = { estiloPrevio: cont.getAttribute('style') || '', simulando: false };
        cont.style.cssText += ';position:fixed;top:0;left:0;bottom:0;right:420px;width:auto;height:auto;margin:0;border-radius:0;z-index:9400;border:0;';
        pac.panel = document.createElement('div'); pac.panel.className = 'p3d-panel';
        document.body.appendChild(pac.panel);
        pac.tecla = e => { if (e.key === 'Escape') cerrarModoPaciente(); };
        window.addEventListener('keydown', pac.tecla);
        pac.tam = () => v.redimensionar && v.redimensionar();
        window.addEventListener('resize', pac.tam);
        if (v.controls) { pac.autoRot = v.controls.autoRotate; v.controls.autoRotate = true; v.controls.autoRotateSpeed = 0.7; pac.paraGiro = () => { v.controls.autoRotate = false; }; v.controls.addEventListener('start', pac.paraGiro); }
        // el asistente IA flotante tapa el panel: se oculta mientras dura el modo paciente
        const asis = document.getElementById('mini-doctor-avatar');
        pac.asistente = asis ? (getComputedStyle(asis.parentElement).position === 'fixed' ? asis.parentElement : asis) : null;
        if (pac.asistente) { pac.asisDisplay = pac.asistente.style.display; pac.asistente.style.display = 'none'; }
        setTimeout(() => v.redimensionar && v.redimensionar(), 30);
        pintarPanelPaciente();
    }
    function cerrarModoPaciente() {
        if (!pac) return;
        const v = window.visor3D;
        if (pac.simulando) simular(false);
        if (v && v.contenedor) { v.contenedor.setAttribute('style', pac.estiloPrevio); const a = v.contenedor.querySelector('.p3d-aviso'); if (a) a.remove(); }
        pac.panel.remove(); window.removeEventListener('keydown', pac.tecla); window.removeEventListener('resize', pac.tam);
        if (pac.asistente) pac.asistente.style.display = pac.asisDisplay || '';
        if (v && v.controls) { v.controls.autoRotate = !!pac.autoRot; if (pac.paraGiro) v.controls.removeEventListener('start', pac.paraGiro); }
        if (v && v.resaltar) v.resaltar(null);
        pac = null;
        setTimeout(() => v && v.redimensionar && v.redimensionar(), 30);
    }
    function simular(on) {
        const v = window.visor3D; if (!pac || !v || !v.repintar) return;
        if (on === pac.simulando) return;
        pac.simulando = on;
        if (on) {
            // la RX es la foto de HOY: en la simulación se oculta (y se devuelve al volver a "Hoy")
            pac.rxAntes = !!cinta; pac.translucidoAntes = !!(v.modoRX && v.modoRX());
            quitarCinta(); if (pac.translucidoAntes && v.rx) v.rx(false);
            window.odontogramaState.data3D = simularResultado();
            v.repintar();
        } else {
            window.odontogramaState.data3D = null;
            v.repintar();
            if (pac.translucidoAntes && v.rx) v.rx(true);
            if (pac.rxAntes) construirCinta();
        }
        pintarBotonRX();
        let a = v.contenedor.querySelector('.p3d-aviso');
        if (on && !a) { a = document.createElement('div'); a.className = 'p3d-aviso'; a.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i> Simulación orientativa del resultado del tratamiento'; v.contenedor.appendChild(a); }
        if (!on && a) a.remove();
        pintarPanelPaciente();
    }
    function pintarPanelPaciente() {
        if (!pac) return;
        const perfil = (window.odontogramaState || {}).perfilPaciente || {};
        const lista = hallazgosActivos();
        const nombre = `${perfil.Nombres || ''} ${perfil.Apellidos || ''}`.trim() || 'Paciente';
        const hoy = new Date().toLocaleDateString('es-EC', { day: '2-digit', month: 'long', year: 'numeric' });
        const piezasConRX = window.ametraMapaRX && window.ametraMapaRX.calibrado();
        const items = lista.map(x => {
            const r = piezasConRX ? window.ametraMapaRX.recorte(x.n) : null;
            const porEstado = {};
            x.act.forEach(h => { (porEstado[h.Estado] = porEstado[h.Estado] || new Set()).add(CARA[h.Cara_Diente] || 'toda la pieza'); });
            const hz = Object.keys(porEstado).map(e => {
                const L = LEGO[e] || { t: e, c: '#ef4444', d: '' };
                const caras = PIEZA_COMPLETA.includes(e) ? [] : [...porEstado[e]].filter(c => c !== 'toda la pieza' && c !== 'raíz');
                if (pac.simulando) return `<div class="hz"><b><i class="fas ${e === 'Ausente' ? 'fa-circle-info' : 'fa-circle-check'}" style="color:${e === 'Ausente' ? '#64748b' : '#059669'}"></i>${esc(L.t)}</b><div class="ex">${esc(RESULTADO[e] || '')}</div></div>`;
                return `<div class="hz"><b><i class="pt" style="background:${L.c}"></i>${esc(L.t)}</b>${caras.length ? ` <span style="color:#64748b;font-size:11.5px">· ${esc([...new Set(caras)].join(', '))}</span>` : ''}<div class="ex">${esc(L.d)}</div></div>`;
            }).join('');
            return `<div class="p3d-item" data-n="${esc(x.n)}">${r ? `<img src="${r.url}" alt="RX pieza ${esc(x.n)}" title="Su pieza ${esc(x.n)} en la radiografía">` : ''}
                <div style="min-width:0"><div class="num">Pieza ${esc(x.n)}</div><div class="nom">${esc(nombrePieza(x.n))}</div>${hz}</div></div>`;
        }).join('');
        const tratadas = Object.values((window.odontogramaState || {}).data || {}).filter(h => (h || []).some(e => e.Tipo_Registro === 'Evolucion')).length;
        pac.panel.innerHTML = `<header><div class="t">${esc(nombre)}</div><div class="s">Diagnóstico odontológico · ${esc(hoy)}</div>
                <div class="p3d-seg"><button data-s="hoy" class="${pac.simulando ? '' : 'on'}"><i class="fas fa-tooth"></i> Hoy</button><button data-s="despues" class="${pac.simulando ? 'on' : ''}"><i class="fas fa-wand-magic-sparkles"></i> Después del tratamiento</button></div></header>
            <div class="p3d-res">${lista.length
                ? (pac.simulando ? `Así se verían sus dientes al terminar el tratamiento de <b>${lista.length}</b> pieza(s). Toque una pieza para verla en el modelo.`
                    : `Encontramos <b>${lista.length}</b> pieza(s) que necesitan atención${tratadas ? ` y <b>${tratadas}</b> con tratamientos ya realizados` : ''}. Toque una pieza para verla en el modelo${piezasConRX ? ' y en su radiografía' : ''}.`)
                : '<b style="color:#059669">No hay hallazgos pendientes.</b> Sus piezas registradas están sanas o ya fueron tratadas.'}</div>
            <div class="p3d-lista">${items}</div>
            <div class="p3d-legal">La simulación es orientativa y no reemplaza la valoración del profesional. El plan definitivo y su presupuesto los indica su odontólogo.</div>
            <div class="p3d-pie"><button data-p="rx" style="background:#e0f2fe;color:#075985${pac.simulando ? ';opacity:.45;cursor:default' : ''}" ${pac.simulando ? 'disabled title="La radiografía corresponde a hoy"' : ''}><i class="fas fa-x-ray"></i> ${cinta ? 'Ocultar RX en 3D' : 'Ver RX en 3D'}</button><button data-p="cerrar" style="background:#0f172a;color:#fff">Cerrar (Esc)</button></div>`;
        pac.panel.querySelector('[data-s=hoy]').onclick = () => { if (pac.simulando) simular(false); };
        pac.panel.querySelector('[data-s=despues]').onclick = () => { if (!pac.simulando) simular(true); };
        pac.panel.querySelector('[data-p=cerrar]').onclick = cerrarModoPaciente;
        pac.panel.querySelector('[data-p=rx]').onclick = () => { alternarRX3D(); pintarPanelPaciente(); };
        pac.panel.querySelectorAll('.p3d-item').forEach(el => el.onclick = () => {
            pac.panel.querySelectorAll('.p3d-item').forEach(x => x.classList.toggle('on', x === el));
            const v = window.visor3D; if (v && v.controls) v.controls.autoRotate = false;
            if (v && v.resaltar) v.resaltar(el.dataset.n, true);
            if (window.ametraMapaRX) window.ametraMapaRX.enfocarPieza(el.dataset.n);
        });
    }

    document.addEventListener('visor3d-listo', () => { try { montarBotones(); } catch (e) { console.warn('[paciente-3d]', e); } });
    // v4.11.0: al abrir/cerrar la boca del modelo AMETRA, la RX dentro del 3D se rearma sobre las piezas en su nueva posición
    let rearmar = 0;
    document.addEventListener('visor3d-mandibula', () => {
        if (!cinta) return;
        cancelAnimationFrame(rearmar);
        rearmar = requestAnimationFrame(() => { try { construirCinta(); } catch (e) { console.warn('[paciente-3d]', e); } });
    });
    if (window.visor3D) { try { montarBotones(); } catch (_) { } }

    window.ametraPaciente3D = { abrir: abrirModoPaciente, cerrar: cerrarModoPaciente, rx3d: alternarRX3D, _simularResultado: simularResultado, _activos: hallazgosActivos };
})();

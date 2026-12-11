// ==========================================================
// v4.10.0 — MAPA RX del odontograma
// Ubica las 32 piezas (FDI) sobre la panorámica del paciente y la conecta con el odontograma 2D y el visor 3D:
//  · Calibración en 6 toques: corona de 16, línea media superior, 26, 46, línea media inferior y 36. Con eso se
//    reparten las piezas según su ancho anatómico y se sigue la curva de oclusión (cada lado se escala aparte).
//    Cada pieza se puede corregir arrastrando su punto. La calibración se guarda con el estudio (Mapa_JSON).
//  · Pasar por una pieza en la RX la ilumina en el 3D; tocarla en el 3D o en el 2D la marca en la RX.
//  · Tocar una pieza en la RX abre la paleta de hallazgos → se guarda en el odontograma (2D + 3D al instante).
//  · La ficha de la pieza muestra el recorte de la RX como evidencia ("su pieza 36 en la radiografía").
// Se monta como "capa" del visor RX (js/visor-rx.js, opción op.capa); sin RX el odontograma funciona igual.
// ==========================================================
(function () {
    'use strict';

    // Ancho mesiodistal promedio (mm) por posición 1..8 y largo total aproximado del diente (corona + raíz)
    const ANCHO_SUP = { 1: 8.5, 2: 6.5, 3: 7.5, 4: 7.0, 5: 6.5, 6: 10.0, 7: 9.0, 8: 8.5 };
    const ANCHO_INF = { 1: 5.2, 2: 5.8, 3: 6.8, 4: 7.0, 5: 7.2, 6: 11.0, 7: 10.5, 8: 10.0 };
    const LARGO = { 1: 23, 2: 22, 3: 26, 4: 22, 5: 22, 6: 20, 7: 19, 8: 17 };
    const ANTERIOR = 0.85;   // en la panorámica el sector anterior se ve más angosto
    const VERTICAL = 1.2;    // y lo vertical se ve ~20 % más largo (magnificación de la panorámica)

    const PASOS = [
        { k: 'sd', txt: 'la corona de la pieza <b>16</b> (primer molar superior derecho del paciente)' },
        { k: 'sm', txt: 'la <b>línea media superior</b> (entre las coronas de 11 y 21)' },
        { k: 'si', txt: 'la corona de la pieza <b>26</b> (primer molar superior izquierdo)' },
        { k: 'id', txt: 'la corona de la pieza <b>46</b> (primer molar inferior derecho)' },
        { k: 'im', txt: 'la <b>línea media inferior</b> (entre las coronas de 41 y 31)' },
        { k: 'ii', txt: 'la corona de la pieza <b>36</b> (primer molar inferior izquierdo)' }
    ];

    // Paleta: estado del odontograma (mismos nombres que el 2D) y en qué cara(s) se guarda
    const CARAS5 = ['Superior', 'Inferior', 'Derecha', 'Izquierda', 'Centro'];
    const PALETA = [
        { e: 'Caries', t: 'Caries', c: '#ef4444', cara: 'elegir' },
        { e: 'Fractura', t: 'Fractura', c: '#f59e0b', cara: 'elegir' },
        { e: 'Raiz', t: 'Resto radicular', c: '#9ca3af', cara: CARAS5 },
        { e: 'Ausente', t: 'Ausente', c: '#64748b', cara: ['General'] },
        { e: 'Extraer', t: 'Extraer', c: '#dc2626', cara: CARAS5 },
        { e: 'Periodontitis', t: 'Periodontitis', c: '#a855f7', cara: ['General'] },
        { e: 'Resina', t: 'Obturación', c: '#3b82f6', cara: 'elegir' },
        { e: 'Endodoncia', t: 'Endodoncia', c: '#2563eb', cara: ['Raiz'] },
        { e: 'Perno', t: 'Perno / núcleo', c: '#94a3b8', cara: ['Perno'] },
        { e: 'Corona', t: 'Corona', c: '#eab308', cara: CARAS5 },
        { e: 'Implante', t: 'Implante', c: '#cbd5e1', cara: ['Implante'] }
    ];
    const INICIALES = ['Caries', 'Fractura', 'Ausente', 'Raiz', 'Extraer', 'Periodontitis', 'Ortodoncia', 'Supernumerario'];
    const REHAB = ['Protesis', 'Protesis Fija', 'Protesis Removible', 'Implante', 'Puente', 'Corona', 'Corona Fija'];

    const infantil = () => (window.odontogramaState || {}).tipoPaciente === 'nino';
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nombrePieza = n => (typeof NOMBRES_DIENTES !== 'undefined' && NOMBRES_DIENTES[n]) || 'Pieza';

    // ---------- geometría ----------
    // Centro de cada posición (mm desde la línea media) siguiendo los anchos
    function centros(anchos) {
        const c = {}; let acc = 0;
        for (let k = 1; k <= 8; k++) { const w = anchos[k] * (k <= 3 ? ANTERIOR : 1); c[k] = acc + w / 2; acc += w; }
        return c;
    }
    const C_SUP = centros(ANCHO_SUP), C_INF = centros(ANCHO_INF);

    // Parábola y = a x² + b x + c por tres puntos (curva de oclusión)
    function parabola(p1, p2, p3) {
        const [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
        const d = (x1 - x2) * (x1 - x3) * (x2 - x3);
        if (Math.abs(d) < 1e-6) return { a: 0, b: 0, c: (y1 + y2 + y3) / 3 };
        const a = (x3 * (y2 - y1) + x2 * (y1 - y3) + x1 * (y3 - y2)) / d;
        const b = (x3 * x3 * (y1 - y2) + x2 * x2 * (y3 - y1) + x1 * x1 * (y2 - y3)) / d;
        const c = (x2 * x3 * (x2 - x3) * y1 + x3 * x1 * (x3 - x1) * y2 + x1 * x2 * (x1 - x2) * y3) / d;
        return { a, b, c };
    }

    // Calcula la caja (centro de corona, ancho, largo, ángulo, hacia dónde va la raíz) de las 32 piezas
    function generarPiezas(mapa) {
        const P = mapa.puntos, out = {};
        const arcada = (der, med, izq, cent, anchos, cuadDer, cuadIzq, raizSigno) => {
            const par = parabola(der, med, izq);
            const escD = (der[0] - med[0]) / cent[6], escI = (izq[0] - med[0]) / cent[6];   // px por mm (con signo)
            const pxmm = (Math.abs(escD) + Math.abs(escI)) / 2;
            for (let k = 1; k <= 8; k++) {
                [[cuadDer, escD], [cuadIzq, escI]].forEach(([q, e]) => {
                    const n = String(q * 10 + k);
                    const x = med[0] + cent[k] * e, y = par.a * x * x + par.b * x + par.c;
                    const ang = Math.atan(2 * par.a * x + par.b);
                    const aj = (mapa.ajustes || {})[n] || [0, 0];
                    out[n] = { n, x: x + aj[0], y: y + aj[1], w: anchos[k] * (k <= 3 ? ANTERIOR : 1) * Math.abs(e), L: LARGO[k] * pxmm * VERTICAL, ang, raiz: raizSigno };
                });
            }
        };
        arcada(P.sd, P.sm, P.si, C_SUP, ANCHO_SUP, 1, 2, -1);   // superior: la raíz va hacia arriba
        arcada(P.id, P.im, P.ii, C_INF, ANCHO_INF, 4, 3, 1);    // inferior: hacia abajo
        return out;
    }

    // Esquinas de la caja de la pieza (imagen): borde incisal a 0.22·L del centro de corona, ápice a 0.78·L
    function esquinas(p) {
        const ux = Math.cos(p.ang), uy = Math.sin(p.ang);          // a lo largo de la arcada
        const vx = -uy * p.raiz, vy = ux * p.raiz;                  // hacia el ápice
        const h = p.w / 2, ap = 0.78 * p.L, inc = -0.22 * p.L;
        const pt = (s, t) => [p.x + ux * s + vx * t, p.y + uy * s + vy * t];
        return [pt(-h, inc), pt(h, inc), pt(h, ap), pt(-h, ap)];
    }
    function dentro(p, q) {
        const ux = Math.cos(p.ang), uy = Math.sin(p.ang), vx = -uy * p.raiz, vy = ux * p.raiz;
        const dx = q[0] - p.x, dy = q[1] - p.y, s = dx * ux + dy * uy, t = dx * vx + dy * vy;
        return Math.abs(s) <= p.w / 2 && t >= -0.22 * p.L && t <= 0.78 * p.L;
    }

    // ---------- estado de cada pieza según el odontograma ----------
    function estadoPieza(n) {
        const hist = ((window.odontogramaState || {}).data || {})[n] || [];
        if (!hist.length) return null;
        const ord = hist.slice().sort((a, b) => new Date(a.Fecha || 0) - new Date(b.Fecha || 0));
        const ult = ord[ord.length - 1];
        const hay = e => hist.some(h => h.Estado === e);
        if (hay('Implante')) return { t: 'Implante', c: '#cbd5e1' };
        if (ult.Estado === 'Ausente' || (hay('Ausente') && !hist.some(h => REHAB.includes(h.Estado)))) return { t: 'Ausente', c: '#64748b', ausente: true };
        if (hay('Extraer')) return { t: 'Extraer', c: '#dc2626', x: true };
        // patología activa: Inicial sin una Evolución posterior en la misma cara
        const activa = hist.find(h => INICIALES.includes(h.Estado) && h.Tipo_Registro !== 'Evolucion' &&
            !hist.some(e => e.Tipo_Registro === 'Evolucion' && e.Cara_Diente === h.Cara_Diente && new Date(e.Fecha || 0) >= new Date(h.Fecha || 0)));
        if (activa) { const p = PALETA.find(x => x.e === activa.Estado); return { t: p ? p.t : activa.Estado, c: p ? p.c : '#ef4444' }; }
        if (hist.some(h => /corona|protesis|puente/i.test(h.Estado))) return { t: 'Corona / prótesis', c: '#eab308' };
        if (hay('Endodoncia')) return { t: 'Endodoncia', c: '#2563eb' };
        if (hay('Resina') || hay('Sellante')) return { t: 'Obturación', c: '#3b82f6' };
        return null;
    }

    // ---------- estilos ----------
    const CSS = `<style id="mrx-css">
    .mrx-panel { position:absolute; right:10px; top:54px; z-index:3; width:212px; background:rgba(15,23,42,.86); border:1px solid rgba(255,255,255,.12); border-radius:14px; padding:10px; color:#e2e8f0; font:500 11.5px Inter,sans-serif; backdrop-filter:blur(8px); }
    .mrx-panel h4 { margin:0 0 6px; font:800 12.5px Inter,sans-serif; color:#fff; display:flex; align-items:center; gap:6px; }
    .mrx-panel h4 small { margin-left:auto; font-weight:700; font-size:10px; padding:2px 7px; border-radius:8px; }
    .mrx-panel .est { color:#94a3b8; line-height:1.4; margin-bottom:8px; }
    .mrx-panel button { width:100%; border:0; border-radius:9px; padding:7px 8px; margin-top:5px; font:700 11.5px Inter,sans-serif; cursor:pointer; background:rgba(255,255,255,.08); color:#e2e8f0; text-align:left; }
    .mrx-panel button:hover { background:rgba(255,255,255,.16); }
    .mrx-panel button.pri { background:#0891b2; color:#fff; }
    .mrx-panel button.pri:hover { background:#06b6d4; }
    .mrx-panel .rango { display:flex; align-items:center; gap:6px; margin-top:8px; color:#94a3b8; }
    .mrx-panel .rango input { flex:1; accent-color:#22d3ee; }
    .mrx-min { position:absolute; right:10px; top:54px; z-index:3; border:0; border-radius:10px; padding:7px 10px; background:rgba(15,23,42,.86); color:#22d3ee; font:800 11.5px Inter,sans-serif; cursor:pointer; }
    .mrx-guia { position:absolute; left:50%; top:52px; transform:translateX(-50%); z-index:3; max-width:min(560px,64%); pointer-events:none; background:rgba(8,145,178,.9); color:#fff; border-radius:12px; padding:10px 14px; font:500 12.5px Inter,sans-serif; box-shadow:0 8px 24px rgba(0,0,0,.4); text-align:center; }
    .mrx-guia .bar { height:4px; background:rgba(255,255,255,.25); border-radius:3px; margin-top:7px; overflow:hidden; } .mrx-guia .bar i { display:block; height:100%; background:#fff; }
    .mrx-guia button { pointer-events:auto; margin:8px 4px 0; border:0; border-radius:8px; padding:5px 10px; font:700 11px Inter,sans-serif; cursor:pointer; background:rgba(255,255,255,.2); color:#fff; }
    .mrx-pal { position:absolute; z-index:4; width:250px; background:#0f172a; border:1px solid #334155; border-radius:14px; padding:10px; box-shadow:0 14px 34px rgba(0,0,0,.55); color:#e2e8f0; font:500 11.5px Inter,sans-serif; }
    .mrx-pal .tit { font:800 13px Inter,sans-serif; color:#fff; } .mrx-pal .sub { color:#94a3b8; margin:2px 0 8px; }
    .mrx-pal .actual { font-size:11px; margin-bottom:8px; padding:5px 8px; border-radius:8px; background:rgba(255,255,255,.06); }
    .mrx-pal .grid { display:grid; grid-template-columns:1fr 1fr; gap:5px; }
    .mrx-pal .grid button, .mrx-pal .caras button { border:1px solid #334155; background:#1e293b; color:#e2e8f0; border-radius:8px; padding:6px 7px; font:700 11px Inter,sans-serif; cursor:pointer; text-align:left; display:flex; align-items:center; gap:6px; }
    .mrx-pal .grid button:hover, .mrx-pal .caras button:hover { border-color:#22d3ee; }
    .mrx-pal .grid i.pt { width:9px; height:9px; border-radius:50%; flex:0 0 auto; }
    .mrx-pal .caras { display:grid; grid-template-columns:1fr 1fr; gap:5px; }
    .mrx-pal .pie { display:flex; justify-content:space-between; margin-top:8px; }
    .mrx-pal .pie button { border:0; background:none; color:#94a3b8; font:700 11px Inter,sans-serif; cursor:pointer; padding:2px; }
    .mrx-pal .pie button:hover { color:#fff; }
    #odo-evid-rx { margin-top:12px; display:flex; gap:10px; align-items:center; background:rgba(8,145,178,.12); border:1px solid rgba(34,211,238,.35); border-radius:12px; padding:8px; }
    #odo-evid-rx img { height:120px; border-radius:8px; background:#000; }
    #odo-evid-rx div { font-size:12px; color:#cbd5e1; line-height:1.5; } #odo-evid-rx b { color:#67e8f9; } #odo-evid-rx .nota { color:#94a3b8; }
    </style>`;

    // ---------- v4.11.0: propuesta automática de los 6 puntos (análisis de la imagen, sin servicios externos) ----------
    // Curva de oclusión (valle oscuro entre las bandas de coronas, programación dinámica + parábola), línea media por
    // simetría de las bandas y ancho de pieza por el patrón repetido de las piezas (autocorrelación). El doctor revisa.
    // Propuesta automática de los 6 puntos de calibración sobre una panorámica (canvas de la imagen ya ventaneada).
    // Devuelve { puntos:{sd,sm,si,id,im,ii}, confianza } en coordenadas de la imagen, o null.
    function proponerCalibracion(lienzo) {
        const W0 = lienzo.width, H0 = lienzo.height; if (!W0 || !H0) return null;
        const k = Math.min(1, 640 / W0), W = Math.round(W0 * k), H = Math.round(H0 * k);
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(lienzo, 0, 0, W, H);
        const d = g.getImageData(0, 0, W, H).data;
        let v = new Float32Array(W * H);
        for (let i = 0, j = 0; i < v.length; i++, j += 4) v[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
        // normalizar por percentiles
        const ord = Array.from(v).filter((_, i) => i % 7 === 0).sort((a, b) => a - b);
        const lo = ord[Math.floor(ord.length * 0.02)], hi = ord[Math.floor(ord.length * 0.995)];
        for (let i = 0; i < v.length; i++) v[i] = Math.max(0, Math.min(1, (v[i] - lo) / Math.max(1, hi - lo)));
        // desenfoque separable (caja x3 ≈ gaussiano)
        const caja = (a, r, horiz) => { const o = new Float32Array(a.length); const n = horiz ? W : H, m = horiz ? H : W;
            for (let q = 0; q < m; q++) { let s = 0, cnt = 0; const at = i => horiz ? a[q * W + i] : a[i * W + q];
                for (let i = -r; i <= r; i++) if (i >= 0 && i < n) { s += at(i); cnt++; }
                for (let i = 0; i < n; i++) { const idx = horiz ? q * W + i : i * W + q; o[idx] = s / cnt;
                    const sa = i - r, en = i + r + 1; if (sa >= 0) { s -= at(sa); cnt--; } if (en < n) { s += at(en); cnt++; } } } return o; };
        const suav = (a, rx, ry) => { for (let t = 0; t < 3; t++) { a = caja(a, rx, true); a = caja(a, ry, false); } return a; };
        const s = suav(v, Math.max(1, Math.round(H * 0.004)), Math.max(1, Math.round(H * 0.004)));
        const sh = suav(v, Math.max(1, Math.round(W * 0.012)), Math.max(1, Math.round(H * 0.003)));   // bandas de coronas continuas
        const pxh = (x, y) => sh[Math.max(0, Math.min(H - 1, Math.round(y))) * W + Math.max(0, Math.min(W - 1, Math.round(x)))];
        const px = (x, y) => s[Math.max(0, Math.min(H - 1, Math.round(y))) * W + Math.max(0, Math.min(W - 1, Math.round(x)))];
        // 1) curva de oclusión: valle oscuro con corona brillante arriba y abajo (programación dinámica)
        const dd = Math.round(H * 0.06), y0 = Math.round(H * 0.3), y1 = Math.round(H * 0.8), x0 = Math.round(W * 0.25), x1 = Math.round(W * 0.75);
        const paso = Math.max(1, Math.round(W / 220)), xs = []; for (let x = x0; x < x1; x += paso) xs.push(x);
        const n = y1 - y0, m = xs.length, salto = Math.max(1, Math.round(H * 0.006 * paso));
        const S = xs.map(x => { const col = new Float32Array(n);
            for (let i = 0; i < n; i++) { const y = y0 + i; let a = 0, b = 0; for (let t = 2; t <= dd; t++) { a = Math.max(a, pxh(x, y - t)); b = Math.max(b, pxh(x, y + t)); } col[i] = Math.min(a, b) - pxh(x, y); } return col; });
        let acc = Float32Array.from(S[0]); const back = [];
        for (let j = 1; j < m; j++) { const nu = new Float32Array(n), bk = new Int32Array(n);
            for (let i = 0; i < n; i++) { let best = -1e9, arg = i; for (let t = -salto; t <= salto; t++) { const q = i + t; if (q < 0 || q >= n) continue; const val = acc[q] - 0.02 * Math.abs(t); if (val > best) { best = val; arg = q; } } nu[i] = best + S[j][i]; bk[i] = arg; }
            acc = nu; back.push(bk); }
        let i = 0; for (let q = 1; q < n; q++) if (acc[q] > acc[i]) i = q;
        const cy = new Array(m); for (let j = m - 1; j >= 0; j--) { cy[j] = y0 + i; if (j > 0) i = back[j - 1][i]; }
        // parábola por mínimos cuadrados (robusta: 2 pasadas descartando lo que se aleja)
        const ajustarPar = (X, Y, P) => { let A = [[0,0,0],[0,0,0],[0,0,0]], B = [0,0,0];
            X.forEach((x, t) => { const w = P[t]; if (!w) return; const r = [x * x, x, 1]; for (let a = 0; a < 3; a++) { B[a] += w * r[a] * Y[t]; for (let b = 0; b < 3; b++) A[a][b] += w * r[a] * r[b]; } });
            // Gauss
            for (let a = 0; a < 3; a++) { let p = a; for (let r = a + 1; r < 3; r++) if (Math.abs(A[r][a]) > Math.abs(A[p][a])) p = r; [A[a], A[p]] = [A[p], A[a]]; [B[a], B[p]] = [B[p], B[a]];
                for (let r = 0; r < 3; r++) if (r !== a) { const f = A[r][a] / A[a][a]; for (let b = a; b < 3; b++) A[r][b] -= f * A[a][b]; B[r] -= f * B[a]; } }
            return [B[0] / A[0][0], B[1] / A[1][1], B[2] / A[2][2]]; };
        let P = xs.map(() => 1), par = ajustarPar(xs, cy, P);
        for (let t = 0; t < 2; t++) { const res = xs.map((x, q) => Math.abs(par[0] * x * x + par[1] * x + par[2] - cy[q])); const md = res.slice().sort((a, b) => a - b)[Math.floor(res.length / 2)] + 1; P = res.map(r => r < 2.5 * md ? 1 : 0); par = ajustarPar(xs, cy, P); }
        const curva = x => par[0] * x * x + par[1] * x + par[2];
        // 2) distancia de la curva al centro de las coronas (perfil promedio vertical)
        const R = Math.round(H * 0.14), prof = new Float32Array(2 * R + 1);
        xs.forEach(x => { for (let o = -R; o <= R; o++) prof[o + R] += px(x, curva(x) + o); });
        let oS = -R, oI = R, mn = Math.round(H * 0.01);
        for (let o = -R; o <= -mn; o++) if (prof[o + R] > prof[oS + R]) oS = o;
        for (let o = mn; o <= R; o++) if (prof[o + R] > prof[oI + R]) oI = o;
        // el centro de la corona queda un poco más allá del pico de esmalte
        // 3) línea media: eje de simetría de las bandas de coronas (sin tendencia), cerca del vértice de la curva
        const perfil = o => { const a = new Float32Array(W); for (let x = 0; x < W; x++) a[x] = px(x, curva(x) + o);
            const r = 7, out = new Float32Array(W); for (let x = 0; x < W; x++) { let t = 0, c2 = 0; for (let q = -r; q <= r; q++) { const z = x + q; if (z >= 0 && z < W) { t += a[z]; c2++; } } out[x] = a[x] - t / c2; } return out; };
        const pS = perfil(oS), pI = perfil(oI);
        const corr = (A, B) => { const n2 = A.length; let ma = 0, mb = 0; for (let t = 0; t < n2; t++) { ma += A[t]; mb += B[t]; } ma /= n2; mb /= n2; let sab = 0, saa = 0, sbb = 0; for (let t = 0; t < n2; t++) { const a = A[t] - ma, b = B[t] - mb; sab += a * b; saa += a * a; sbb += b * b; } return sab / Math.sqrt(saa * sbb + 1e-12); };
        const vx = Math.abs(par[0]) > 1e-9 ? -par[1] / (2 * par[0]) : W / 2;
        const cv0 = Math.min(Math.max(vx, W * 0.35), W * 0.65), T = Math.round(W * 0.2);
        let med = cv0, mejorS = -2;
        for (let x = Math.round(cv0 - W * 0.08); x <= Math.round(cv0 + W * 0.08); x++) {
            if (x - T < 0 || x + T + 1 > W) continue;
            let sc2 = 0; [pS, pI].forEach(p => { const L = [], Rr = []; for (let t = 1; t <= T; t++) { L.push(p[x - t]); Rr.push(p[x + t]); } sc2 += corr(L, Rr); });
            if (sc2 > mejorS) { mejorS = sc2; med = x; } }
        // 4) ancho de pieza: período dominante del patrón de piezas a cada lado de la línea media (autocorrelación)
        const lmin = Math.max(3, Math.round(W * 0.018)), lmax = Math.round(W * 0.055), LM = 3 * lmax + 2, ac = new Float32Array(LM + 1);
        [pS, pI].forEach(p => [[med - T, med], [med, med + T]].forEach(([a, b]) => { a = Math.max(0, Math.round(a)); b = Math.min(W, Math.round(b)); const seg = p.slice(a, b); let e0 = 0; for (let t = 0; t < seg.length; t++) e0 += seg[t] * seg[t];
            for (let l = 0; l <= LM; l++) { let t2 = 0; for (let t = 0; t + l < seg.length; t++) t2 += seg[t] * seg[t + l]; ac[l] += t2 / (e0 + 1e-12) / 4; } }));
        // peine: el período verdadero se repite en 2× y 3× (con interpolación para valores no enteros)
        const acI = l => { const f = Math.floor(l), t = l - f; return f + 1 > LM ? ac[LM] : ac[f] * (1 - t) + ac[f + 1] * t; };
        let periodo = 0, fuerza = -9;
        for (let l = lmin; l <= lmax; l += 0.25) { const sc2 = acI(l) + 0.7 * acI(2 * l) + 0.5 * acI(3 * l); if (sc2 > fuerza) { fuerza = sc2; periodo = l; } }
        if (!periodo || fuerza <= 0) return null;
        fuerza /= 2.2;
        // primer molar: ~5,6 anchos de pieza desde la línea media arriba y ~5,3 abajo (anchos promedio de la tabla de piezas)
        const pts = {}, inv = 1 / k;
        const arc = (pre, o, f) => [['d', med - f * periodo], ['m', med], ['i', med + f * periodo]].forEach(([s2, x]) => { pts[pre + s2] = [x * inv, (curva(x) + o) * inv]; });
        arc('s', oS, 5.6); arc('i', oI, 5.3);
        const confianza = Math.max(0, Math.min(1, (mejorS / 2) * 0.6 + fuerza * 0.6));
        return { puntos: pts, confianza, depurar: { periodo, sim: mejorS / 2 } };
    }


    // Mini esquema de la arcada con el punto que se pide resaltado (la derecha del paciente queda a la izquierda)
    function esquema(k, hechos) {
        const ox = 110, w = 11.2, arcY = (i, sup) => sup ? 30 - 0.055 * i * i : 40 + 0.055 * i * i;
        let out = '';
        [['s', true], ['i', false]].forEach(([q, sup]) => {
            for (let n = 1; n <= 8; n++) [-1, 1].forEach(lado => {
                const i = n - 0.5, x = ox + lado * i * w, y = arcY(i, sup);
                const objetivo = n === 6 && k === q + (lado < 0 ? 'd' : 'i');
                out += `<rect x="${(x - w / 2 + 0.8).toFixed(1)}" y="${(sup ? y - 12 : y).toFixed(1)}" width="${(w - 1.6).toFixed(1)}" height="12" rx="3" fill="${objetivo ? '#22d3ee' : 'rgba(255,255,255,.28)'}" ${objetivo ? 'stroke="#fff" stroke-width="1.5"' : ''}/>`;
            });
            if (k === q + 'm') out += `<line x1="${ox}" x2="${ox}" y1="${sup ? 14 : 40}" y2="${sup ? 32 : 58}" stroke="#22d3ee" stroke-width="3"/>`;
        });
        (hechos || []).forEach(h => { const sup = h[0] === 's', x = h[1] === 'm' ? ox : ox + (h[1] === 'd' ? -1 : 1) * 5.5 * w, y = sup ? 24 - 0.055 * 30 : 46 + 0.055 * 30; out += `<circle cx="${x}" cy="${y}" r="3.2" fill="#fde047"/>`; });
        return `<svg viewBox="0 0 220 64" width="220" height="64" style="display:block;margin:6px auto 2px">${out}<text x="2" y="62" fill="rgba(255,255,255,.7)" font-size="8" font-family="Inter">Derecha del paciente</text><text x="218" y="62" fill="rgba(255,255,255,.7)" font-size="8" text-anchor="end" font-family="Inter">Izquierda</text></svg>`;
    }
    const ETIQUETA = { sd: '16', sm: 'LM', si: '26', id: '46', im: 'LM', ii: '36' };

    // ======================= INSTANCIA (una por panel RX) =======================
    let activo = null;   // la instancia montada (una pantalla de odontograma a la vez)

    function capa(idPaciente) {
        if (!document.getElementById('mrx-css')) document.head.insertAdjacentHTML('beforeend', CSS);
        let api = null, estudio = null, mapa = null, piezas = null;
        let modo = false, mostrar = true, opacidad = 0.35, hover = null, sel = null;
        let calib = null;            // { i, puntos } durante la calibración
        let calibManual = false;      // al activar Mapa desde un botón de calibración, no lanzar la detección automática
        let revision = null;         // { previo, arr: clave|null } mientras el doctor revisa/arrastra los 6 puntos de referencia
        let arrastre = null;         // { n, desde, aj0, movio }
        let ui = null;               // elementos HTML encima del lienzo

        const yo = {
            titulo: 'Mapa RX: piezas y hallazgos sobre la radiografía',
            icono: '<i class="fas fa-tooth"></i> Mapa',
            alAbrir(s, a) {
                api = a; estudio = s; cerrarPaleta(); calib = null; hover = null;
                try { mapa = s.Mapa_JSON ? JSON.parse(s.Mapa_JSON) : null; } catch (_) { mapa = null; }
                piezas = mapa && mapa.puntos ? generarPiezas(mapa) : null;
                montarUI(); pintarPanel(); api.redibujar();
            },
            activar(on, a) {
                api = a; modo = on;
                if (on && !piezas && estudio && estudio.Modalidad !== 'FOTO' && !infantil() && !calibManual) autoCalibrar();   // v4.11: nunca sobre fotos intraorales
                if (!on) { cerrarPaleta(); if (calib) { calib = null; pintarGuia(); } if (revision) terminarRevision(false); }
                pintarPanel(); api.redibujar();
            },
            presionar(p, e, a) {
                api = a;
                if (infantil()) return false;   // dentición temporal: el mapa no marca (se puede mover la imagen)
                if (revision) {
                    const k = puntoRefEn(p);
                    if (k) { revision.arr = k; revision.prov = p; return true; }
                    return false;                                  // fuera de los puntos: se puede mover la imagen
                }
                if (calib) {
                    calib.puntos[PASOS[calib.i].k] = p; calib.i++;
                    if (calib.i >= PASOS.length) terminarCalibracion(); else pintarGuia();
                    api.redibujar(); return true;
                }
                if (!piezas) return false;
                // ¿se tomó el punto de una pieza? (para corregir su posición arrastrando)
                const tol = 10 * api.dpr() / api.zoom();
                const cerca = Object.values(piezas).find(q => Math.hypot(q.x - p[0], q.y - p[1]) <= Math.max(tol, q.w * 0.18));
                const n = cerca ? cerca.n : piezaEn(p);
                if (!n) { cerrarPaleta(); return false; }   // fuera de las piezas: se puede mover la imagen
                arrastre = { n, desde: p, aj0: ((mapa.ajustes || {})[n] || [0, 0]).slice(), movio: false, punto: !!cerca };
                return true;
            },
            mover(p, e, a, presionado) {
                api = a;
                if (revision) {
                    if (presionado && revision.arr) { mapa.puntos[revision.arr] = p; revision.prov = p; piezas = generarPiezas(mapa); api.redibujar(); return; }
                    const k = puntoRefEn(p); if (k !== revision.sobre) { revision.sobre = k; const l = lienzoEl(); if (l) l.style.cursor = k ? 'grab' : ''; api.redibujar(); }
                    return;
                }
                if (presionado && arrastre) {
                    const dx = p[0] - arrastre.desde[0], dy = p[1] - arrastre.desde[1];
                    if (!arrastre.movio && Math.hypot(dx, dy) * api.zoom() < 6 * api.dpr()) return;
                    if (!arrastre.punto) return;                       // solo el punto central arrastra
                    arrastre.movio = true;
                    mapa.ajustes = mapa.ajustes || {};
                    mapa.ajustes[arrastre.n] = [arrastre.aj0[0] + dx, arrastre.aj0[1] + dy];
                    piezas = generarPiezas(mapa); api.redibujar(); return;
                }
                if (!piezas || calib) { if (calib) { calib.prov = p; api.redibujar(); } return; }
                const n = piezaEn(p);
                if (n !== hover) { hover = n; api.redibujar(); enlazar3D(n, false); }
            },
            soltar(p, e, a) {
                api = a;
                if (revision) { revision.arr = null; revision.prov = null; api.redibujar(); return; }
                const ar = arrastre; arrastre = null;
                if (!ar) return;
                if (ar.movio) { guardarMapa(true); return; }
                abrirPaleta(ar.n);
            },
            dibujar(ctx, a) { api = a; dibujar(ctx); }
        };

        window.addEventListener('keydown', function tecla(e) {
            const l = lienzoEl();
            if (!l || !l.isConnected || activo !== yo) { if (activo !== yo) window.removeEventListener('keydown', tecla); return; }
            if (e.key !== 'Escape') return;
            if (calib) { calib = null; pintarGuia(); pintarPanel(); api && api.redibujar(); }
            else if (revision) terminarRevision(false);
            else if (document.getElementById('mrx-pal')) { cerrarPaleta(); api && api.redibujar(); }
        });

        function piezaEn(p) {
            if (!piezas) return null;
            // la pieza cuyo centro esté más cerca entre las que contienen el punto
            let mejor = null, d = Infinity;
            Object.values(piezas).forEach(q => { if (dentro(q, p)) { const dd = Math.hypot(q.x - p[0], q.y - p[1]); if (dd < d) { d = dd; mejor = q.n; } } });
            return mejor;
        }

        function enlazar3D(n, enfocar) {
            if (window.visor3D && window.visor3D.resaltar) { try { window.visor3D.resaltar(n, enfocar); } catch (_) { } }
        }

        // ---------- dibujo ----------
        function dibujar(ctx) {
            const dpr = api.dpr();
            if (calib) { dibujarCalibracion(ctx, dpr); if (calib.prov) lupa(ctx, dpr, calib.prov); return; }
            if (!piezas || !mostrar || infantil()) return;
            if (revision) { dibujarRejillaSimple(ctx, dpr); dibujarReferencias(ctx, dpr); if (revision.prov) lupa(ctx, dpr, revision.prov); return; }
            Object.values(piezas).forEach(q => {
                const est = estadoPieza(q.n);
                const pts = esquinas(q).map(c => api.aPantalla(c[0], c[1]));
                const resaltada = q.n === hover || q.n === sel;
                ctx.beginPath(); pts.forEach((c, i) => i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1])); ctx.closePath();
                if (est) { ctx.fillStyle = hexA(est.c, est.ausente ? opacidad * 0.5 : opacidad); ctx.fill(); }
                else if (resaltada) { ctx.fillStyle = 'rgba(34,211,238,.12)'; ctx.fill(); }
                ctx.setLineDash(est && est.ausente ? [5 * dpr, 4 * dpr] : modo ? [] : [3 * dpr, 4 * dpr]);
                ctx.lineWidth = (resaltada ? 2.6 : 1.1) * dpr;
                ctx.strokeStyle = resaltada ? '#22d3ee' : est ? hexA(est.c, 0.95) : 'rgba(226,232,240,.38)';
                ctx.stroke(); ctx.setLineDash([]);
                if (est && est.x) {   // extraer: aspa
                    ctx.strokeStyle = '#fecaca'; ctx.lineWidth = 2 * dpr; ctx.beginPath();
                    ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[2][0], pts[2][1]); ctx.moveTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[3][0], pts[3][1]); ctx.stroke();
                }
                // número en el extremo de la raíz (arriba en la arcada superior, abajo en la inferior): así no se enciman en la oclusión
                const bx = (pts[2][0] + pts[3][0]) / 2, by = (pts[2][1] + pts[3][1]) / 2;
                const r = 9.5 * dpr;
                ctx.fillStyle = resaltada ? '#22d3ee' : est ? est.c : 'rgba(15,23,42,.82)';
                ctx.beginPath(); ctx.arc(bx, by, r, 0, 7); ctx.fill();
                ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1 * dpr; ctx.stroke();
                ctx.fillStyle = resaltada || est ? '#0f172a' : '#e2e8f0';
                ctx.font = `800 ${9.5 * dpr}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillText(q.n, bx, by + 0.5 * dpr);
                if (modo) { const c = api.aPantalla(q.x, q.y); ctx.fillStyle = 'rgba(34,211,238,.9)'; ctx.beginPath(); ctx.arc(c[0], c[1], 3 * dpr, 0, 7); ctx.fill(); }
            });
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
            if (hover && modo) {   // rótulo flotante con el nombre y el estado
                const q = piezas[hover], est = estadoPieza(hover), c = esquinas(q).map(k => api.aPantalla(k[0], k[1]));
                let x = Math.max(c[0][0], c[1][0]) + 8 * dpr; const y = (c[2][1] + c[0][1]) / 2;
                const t1 = `${hover} · ${nombrePieza(hover)}`, t2 = est ? est.t : 'Sin hallazgos · toque para marcar';
                ctx.font = `700 ${12 * dpr}px Inter, sans-serif`; const w1 = ctx.measureText(t1).width;
                ctx.font = `500 ${11 * dpr}px Inter, sans-serif`; const w2 = ctx.measureText(t2).width;
                const w = Math.max(w1, w2) + 16 * dpr;
                if (x + w > ctx.canvas.width - 4 * dpr) x = Math.min(c[0][0], c[1][0]) - 8 * dpr - w;   // no salirse por la derecha
                ctx.fillStyle = 'rgba(15,23,42,.92)'; ctx.fillRect(x, y - 20 * dpr, w, 40 * dpr);
                ctx.fillStyle = '#fff'; ctx.font = `700 ${12 * dpr}px Inter, sans-serif`; ctx.fillText(t1, x + 8 * dpr, y - 4 * dpr);
                ctx.fillStyle = est ? est.c : '#94a3b8'; ctx.font = `500 ${11 * dpr}px Inter, sans-serif`; ctx.fillText(t2, x + 8 * dpr, y + 12 * dpr);
            }
        }
        function dibujarCalibracion(ctx, dpr) {
            const pts = calib.puntos;
            PASOS.forEach((s, i) => {
                const p = pts[s.k]; if (!p) return;
                const c = api.aPantalla(p[0], p[1]);
                ctx.fillStyle = '#22d3ee'; ctx.beginPath(); ctx.arc(c[0], c[1], 6 * dpr, 0, 7); ctx.fill();
                ctx.fillStyle = '#0f172a'; ctx.font = `800 ${9 * dpr}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(i + 1, c[0], c[1]);
            });
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
            const lin = (a, b, cc) => { if (!pts[a] || !pts[b] || !pts[cc]) return; const par = parabola(pts[a], pts[b], pts[cc]); const x0 = Math.min(pts[a][0], pts[cc][0]), x1 = Math.max(pts[a][0], pts[cc][0]); ctx.strokeStyle = 'rgba(34,211,238,.7)'; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([6 * dpr, 4 * dpr]); ctx.beginPath(); for (let i = 0; i <= 40; i++) { const x = x0 + (x1 - x0) * i / 40, c = api.aPantalla(x, par.a * x * x + par.b * x + par.c); i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1]); } ctx.stroke(); ctx.setLineDash([]); };
            lin('sd', 'sm', 'si'); lin('id', 'im', 'ii');
            if (calib.prov) { const c = api.aPantalla(calib.prov[0], calib.prov[1]); ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.arc(c[0], c[1], 12 * dpr, 0, 7); ctx.moveTo(c[0] - 18 * dpr, c[1]); ctx.lineTo(c[0] + 18 * dpr, c[1]); ctx.moveTo(c[0], c[1] - 18 * dpr); ctx.lineTo(c[0], c[1] + 18 * dpr); ctx.stroke(); }
        }
        // Rejilla tenue (solo contornos y números) mientras se revisan los puntos de referencia
        function dibujarRejillaSimple(ctx, dpr) {
            Object.values(piezas).forEach(q => {
                const pts = esquinas(q).map(c => api.aPantalla(c[0], c[1]));
                ctx.beginPath(); pts.forEach((c, i) => i ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1])); ctx.closePath();
                ctx.strokeStyle = 'rgba(226,232,240,.45)'; ctx.lineWidth = 1 * dpr; ctx.stroke();
                const bx = (pts[2][0] + pts[3][0]) / 2, by = (pts[2][1] + pts[3][1]) / 2;
                ctx.fillStyle = 'rgba(15,23,42,.8)'; ctx.beginPath(); ctx.arc(bx, by, 8.5 * dpr, 0, 7); ctx.fill();
                ctx.fillStyle = '#e2e8f0'; ctx.font = `800 ${8.5 * dpr}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(q.n, bx, by + 0.5 * dpr);
            });
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        }
        // Los 6 puntos de referencia: círculos grandes y arrastrables con su rótulo
        function dibujarReferencias(ctx, dpr) {
            const P = mapa.puntos;
            const lin = (a, b, c) => { const par = parabola(P[a], P[b], P[c]); const x0 = Math.min(P[a][0], P[c][0]), x1 = Math.max(P[a][0], P[c][0]); ctx.strokeStyle = 'rgba(253,224,71,.75)'; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([6 * dpr, 4 * dpr]); ctx.beginPath(); for (let i = 0; i <= 40; i++) { const x = x0 + (x1 - x0) * i / 40, s2 = api.aPantalla(x, par.a * x * x + par.b * x + par.c); i ? ctx.lineTo(s2[0], s2[1]) : ctx.moveTo(s2[0], s2[1]); } ctx.stroke(); ctx.setLineDash([]); };
            lin('sd', 'sm', 'si'); lin('id', 'im', 'ii');
            PASOS.forEach(s2 => {
                const c = api.aPantalla(P[s2.k][0], P[s2.k][1]), activo2 = revision.arr === s2.k || revision.sobre === s2.k;
                ctx.fillStyle = activo2 ? 'rgba(34,211,238,.35)' : 'rgba(253,224,71,.22)'; ctx.beginPath(); ctx.arc(c[0], c[1], 15 * dpr, 0, 7); ctx.fill();
                ctx.strokeStyle = activo2 ? '#22d3ee' : '#fde047'; ctx.lineWidth = 2.5 * dpr; ctx.stroke();
                ctx.fillStyle = activo2 ? '#22d3ee' : '#fde047'; ctx.beginPath(); ctx.arc(c[0], c[1], 2.5 * dpr, 0, 7); ctx.fill();
                const t = ETIQUETA[s2.k]; ctx.font = `800 ${11 * dpr}px Inter, sans-serif`; const w = ctx.measureText(t).width + 10 * dpr;
                const ty = s2.k[0] === 's' ? c[1] - 30 * dpr : c[1] + 18 * dpr;
                ctx.fillStyle = 'rgba(15,23,42,.9)'; ctx.fillRect(c[0] - w / 2, ty, w, 15 * dpr);
                ctx.fillStyle = activo2 ? '#22d3ee' : '#fde047'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, c[0], ty + 8 * dpr);
            });
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        }
        // Lupa: la zona bajo el cursor ampliada, para ubicar el punto con precisión
        function lupa(ctx, dpr, p) {
            const src = api.lienzo(); if (!src) return;
            const R = 72 * dpr, aum = 3, c = api.aPantalla(p[0], p[1]);
            const lado = (2 * R) / (api.zoom() * aum);           // en píxeles de la imagen
            // al costado del cursor (sin tapar el punto) y por debajo de la guía
            let lx = c[0] + R + 40 * dpr, ly = c[1];
            if (lx + R > ctx.canvas.width - 6 * dpr) lx = c[0] - R - 40 * dpr;
            let techo = 6 * dpr;
            if (ui && ui.guia && ui.guia.style.display !== 'none') { const g = ui.guia.getBoundingClientRect(), cvr = ctx.canvas.getBoundingClientRect(); techo = Math.max(techo, (g.bottom - cvr.top) * dpr + 6 * dpr); }
            ly = Math.max(ly, techo + R); ly = Math.min(ly, ctx.canvas.height - R - 6 * dpr);
            ctx.save(); ctx.beginPath(); ctx.arc(lx, ly, R, 0, 7); ctx.closePath(); ctx.fillStyle = '#000'; ctx.fill(); ctx.clip();
            ctx.drawImage(src, p[0] - lado / 2, p[1] - lado / 2, lado, lado, lx - R, ly - R, 2 * R, 2 * R);
            ctx.restore();
            ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 3 * dpr; ctx.beginPath(); ctx.arc(lx, ly, R, 0, 7); ctx.stroke();
            ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.moveTo(lx - 14 * dpr, ly); ctx.lineTo(lx - 4 * dpr, ly); ctx.moveTo(lx + 4 * dpr, ly); ctx.lineTo(lx + 14 * dpr, ly); ctx.moveTo(lx, ly - 14 * dpr); ctx.lineTo(lx, ly - 4 * dpr); ctx.moveTo(lx, ly + 4 * dpr); ctx.lineTo(lx, ly + 14 * dpr); ctx.stroke();
        }
        function puntoRefEn(p) {
            if (!mapa || !mapa.puntos || !api) return null;
            const s2 = api.aPantalla(p[0], p[1]); let mejor = null, d = 20 * api.dpr();
            PASOS.forEach(q => { const c = api.aPantalla(mapa.puntos[q.k][0], mapa.puntos[q.k][1]); const dd = Math.hypot(c[0] - s2[0], c[1] - s2[1]); if (dd < d) { d = dd; mejor = q.k; } });
            return mejor;
        }
        function hexA(hex, a) { const h = hex.replace('#', ''); const v = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16); return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`; }

        // ---------- UI encima del lienzo ----------
        function lienzoEl() { return document.querySelector('#odo-rx .vrx-lienzo'); }
        function montarUI() {
            const l = lienzoEl(); if (!l) return;
            if (ui && ui.panel.isConnected) return;
            ui = {};
            ui.panel = document.createElement('div'); ui.panel.className = 'mrx-panel';
            ui.min = document.createElement('button'); ui.min.className = 'mrx-min'; ui.min.innerHTML = '<i class="fas fa-tooth"></i> Mapa RX'; ui.min.style.display = 'none';
            ui.min.onclick = () => { ui.panel.style.display = ''; ui.min.style.display = 'none'; };
            ui.guia = document.createElement('div'); ui.guia.className = 'mrx-guia'; ui.guia.style.display = 'none';
            l.appendChild(ui.panel); l.appendChild(ui.min); l.appendChild(ui.guia);
        }
        function pintarPanel() {
            if (!ui) montarUI(); if (!ui) return;
            const legado = estudio && estudio.legado;
            if (infantil()) {
                ui.panel.innerHTML = `<h4><i class="fas fa-tooth" style="color:#22d3ee"></i> Mapa RX</h4><div class="est">El Mapa RX trabaja con dentición permanente (pacientes de 12 años en adelante). Para este paciente registre los hallazgos en el odontograma 2D (piezas temporales 51–85). La RX se puede ver y medir con normalidad.</div><button data-x="min" style="background:none;color:#64748b;text-align:center;margin-top:6px">Minimizar</button>`;
                ui.panel.querySelector('[data-x=min]').onclick = () => { ui.panel.style.display = 'none'; ui.min.style.display = ''; };
                return;
            }
            if (revision) {
                ui.panel.innerHTML = `<h4><i class="fas fa-tooth" style="color:#22d3ee"></i> Mapa RX <small style="background:#713f12;color:#fde047">REVISANDO</small></h4><div class="est">Confirme o corrija los puntos amarillos y pulse <b>Listo, guardar</b>.</div>`;
                return;
            }
            const total = piezas ? Object.keys(piezas).filter(n => estadoPieza(n)).length : 0;
            const chip = piezas ? '<small style="background:#164e63;color:#67e8f9">CALIBRADO</small>' : '<small style="background:#422006;color:#fcd34d">SIN CALIBRAR</small>';
            ui.panel.innerHTML = `<h4><i class="fas fa-tooth" style="color:#22d3ee"></i> Mapa RX ${chip}</h4>
                <div class="est">${!estudio ? 'Abra una radiografía panorámica.' : piezas
                    ? (modo ? 'Toque una pieza para marcar el hallazgo. Arrastre el punto celeste si una pieza quedó corrida.' : `${total} pieza(s) con hallazgos. Active <b>Mapa</b> en la barra para marcar.`)
                    : 'El sistema ubica las 32 piezas sobre la radiografía. Usted solo revisa los 6 puntos de referencia.'}
                    ${legado ? '<br><span style="color:#fcd34d">Imagen de la galería: la calibración no se guarda. Súbala como estudio para conservarla.</span>' : ''}</div>
                ${!piezas ? `<button class="pri" data-x="auto"><i class="fas fa-wand-magic-sparkles"></i> Ubicar piezas automáticamente</button><button data-x="calibrar"><i class="fas fa-crosshairs"></i> Hacerlo a mano (6 toques)</button>` : `
                ${modo ? '' : '<button class="pri" data-x="marcar"><i class="fas fa-hand-pointer"></i> Marcar hallazgos</button>'}
                <button data-x="rejilla"><i class="fas ${mostrar ? 'fa-eye-slash' : 'fa-eye'}"></i> ${mostrar ? 'Ocultar' : 'Mostrar'} piezas</button>
                <button data-x="plan"><i class="fas fa-file-invoice-dollar"></i> Plan sugerido desde los hallazgos</button>
                <button data-x="ajustar"><i class="fas fa-up-down-left-right"></i> Ajustar puntos de referencia</button>
                <button data-x="auto"><i class="fas fa-wand-magic-sparkles"></i> Detectar de nuevo</button>
                <button data-x="recalibrar"><i class="fas fa-crosshairs"></i> Recalibrar a mano</button>
                <div class="rango"><i class="fas fa-droplet"></i><input type="range" min="0" max="80" value="${Math.round(opacidad * 100)}" data-x="op"></div>`}
                <button data-x="min" style="background:none;color:#64748b;text-align:center;margin-top:6px">Minimizar</button>`;
            const acc = {
                calibrar: () => { if (!modo) { calibManual = true; api.herramienta('capa'); calibManual = false; } empezarCalibracion(); },
                auto: () => { if (!modo) { calibManual = true; api.herramienta('capa'); calibManual = false; } autoCalibrar(); },
                ajustar: () => { if (!modo) api.herramienta('capa'); empezarRevision(); },
                recalibrar: () => { if (!modo) api.herramienta('capa'); empezarCalibracion(); },
                marcar: () => api.herramienta('capa'),
                rejilla: () => { mostrar = !mostrar; pintarPanel(); api.redibujar(); },
                plan: () => planSugerido(),
                min: () => { ui.panel.style.display = 'none'; ui.min.style.display = ''; }
            };
            ui.panel.querySelectorAll('button[data-x]').forEach(b => b.onclick = () => acc[b.dataset.x] && acc[b.dataset.x]());
            const r = ui.panel.querySelector('input[data-x=op]'); if (r) r.oninput = () => { opacidad = r.value / 100; api.redibujar(); };
        }

        // ---------- calibración ----------
        function empezarCalibracion() {
            if (!estudio) return;
            cerrarPaleta(); calib = { i: 0, puntos: {}, previo: mapa ? JSON.parse(JSON.stringify(mapa)) : null }; api.ajustar(); pintarGuia(); pintarPanel(); api.redibujar();
        }
        function autoCalibrar() {
            if (!estudio || !api || !api.lienzo()) return;
            cerrarPaleta(); calib = null;
            let r = null; try { r = proponerCalibracion(api.lienzo()); } catch (e) { console.warn('[mapa-rx] detección:', e); }
            if (!r) {
                if (window.Swal) Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'No se pudo ubicar solo', text: 'Ubique los 6 puntos a mano: la guía le indica dónde.', timer: 3200, showConfirmButton: false });
                empezarCalibracion(); return;
            }
            const previo = mapa ? JSON.parse(JSON.stringify(mapa)) : null;
            mapa = { v: 1, puntos: r.puntos, ajustes: {}, auto: true };
            piezas = generarPiezas(mapa); api.ajustar();
            empezarRevision(previo);
        }
        function empezarRevision(previo) {
            if (!mapa || !mapa.puntos) return;
            cerrarPaleta(); calib = null;
            revision = { previo: previo !== undefined ? previo : JSON.parse(JSON.stringify(mapa)), arr: null, sobre: null };
            pintarGuia(); pintarPanel(); api.redibujar();
        }
        function terminarRevision(guardar) {
            if (!revision) return;
            const r = revision; revision = null;
            const l = lienzoEl(); if (l) l.style.cursor = '';
            if (guardar) { delete mapa.auto; guardarMapa(false); }
            else { mapa = r.previo; piezas = mapa && mapa.puntos ? generarPiezas(mapa) : null; }
            pintarGuia(); pintarPanel(); api && api.redibujar();
        }
        function pintarGuia() {
            if (!ui) return;
            if (revision) {
                ui.guia.style.display = '';
                ui.guia.innerHTML = `<b>Revise los 6 puntos amarillos</b> · cada uno debe quedar en el centro de la corona indicada (16, 26, 46, 36) o entre los incisivos centrales (LM).
                    <div style="font-size:11px;opacity:.9;margin-top:3px">Si alguno no coincide, arrástrelo: las 32 piezas se reacomodan al instante. La lupa le ayuda a ubicarlo.</div>
                    <button data-g="listo" style="background:#fff;color:#0e7490">✓ Listo, guardar</button><button data-g="mano">Hacerlo a mano</button><button data-g="cancelar">Cancelar</button>`;
                ui.guia.querySelector('[data-g=listo]').onclick = () => terminarRevision(true);
                ui.guia.querySelector('[data-g=mano]').onclick = () => { const prev = revision.previo; revision = null; mapa = prev; piezas = mapa && mapa.puntos ? generarPiezas(mapa) : null; empezarCalibracion(); };
                ui.guia.querySelector('[data-g=cancelar]').onclick = () => terminarRevision(false);
                return;
            }
            if (!calib) { ui.guia.style.display = 'none'; return; }
            ui.guia.style.display = '';
            ui.guia.innerHTML = `<b>Paso ${calib.i + 1} de 6</b> · Toque el centro de ${PASOS[calib.i].txt}.
                ${esquema(PASOS[calib.i].k, PASOS.slice(0, calib.i).map(q => q.k))}
                <div style="font-size:11px;opacity:.85;margin-top:1px">La derecha del paciente está a la izquierda de la imagen. La rueda del mouse acerca la imagen.</div>
                <div class="bar"><i style="width:${(calib.i / 6) * 100}%"></i></div>
                ${calib.i ? '<button data-g="atras">← Paso anterior</button>' : ''}<button data-g="cancelar">Cancelar</button>`;
            const b1 = ui.guia.querySelector('[data-g=atras]'); if (b1) b1.onclick = () => { calib.i--; delete calib.puntos[PASOS[calib.i].k]; pintarGuia(); api.redibujar(); };
            ui.guia.querySelector('[data-g=cancelar]').onclick = () => { calib = null; pintarGuia(); pintarPanel(); api.redibujar(); };
        }
        function terminarCalibracion() {
            const previo = calib.previo;
            mapa = { v: 1, puntos: calib.puntos, ajustes: {} };
            calib = null; piezas = generarPiezas(mapa);
            empezarRevision(previo);   // antes de guardar, el doctor ve las 32 piezas y puede corregir los puntos
        }
        async function guardarMapa(silencioso) {
            if (!estudio || !mapa) return;
            estudio.Mapa_JSON = JSON.stringify(mapa);
            if (estudio.legado) return;
            try {
                await window.api.put(`/imagenes/${estudio.ID_Imagen}/mapa`, { mapa });
                if (!silencioso && window.Swal) Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Piezas ubicadas en la radiografía', text: 'Toque cualquier pieza para marcar su hallazgo.', timer: 2600, showConfirmButton: false });
            } catch (e) { if (window.Swal) Swal.fire('No se pudo guardar el mapa', e.message || '', 'error'); }
        }

        // ---------- paleta de hallazgos ----------
        function cerrarPaleta() { const p = document.getElementById('mrx-pal'); if (p) p.remove(); sel = null; }
        function abrirPaleta(n, cara) {
            cerrarPaleta();
            const l = lienzoEl(); if (!l || !piezas[n]) return;
            sel = n; enlazar3D(n, true);
            if (window.mostrarCardDiente) window.mostrarCardDiente(n);
            const q = piezas[n], c = esquinas(q).map(k => api.aPantalla(k[0], k[1])), d = api.dpr();
            const est = estadoPieza(n);
            const pal = document.createElement('div'); pal.id = 'mrx-pal'; pal.className = 'mrx-pal';
            const opcion = PALETA.find(x => x.e === cara);
            pal.innerHTML = `<div class="tit">Pieza ${n}</div><div class="sub">${esc(nombrePieza(n))}</div>
                ${est ? `<div class="actual" style="border-left:3px solid ${est.c}">Actual: <b>${esc(est.t)}</b></div>` : ''}
                ${opcion ? `<div class="sub" style="margin-top:0">${esc(opcion.t)}: ¿en qué cara?</div><div class="caras">
                    ${carasPieza(n).map(([v, t]) => `<button data-cara="${v}">${t}</button>`).join('')}</div>`
                    : `<div class="grid">${PALETA.map(p => `<button data-e="${p.e}"><i class="pt" style="background:${p.c}"></i>${p.t}</button>`).join('')}</div>`}
                <div class="pie"><button data-p="volver">${opcion ? '← Volver' : ''}</button><button data-p="cerrar">Cerrar ✕</button></div>`;
            l.appendChild(pal);
            // posición: a la derecha de la pieza (o a la izquierda si no entra)
            const W = l.clientWidth, H = l.clientHeight, xr = Math.max(...c.map(k => k[0])) / d, xl = Math.min(...c.map(k => k[0])) / d, ym = Math.min(...c.map(k => k[1])) / d;
            let x = xr + 12; if (x + 260 > W) x = Math.max(8, xl - 262);
            pal.style.left = x + 'px'; pal.style.top = Math.max(8, Math.min(H - pal.offsetHeight - 8, ym)) + 'px';
            pal.querySelectorAll('[data-e]').forEach(b => b.onclick = () => {
                const p = PALETA.find(x => x.e === b.dataset.e);
                if (p.cara === 'elegir') abrirPaleta(n, p.e); else guardarHallazgo(n, p, p.cara);
            });
            pal.querySelectorAll('[data-cara]').forEach(b => b.onclick = () => guardarHallazgo(n, opcion, [b.dataset.cara]));
            pal.querySelector('[data-p=cerrar]').onclick = () => { cerrarPaleta(); api.redibujar(); };
            const v = pal.querySelector('[data-p=volver]'); if (opcion) v.onclick = () => abrirPaleta(n); else v.style.visibility = 'hidden';
            api.redibujar();
        }
        // Caras con el mismo criterio visual del odontograma 2D (cuadrantes 1 y 4: el lado mesial queda a la derecha)
        function carasPieza(n) {
            const q = Math.floor(n / 10), sup = q === 1 || q === 2, mesialDer = q === 1 || q === 4;
            return [['Centro', 'Oclusal / incisal'], ['Superior', 'Vestibular'], ['Inferior', sup ? 'Palatina' : 'Lingual'],
                [mesialDer ? 'Derecha' : 'Izquierda', 'Mesial'], [mesialDer ? 'Izquierda' : 'Derecha', 'Distal']];
        }
        async function guardarHallazgo(n, p, caras) {
            const ses = (() => { try { return JSON.parse(localStorage.getItem('usuario_sesion') || '{}'); } catch (_) { return {}; } })();
            const obs = estudio && !estudio.legado ? `Marcado sobre RX #${estudio.ID_Imagen}${estudio.Fecha_Estudio ? ' del ' + estudio.Fecha_Estudio : ''}` : 'Marcado sobre RX';
            const hallazgos = caras.map(cara => ({
                id_paciente: parseInt(idPaciente, 10), numero_diente: parseInt(n, 10), cara_diente: cara, estado: p.e,
                tipo_registro: INICIALES.includes(p.e) ? 'Inicial' : 'Evolucion', id_usuario: ses.ID_Usuario || 1, observaciones: obs
            }));
            try {
                const r = await window.api.post('/odontograma/guardar', { hallazgos });
                if (!r || r.status !== 'Success') throw new Error((r && r.message) || 'No se pudo guardar');
                cerrarPaleta();
                await refrescarOdontograma();
                if (window.Swal) Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `Pieza ${n}: ${p.t}`, text: 'Guardado en el odontograma 2D y 3D', timer: 1800, showConfirmButton: false });
                sel = n; hover = n; api.redibujar(); if (window.mostrarCardDiente) window.mostrarCardDiente(n);
            } catch (e) { if (window.Swal) Swal.fire('No se pudo guardar el hallazgo', e.message || '', 'error'); }
        }
        // Recarga los hallazgos y repinta el 2D y el 3D sin rearmar la pantalla (el panel RX queda como está)
        async function refrescarOdontograma() {
            const M = window.odontogramaModule;
            try {
                const res = await window.api.get(`/odontograma/${idPaciente}`);
                if (!res || res.status !== 'Success') return;
                // Sin rearmar el 2D: se vuelven a aplicar los hallazgos guardados encima. Así no se pierde lo que el
                // doctor haya marcado en el 2D y todavía no guardó.
                if (M) M.pintarHallazgos(res.hallazgos);
                if (window.visor3D && window.visor3D.repintar) window.visor3D.repintar();
                else if (typeof window.initVisor3D === 'function') window.initVisor3D();
            } catch (e) { console.warn('[mapa-rx] refresco:', e); }
        }
        function planSugerido() {
            const M = window.odontogramaModule;
            if (!M || !M.exportarAPlanTratamiento) return;
            M.exportarAPlanTratamiento().then(() => { const s = document.getElementById('odo-sugerencias'); if (s && s.style.display !== 'none') s.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        }

        // ---------- servicios hacia afuera ----------
        yo._enfocar = (n) => {
            if (!piezas || !piezas[n] || !api) return false;
            const q = piezas[n]; sel = n; hover = n;
            const c = esquinas(q), cx = c.reduce((s, k) => s + k[0], 0) / 4, cy = c.reduce((s, k) => s + k[1], 0) / 4;
            api.enfocar(cx, cy, q.L * 2.6);
            return true;
        };
        yo._marcar = (n) => { if (!piezas || !api) return; if (n !== hover) { hover = n; api.redibujar(); } };
        yo._recorte = (n) => {
            if (!piezas || !piezas[n] || !api || !api.lienzo()) return null;
            const q = piezas[n], c = esquinas(q), img = api.imagen();
            const pad = q.w * 0.6;
            let x0 = Math.min(...c.map(k => k[0])) - pad, x1 = Math.max(...c.map(k => k[0])) + pad, y0 = Math.min(...c.map(k => k[1])) - pad * 0.5, y1 = Math.max(...c.map(k => k[1])) + pad * 0.5;
            x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(img.w, x1); y1 = Math.min(img.h, y1);
            if (x1 - x0 < 4 || y1 - y0 < 4) return null;
            const k = 220 / (y1 - y0), cv = document.createElement('canvas'); cv.width = Math.round((x1 - x0) * k); cv.height = 220;
            cv.getContext('2d').drawImage(api.lienzo(), x0, y0, x1 - x0, y1 - y0, 0, 0, cv.width, cv.height);
            return { url: cv.toDataURL('image/jpeg', 0.85), fecha: estudio && (estudio.Fecha_Estudio || String(estudio.Fecha_Registro || '').slice(0, 10)), proy: estudio && estudio.Proyeccion };
        };
        yo._paciente = idPaciente;
        yo._revision = () => revision;
        yo._api = () => api; yo._mapa = () => mapa; yo._piezas = () => piezas; yo._estudio = () => estudio;
        activo = yo;
        return yo;
    }

    // Evidencia en la ficha de la pieza: recorte de la radiografía calibrada
    function ponerEvidencia(n) {
        const card = document.getElementById('odo-card'); if (!card) return;
        let box = document.getElementById('odo-evid-rx');
        const a = vigente(), r = a ? a._recorte(String(n)) : null;
        if (!r) { if (box) box.remove(); return; }
        if (!box) { box = document.createElement('div'); box.id = 'odo-evid-rx'; const h = document.getElementById('odo-historial'); (h ? h.parentElement : card).insertBefore(box, h || null); }
        box.innerHTML = `<img src="${r.url}" alt="RX pieza ${esc(n)}"><div><b><i class="fas fa-x-ray"></i> Pieza ${esc(n)} en la radiografía</b><br>${esc(r.proy || 'RX')}${r.fecha ? ' del ' + esc(r.fecha) : ''}<br><span class="nota">Evidencia para explicar el hallazgo al paciente.</span></div>`;
    }

    // Enganche con la ficha de la pieza del odontograma (2D y 3D llaman a mostrarCardDiente)
    if (typeof window.mostrarCardDiente === 'function' && !window.mostrarCardDiente._mrx) {
        const original = window.mostrarCardDiente;
        window.mostrarCardDiente = function (id) {
            const r = original.apply(this, arguments);
            try { if (window.ametraMapaRX && window.ametraMapaRX._alMostrar) window.ametraMapaRX._alMostrar(id); } catch (_) { }
            return r;
        };
        window.mostrarCardDiente._mrx = true;
    }

    // Solo vale la instancia del paciente que está abierto: si el panel RX quedó oculto al cambiar de paciente,
    // la instancia anterior NO se usa (evita mostrar la radiografía de otro paciente).
    function vigente() {
        if (!activo) return null;
        const actual = window.router && window.router.currentPatientId;
        const caja = document.getElementById('odo-rx');
        if (actual != null && String(actual) !== String(activo._paciente)) return null;
        if (!caja || !caja.isConnected || !caja.contains(document.querySelector('.mrx-panel'))) return null;
        return activo;
    }

    window.ametraMapaRX = {
        capa,
        enfocarPieza: (n) => { const a = vigente(); return a ? a._enfocar(String(n)) : false; },
        // v4.10.0 Etapa B (js/paciente-3d.js): recorte de la RX de una pieza y datos de la calibración actual
        recorte: (n) => { const a = vigente(); return a ? a._recorte(String(n)) : null; },
        calibrado: () => { const a = vigente(); return !!(a && a._piezas() && a._api()); },
        datos: () => { const a = vigente(); return a && a._piezas() ? { piezas: a._piezas(), api: a._api(), estudio: a._estudio() } : null; },
        estadoPieza,
        _geometria: { generarPiezas, esquinas, centros, proponer: proponerCalibracion },
        _activo: () => activo,
        _alMostrar: (id) => { if (vigente()) activo._marcar(String(id)); ponerEvidencia(id); }
    };
})();

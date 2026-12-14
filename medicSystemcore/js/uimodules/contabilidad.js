// ==========================================================
// AMETRA-OS — CONTABILIDAD (pantalla de escritorio). API: /api/contabilidad · portada de AMETRA Advanced (2026-12-14)
// Pestañas: Resumen y conciliación · Libro diario · Mayor · Comprobación · Resultados por área · Balance general ·
//           Plan de cuentas · Cuentas automáticas · Periodos. Todo se imprime y se exporta a Excel (CSV) para el contador.
// La contabilidad se genera sola desde la operación (cobros, gastos, kárdex, arqueos); nada se borra.
// ==========================================================
window.contabilidadModule = (function () {
    'use strict';
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $m = n => (Number(n || 0) < 0 ? '−$' : '$') + Math.abs(Number(n || 0)).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const primeroMes = () => hoyISO().slice(0, 8) + '01';
    const fmtF = f => f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';
    const api = window.api;
    const toast = (t, i) => Swal.fire({ toast: true, position: 'top-end', timer: 2600, showConfirmButton: false, icon: i || 'success', title: t });
    const fallo = e => Swal.fire('No se pudo completar', (e && (e.message || e.mensaje)) || 'Error de comunicación', 'error');
    const pedir = async (fn) => { try { return await fn(); } catch (e) { fallo(e); return null; } };
    const ORIGEN = { PAGO: 'Cobro', GASTO: 'Ingreso/gasto', INVENTARIO: 'Costo kárdex', CIERRE_CAJA: 'Arqueo', MANUAL: 'Manual', REVERSO: 'Reverso', APERTURA: 'Apertura' };
    const AREA = { FARMACIA: 'Farmacia', HOSPITALIZACION: 'Hospitalización', EMERGENCIA: 'Emergencia', ODONTOLOGIA: 'Odontología', MEDICINA: 'Medicina general',
        OBSTETRICIA: 'Obstetricia', OFTALMOLOGIA: 'Oftalmología', TRAUMATOLOGIA: 'Traumatología', LABORATORIO: 'Laboratorio', IMAGEN: 'Imagen', QUIROFANO: 'Quirófano', GENERAL: 'Administración / general' };
    let tab = 'resumen', desde = primeroMes(), hasta = hoyISO(), planCache = null, estado = null, ultimo = null;

    const CSS = `<style id="cta-css">
        #cta-raiz{padding:22px;background:#f8fafc;min-height:100vh;font-family:'Inter',sans-serif;color:#1e293b}
        #cta-raiz .am-titulo{font-size:1.35rem;font-weight:800;margin:0;display:flex;align-items:center;gap:10px}.am-subtitulo{font-size:12.5px;color:#64748b;margin:4px 0 0}
        #cta-raiz .am-card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 2px 10px rgba(0,0,0,.03);margin-bottom:14px}
        #cta-raiz .am-card-cab{padding:12px 16px;border-bottom:1px solid #e2e8f0;font-weight:700;font-size:14px;display:flex;align-items:center;gap:8px}
        #cta-raiz .am-card-cab{justify-content:space-between}#cta-raiz .am-card-cab h2{font-size:14px;margin:0;display:flex;align-items:center;gap:8px}
        #cta-raiz .am-card-cuerpo{padding:14px 16px}
        .am-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border-radius:10px;border:1px solid #e2e8f0;background:#f1f5f9;color:#334155;font-weight:650;font-size:12.5px;cursor:pointer}
        .am-btn:hover{background:#e2e8f0}.am-btn-primario{background:#4f46e5;border-color:#4f46e5;color:#fff}.am-btn-primario:hover{background:#4338ca}
        .am-input{height:34px;border:1px solid #e2e8f0;border-radius:8px;padding:0 10px;font-size:13px;color:#334155;background:#fff;outline:none}
        .am-seg{display:inline-flex;flex-wrap:wrap;gap:2px;background:#e2e8f0;padding:3px;border-radius:12px}
        .am-seg button{border:0;background:transparent;padding:7px 11px;border-radius:9px;font-size:12px;font-weight:650;color:#475569;cursor:pointer}.am-seg button.on{background:#fff;color:#4f46e5;box-shadow:0 1px 4px rgba(0,0,0,.08)}
        .am-aviso{padding:10px 12px;border-radius:10px;background:#EFF6FF;color:#1E40AF;font-size:12.5px;margin-bottom:10px}.am-aviso-alerta{background:#FEF3C7;color:#92400E}
        .cta-t{width:100%;border-collapse:collapse;font-size:12.5px}.cta-t th,.cta-t td{padding:6px 8px;border-bottom:1px solid var(--am-borde,#E2E8F0);text-align:left;vertical-align:top}
        .cta-t th{font-size:10.5px;text-transform:uppercase;color:#94A3B8;letter-spacing:.05em;position:sticky;top:0;background:var(--am-vidrio-fuerte,#fff);z-index:1}
        .cta-t tr.clic{cursor:pointer}.cta-t tr.clic:hover{background:rgba(37,99,235,.06)}.n{text-align:right!important;font-variant-numeric:tabular-nums;white-space:nowrap}
        .cta-t tr.tot td{font-weight:700;border-top:2px solid #CBD5E1}.cta-t tr.grp td{font-weight:650;background:rgba(148,163,184,.08)}
        .cta-t tr.anul td{color:#94A3B8;text-decoration:line-through}.cta-sc{max-height:calc(100vh - 300px);overflow:auto}
        .cta-tag{display:inline-block;padding:1px 7px;border-radius:9px;font-size:10.5px;font-weight:600}
        .cta-ok{background:#DCFCE7;color:#15803D}.cta-mal{background:#FEE2E2;color:#B91C1C}.cta-warn{background:#FEF3C7;color:#B45309}.cta-gris{background:#F1F5F9;color:#475569}.cta-azul{background:#DBEAFE;color:#1D4ED8}
        .cta-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}.cta-bar .am-input{height:34px;width:auto}
        .cta-mini{font-size:11.5px;color:#64748B}.cta-conc{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px}
        .cta-conc>div{border:1px solid var(--am-borde,#E2E8F0);border-radius:12px;padding:10px 12px;background:var(--am-vidrio,#fff)}
        .cta-conc b{font-size:18px;display:block;font-variant-numeric:tabular-nums}.cta-form{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:left}
        .cta-form label{font-size:11.5px;font-weight:600;color:#475569;display:flex;flex-direction:column;gap:3px}.cta-form .c2{grid-column:span 2}.cta-form .c4{grid-column:span 4}
        .cta-lin td{padding:3px 4px}.cta-lin select,.cta-lin input{height:30px;width:100%}
    </style>`;

    async function init() {
        const raiz = document.getElementById('cta-raiz'); if (!raiz) return;
        if (!document.getElementById('cta-css')) document.head.insertAdjacentHTML('beforeend', CSS);
        const T = [['resumen', 'Resumen'], ['diario', 'Libro diario'], ['mayor', 'Mayor'], ['comprobacion', 'Comprobación'], ['resultados', 'Resultados'], ['balance', 'Balance'], ['plan', 'Plan de cuentas'], ['mapeo', 'Cuentas automáticas'], ['periodos', 'Periodos'], ['compras', 'Compras SRI'], ['ats', 'ATS']];
        raiz.innerHTML = `<div class="am-cabecera" style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:12px">
            <div><h1 class="am-titulo"><i class="fas fa-scale-balanced"></i> Contabilidad</h1>
            <p class="am-subtitulo">Partida doble generada desde la operación: cobros, gastos, kárdex de inventario y arqueos. Nada se borra: se anula o se revierte.</p></div>
            <div class="am-seg" id="cta-tabs">${T.map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div></div>
            <div id="cta-cuerpo"></div>`;
        raiz.querySelector('#cta-tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) irA(b.dataset.tab); };
        irA(tab);
    }
    function irA(t) {
        tab = t;
        document.querySelectorAll('#cta-tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
        cuerpo().innerHTML = '<div class="am-card"><div class="am-card-cuerpo" style="padding:30px;text-align:center;color:#64748B"><i class="fas fa-spinner fa-spin"></i> Poniendo la contabilidad al día…</div></div>';
        ({ resumen: verResumen, diario: verDiario, mayor: verMayor, comprobacion: verComprobacion, resultados: verResultados, balance: verBalance, plan: verPlan, mapeo: verMapeo, periodos: verPeriodos, compras: verCompras, ats: verAts })[t]();
    }
    const cuerpo = () => document.getElementById('cta-cuerpo');

    // ---------------- Compras con sustento tributario y ATS del SRI (A46) ----------------
    let atsA = new Date().getFullYear(), atsM = new Date().getMonth() + 1, atsCat = null;
    const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    const err2 = r => !r || r.status === 'Error';
    const barraMes = extra => `<div class="cta-bar"><label class="cta-mini">Año <input type="number" class="am-input" id="ats-a" value="${atsA}" style="width:90px"></label>
        <label class="cta-mini">Mes <select class="am-input" id="ats-m">${MESES.map((m, i) => `<option value="${i + 1}" ${i + 1 === atsM ? 'selected' : ''}>${m}</option>`).join('')}</select></label>${extra || ''}</div>`;
    const enlazarMes = rec => { document.getElementById('ats-a').onchange = e => { atsA = +e.target.value; rec(); }; document.getElementById('ats-m').onchange = e => { atsM = +e.target.value; rec(); }; };
    async function catAts() { if (!atsCat) { const r = await api.get('/ats/catalogos'); if (!err2(r)) atsCat = r; } return atsCat; }
    async function verCompras() {
        const c = await catAts(); if (!c) { cuerpo().innerHTML = tarjeta('Compras SRI', '<p>Sin permiso o sin conexión.</p>'); return; }
        const [l, cand] = await Promise.all([api.get(`/ats/compras?anio=${atsA}&mes=${atsM}`), api.get(`/ats/candidatos?anio=${atsA}&mes=${atsM}`)]);
        if (err2(l)) return fallo(l);
        const vig = l.compras.filter(x => x.Estado === 'REGISTRADA'), tot = k => vig.reduce((s2, x) => s2 + Number(x[k] || 0), 0);
        const pend = err2(cand) ? [] : [...cand.farmacia, ...cand.gastos];
        cuerpo().innerHTML = tarjeta('Compras con sustento tributario', barraMes(`<span style="flex:1"></span><button class="am-btn am-btn-primario" id="cmp-nueva"><i class="fas fa-plus"></i> Registrar compra</button>`)
            + `<div class="cta-mini" style="margin-bottom:8px">${esc(c.nota)}</div><div class="cta-sc"><table class="cta-t"><thead><tr><th>Emisión</th><th>Proveedor</th><th>Comprobante</th><th>Sustento</th><th class="n">Base 0 %</th><th class="n">Base gravada</th><th class="n">IVA</th><th class="n">Total</th><th class="n">Ret. IVA</th><th class="n">Ret. renta</th><th>Estado</th></tr></thead><tbody>
            ${l.compras.map(x => `<tr class="clic ${x.Estado === 'ANULADA' ? 'anul' : ''}" data-id="${x.ID_Compra}"><td>${fmtF(String(x.Fecha_Emision).slice(0, 10))}</td><td>${esc(x.Prov_Nombre)}<div class="cta-mini">${esc(x.Prov_Identificacion)}</div></td><td>${esc(x.Tipo_Comprobante)} · ${esc(x.Establecimiento)}-${esc(x.Punto_Emision)}-${esc(x.Secuencial)}</td><td>${esc(x.Cod_Sustento)}</td>
                <td class="n">${$m(x.Base_0)}</td><td class="n">${$m(x.Base_Gravada)}</td><td class="n">${$m(x.Monto_IVA)}</td><td class="n">${$m(x.Total)}</td><td class="n">${$m(x.Ret_IVA)}</td><td class="n">${$m(x.Ret_Renta)}</td><td>${x.Estado === 'ANULADA' ? '<span class="cta-tag cta-mal">Anulada</span>' : '<span class="cta-tag cta-ok">Registrada</span>'}</td></tr>`).join('') || '<tr><td colspan="11" class="cta-mini">Sin compras registradas en el mes.</td></tr>'}
            <tr class="tot"><td colspan="4">Total (registradas)</td><td class="n">${$m(tot('Base_0'))}</td><td class="n">${$m(tot('Base_Gravada'))}</td><td class="n">${$m(tot('Monto_IVA'))}</td><td class="n">${$m(tot('Total'))}</td><td class="n">${$m(tot('Ret_IVA'))}</td><td class="n">${$m(tot('Ret_Renta'))}</td><td></td></tr></tbody></table></div>`)
            + tarjeta('Documentos del mes aún sin registrar como compra', pend.length ? `<table class="cta-t"><thead><tr><th>Origen</th><th>Fecha</th><th>Proveedor / detalle</th><th>Documento</th><th class="n">Total</th><th></th></tr></thead><tbody>${pend.map((x, i) => `<tr><td>Egreso</td><td>${fmtF(String(x.Fecha).slice(0, 10))}</td>
                <td>${esc(x.Prov_Nombre || x.Categoria || '')}<div class="cta-mini">${esc(x.Prov_Identificacion || x.Descripcion || '')}</div></td><td>${esc(x.Documento || '')}</td><td class="n">${$m(x.Total)}</td><td><button class="am-btn" data-cand="${i}">Registrar</button></td></tr>`).join('')}</tbody></table>`
                : '<div class="cta-mini">Todo lo comprado en el mes ya está registrado (o no hay compras).</div>');
        enlazarMes(verCompras);
        document.getElementById('cmp-nueva').onclick = () => formCompra(c, {});
        cuerpo().querySelectorAll('[data-cand]').forEach(b => b.onclick = () => { const x = pend[+b.dataset.cand]; const [e1, e2, sq] = String(x.Documento || '').split('-');
            formCompra(c, { origen: x.Origen, id_origen: x.ID, prov_identificacion: x.Prov_Identificacion || '', prov_nombre: x.Prov_Nombre || '', fecha_emision: String(x.Fecha).slice(0, 10), total: x.Total, monto_iva: x.IVA || 0,
                base_gravada: x.IVA ? Math.round(x.IVA / 0.15 * 100) / 100 : 0, establecimiento: sq ? e1 : '', punto_emision: sq ? e2 : '', secuencial: sq || '', cod_sustento: '01' }); });
        cuerpo().querySelectorAll('tr[data-id]').forEach(t => t.onclick = () => detalleCompra(+t.dataset.id));
    }
    async function formCompra(c, pre) {
        const sel = (id, ops, val) => `<select id="${id}" class="swal2-select" style="margin:0;width:100%">${ops.map(([k, t]) => `<option value="${k}" ${String(k) === String(val) ? 'selected' : ''}>${esc(k + ' · ' + t)}</option>`).join('')}</select>`;
        const inp = (id, val, t, ph) => `<input id="${id}" type="${t || 'text'}" class="swal2-input" style="margin:0;width:100%" value="${esc(val == null ? '' : val)}" placeholder="${esc(ph || '')}" ${t === 'number' ? 'step="0.01"' : ''}>`;
        const lin = i => `<tr><td><select id="rl-i-${i}" class="swal2-select" style="margin:0;width:100%"><option value="">—</option><option>IVA</option><option>RENTA</option></select></td><td><input id="rl-c-${i}" class="swal2-input" style="margin:0" placeholder="código AIR (renta)"></td>
            <td><input id="rl-b-${i}" type="number" step="0.01" class="swal2-input" style="margin:0"></td><td><input id="rl-p-${i}" type="number" step="0.01" class="swal2-input" style="margin:0" placeholder="%"></td><td><input id="rl-v-${i}" type="number" step="0.01" class="swal2-input" style="margin:0"></td></tr>`;
        const r = await Swal.fire({ title: 'Registrar compra', width: 1050, showCancelButton: true, confirmButtonText: 'Registrar', focusConfirm: false,
            html: `<div class="cta-form"><label>RUC / cédula del proveedor${inp('cp-id', pre.prov_identificacion)}</label><label class="c2">Razón social${inp('cp-no', pre.prov_nombre)}</label><label>Parte relacionada${sel('cp-pr', [['NO', 'No'], ['SI', 'Sí']], 'NO')}</label>
                <label class="c2">Sustento tributario${sel('cp-su', c.sustento, pre.cod_sustento || '01')}</label><label class="c2">Tipo de comprobante${sel('cp-tc', c.comprobante, '01')}</label>
                <label>Establecimiento${inp('cp-es', pre.establecimiento, 'text', '001')}</label><label>Punto de emisión${inp('cp-pe', pre.punto_emision, 'text', '001')}</label><label>Secuencial${inp('cp-sq', pre.secuencial)}</label><label>Fecha de emisión${inp('cp-fe', pre.fecha_emision, 'date')}</label>
                <label class="c2">Autorización (10, 37 o 49 dígitos)${inp('cp-au', '')}</label><label>Fecha de registro contable${inp('cp-fr', '', 'date')}</label><label>Forma de pago${sel('cp-fp', c.forma_pago, '20')}</label>
                <label>Base no objeto de IVA${inp('cp-bn', 0, 'number')}</label><label>Base 0 %${inp('cp-b0', pre.base_0 || 0, 'number')}</label><label>Base gravada${inp('cp-bg', pre.base_gravada || 0, 'number')}</label><label>Base exenta${inp('cp-be', 0, 'number')}</label>
                <label>IVA${inp('cp-iv', pre.monto_iva || 0, 'number')}</label><label>ICE${inp('cp-ic', 0, 'number')}</label><label>Total del comprobante${inp('cp-to', pre.total, 'number')}</label><label>Cuadre<b id="cp-cu" style="padding-top:8px">—</b></label>
                <div class="c4" style="font-weight:700;margin-top:6px">Retenciones emitidas (si se retuvo)</div><table class="cta-t cta-lin c4"><thead><tr><th>Impuesto</th><th>Código</th><th>Base</th><th>%</th><th>Valor</th></tr></thead><tbody>${[0, 1, 2].map(lin).join('')}</tbody></table>
                <label>Estab. retención${inp('cp-re', '')}</label><label>Punto retención${inp('cp-rp', '')}</label><label>Secuencial retención${inp('cp-rs', '')}</label><label>Fecha retención${inp('cp-rf', '', 'date')}</label>
                <label class="c4">Autorización de la retención${inp('cp-ra', '')}</label><label class="c4">Observación${inp('cp-ob', '')}</label></div>
                <div class="cta-mini" style="text-align:left;margin-top:6px">Retención de IVA: ${c.ret_iva.join(' %, ')} % sobre el IVA. Retención en la fuente: código y porcentaje tal como constan en su comprobante de retención (cambian por resolución del SRI). Valor = base × porcentaje.</div>`,
            didOpen: () => { const pop = Swal.getPopup(); const cu = () => { const n = id => +(document.getElementById(id).value || 0); const t = n('cp-bn') + n('cp-b0') + n('cp-bg') + n('cp-be') + n('cp-iv') + n('cp-ic'); const d = Math.round((n('cp-to') - t) * 100) / 100;
                document.getElementById('cp-cu').innerHTML = n('cp-to') ? (Math.abs(d) <= 0.01 ? '<span style="color:#15803D">cuadra</span>' : `<span style="color:#B91C1C">difiere ${$m(d)}</span>`) : '—';
                [0, 1, 2].forEach(i => { const b = +document.getElementById('rl-b-' + i).value, p2 = +document.getElementById('rl-p-' + i).value, vv = document.getElementById('rl-v-' + i); if (b && p2 && document.activeElement !== vv) vv.value = (Math.round(b * p2) / 100).toFixed(2); }); };
                pop.addEventListener('input', cu); cu(); },
            preConfirm: async () => {
                const g = id => (document.getElementById(id).value || '').trim();
                const retenciones = [0, 1, 2].map(i => ({ impuesto: g('rl-i-' + i), codigo: g('rl-c-' + i), base: +g('rl-b-' + i), porcentaje: +g('rl-p-' + i), valor: +g('rl-v-' + i) })).filter(x => x.impuesto);
                const x = await api.post('/ats/compras', { origen: pre.origen, id_origen: pre.id_origen, prov_identificacion: g('cp-id'), prov_nombre: g('cp-no'), parte_relacionada: g('cp-pr') === 'SI', cod_sustento: g('cp-su'), tipo_comprobante: g('cp-tc'),
                    establecimiento: g('cp-es'), punto_emision: g('cp-pe'), secuencial: g('cp-sq'), autorizacion: g('cp-au'), fecha_emision: g('cp-fe'), fecha_registro: g('cp-fr') || null, forma_pago: g('cp-fp'),
                    base_no_objeto: +g('cp-bn'), base_0: +g('cp-b0'), base_gravada: +g('cp-bg'), base_exenta: +g('cp-be'), monto_iva: +g('cp-iv'), monto_ice: +g('cp-ic'), total: +g('cp-to'), retenciones,
                    ret_establecimiento: g('cp-re'), ret_punto_emision: g('cp-rp'), ret_secuencial: g('cp-rs'), ret_fecha: g('cp-rf'), ret_autorizacion: g('cp-ra'), observacion: g('cp-ob') });
                if (err2(x)) { Swal.showValidationMessage(esc(x.message)); return false; } return x; } });
        if (r.isConfirmed) { toast('Compra registrada'); verCompras(); }
    }
    async function detalleCompra(id) {
        const r = await api.get('/ats/compras/' + id); if (err2(r)) return fallo(r);
        const x = r.compra || r, rl = r.retenciones || x.retenciones || [];
        const q = await Swal.fire({ title: `${esc(x.Prov_Nombre)}`, width: 760, showCancelButton: true, cancelButtonText: 'Cerrar', showConfirmButton: x.Estado === 'REGISTRADA', confirmButtonText: 'Anular', confirmButtonColor: '#B91C1C',
            html: `<table class="cta-t" style="text-align:left"><tr><td>Comprobante</td><td>${esc(x.Tipo_Comprobante)} · ${esc(x.Establecimiento)}-${esc(x.Punto_Emision)}-${esc(x.Secuencial)} · aut. ${esc(x.Autorizacion)}</td></tr>
                <tr><td>Emisión / registro</td><td>${fmtF(String(x.Fecha_Emision).slice(0, 10))} / ${fmtF(String(x.Fecha_Registro_Contable).slice(0, 10))}</td></tr><tr><td>Sustento</td><td>${esc(x.Cod_Sustento)}</td></tr>
                <tr><td>Bases</td><td>no objeto ${$m(x.Base_No_Objeto)} · 0 % ${$m(x.Base_0)} · gravada ${$m(x.Base_Gravada)} · exenta ${$m(x.Base_Exenta)} · IVA ${$m(x.Monto_IVA)} · ICE ${$m(x.Monto_ICE)} · <b>total ${$m(x.Total)}</b></td></tr>
                <tr><td>Retenciones</td><td>${rl.map(y => `${esc(y.Impuesto)} ${esc(y.Codigo || '')} ${y.Porcentaje} % de ${$m(y.Base)} = <b>${$m(y.Valor)}</b>`).join('<br>') || 'Ninguna'}${x.Ret_Secuencial ? `<div class="cta-mini">Comprobante ${esc(x.Ret_Establecimiento)}-${esc(x.Ret_Punto_Emision)}-${esc(x.Ret_Secuencial)} · ${fmtF(String(x.Ret_Fecha || '').slice(0, 10))}</div>` : ''}</td></tr>
                ${x.Estado === 'ANULADA' ? `<tr><td>Anulada</td><td>${esc(x.Motivo_Anulacion || '')}</td></tr>` : ''}</table>` });
        if (!q.isConfirmed) return;
        const m = await Swal.fire({ title: 'Anular la compra', input: 'textarea', inputLabel: 'Motivo (mínimo 10 caracteres)', showCancelButton: true, confirmButtonText: 'Anular',
            preConfirm: async t => { const g = await api.post(`/ats/compras/${id}/anular`, { motivo: t }); if (err2(g)) { Swal.showValidationMessage(esc(g.message)); return false; } return g; } });
        if (m.isConfirmed) { toast('Compra anulada'); verCompras(); }
    }
    async function verAts() {
        const [v, h] = await Promise.all([api.get(`/ats/${atsA}/${atsM}/vista`), api.get('/ats/historial')]);
        if (err2(v)) { cuerpo().innerHTML = tarjeta('Anexo Transaccional Simplificado (ATS)', barraMes() + `<div class="cta-tag cta-mal">${esc(v && v.message)}</div>`); enlazarMes(verAts); return; }
        const tv = v.ventas.reduce((s2, x) => s2 + x.baseImpGrav + x.baseImponible0 + x.baseNoGraIva, 0);
        cuerpo().innerHTML = tarjeta('Anexo Transaccional Simplificado (ATS)', barraMes(`<label class="cta-mini" style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="ats-ve"> Detallar ventas electrónicas (por defecto el SRI ya las tiene)</label><span style="flex:1"></span>
                <button class="am-btn am-btn-primario" id="ats-gen"><i class="fas fa-file-zipper"></i> Generar XML y ZIP</button>`)
            + `<div class="cta-conc"><div>RUC<b>${esc(v.ruc || '—')}</b><span class="cta-mini">${esc(v.razon_social || '')}</span></div><div>Compras del mes<b>${v.compras.length}</b></div><div>Facturas autorizadas<b>${v.facturas}</b></div><div>Ventas (bases)<b>${$m(tv)}</b></div></div>
            ${(v.avisos || []).map(a => `<div class="cta-tag cta-warn" style="display:block;margin-top:6px;padding:6px 10px">${esc(a)}</div>`).join('')}
            <h3 style="font-size:13px;margin:12px 0 4px">Compras</h3><table class="cta-t"><thead><tr><th>Proveedor</th><th>Comprobante</th><th>Fecha</th><th class="n">IVA</th><th class="n">Total</th><th>Retenciones</th></tr></thead><tbody>${v.compras.map(x => `<tr><td>${esc(x.proveedor)}<div class="cta-mini">${esc(x.identificacion)}</div></td><td>${esc(x.comprobante)}</td><td>${esc(x.fecha)}</td><td class="n">${$m(x.iva)}</td><td class="n">${$m(x.total)}</td><td>${x.retenciones}</td></tr>`).join('') || '<tr><td colspan="6" class="cta-mini">Sin compras: regístrelas en la pestaña Compras SRI.</td></tr>'}</tbody></table>
            <h3 style="font-size:13px;margin:12px 0 4px">Ventas por cliente</h3><table class="cta-t"><thead><tr><th>Cliente</th><th>Comprobantes</th><th class="n">Base 0 %</th><th class="n">Base gravada</th><th class="n">IVA</th></tr></thead><tbody>${v.ventas.map(x => `<tr><td>${esc(x.nombre || '')}<div class="cta-mini">${esc(x.identificacion)}</div></td><td>${x.numeroComprobantes}</td><td class="n">${$m(x.baseImponible0)}</td><td class="n">${$m(x.baseImpGrav)}</td><td class="n">${$m(x.montoIva)}</td></tr>`).join('') || '<tr><td colspan="5" class="cta-mini">Sin facturas autorizadas en el mes.</td></tr>'}</tbody></table>`)
            + tarjeta('Generaciones anteriores', err2(h) || !h.generaciones.length ? '<div class="cta-mini">Aún no se ha generado ningún ATS.</div>' : `<table class="cta-t"><thead><tr><th>Periodo</th><th>Generado</th><th>Por</th><th>Compras</th><th>Ventas</th><th class="n">Total ventas</th><th>Huella</th></tr></thead><tbody>${h.generaciones.map(g => `<tr><td>${MESES[g.Mes - 1]} ${g.Anio}</td><td>${new Date(g.Fecha_Registro).toLocaleString('es-EC')}</td><td>${esc(g.Usuario || '')}</td><td>${g.Compras}</td><td>${g.Ventas}</td><td class="n">${$m(g.Total_Ventas)}</td><td class="cta-mini">${esc(String(g.Huella).slice(0, 16))}…</td></tr>`).join('')}</tbody></table>`);
        enlazarMes(verAts);
        document.getElementById('ats-gen').onclick = async () => {
            const g = await api.post(`/ats/${atsA}/${atsM}/generar`, { incluir_ventas_electronicas: document.getElementById('ats-ve').checked }); if (err2(g)) return fallo(g);
            const bajar = (blob, nombre) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
            const zip = Uint8Array.from(atob(g.zip_base64), ch => ch.charCodeAt(0));
            const q = await Swal.fire({ icon: 'success', title: `ATS ${MESES[atsM - 1]} ${atsA}`, html: `${g.compras} compra(s) · ${g.facturas} factura(s)<br><span class="cta-mini">Huella ${esc(g.huella.slice(0, 24))}…</span>${(g.avisos || []).map(a => `<div class="cta-tag cta-warn" style="display:block;margin-top:6px">${esc(a)}</div>`).join('')}<div class="cta-mini" style="margin-top:8px">Cárguelo en el DIMM / Anexos del SRI. Valide primero el XML con el validador del SRI.</div>`,
                showDenyButton: true, confirmButtonText: 'Descargar ZIP', denyButtonText: 'Descargar XML', showCancelButton: true, cancelButtonText: 'Cerrar' });
            if (q.isConfirmed) bajar(new Blob([zip], { type: 'application/zip' }), g.nombre.replace(/\.xml$/i, '') + '.zip');
            if (q.isDenied) bajar(new Blob([g.xml], { type: 'application/xml' }), g.nombre.replace(/\.xml$/i, '') + '.xml');
            verAts();
        };
    }
    const tarjeta = (titulo, html, acciones) => `<div class="am-card" style="margin-bottom:12px"><div class="am-card-cab"><h2>${titulo}</h2>${acciones || ''}</div><div class="am-card-cuerpo">${html}</div></div>`;
    const barraRango = (extra) => `<div class="cta-bar"><label class="cta-mini">Desde <input type="date" class="am-input" id="cta-d" value="${desde}"></label>
        <label class="cta-mini">Hasta <input type="date" class="am-input" id="cta-h" value="${hasta}"></label>
        <button class="am-btn" data-r="mes">Este mes</button><button class="am-btn" data-r="mesant">Mes anterior</button><button class="am-btn" data-r="anio">Este año</button>
        ${extra || ''}<span style="flex:1"></span><button class="am-btn" id="cta-imp"><i class="fas fa-print"></i> Imprimir</button><button class="am-btn" id="cta-csv"><i class="fas fa-file-excel"></i> Excel</button></div>`;
    function enlazarRango(recargar) {
        const d = document.getElementById('cta-d'), h = document.getElementById('cta-h');
        d.onchange = () => { desde = d.value; recargar(); }; h.onchange = () => { hasta = h.value; recargar(); };
        cuerpo().querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
            const x = new Date();
            if (b.dataset.r === 'mes') { desde = primeroMes(); hasta = hoyISO(); }
            if (b.dataset.r === 'anio') { desde = `${x.getFullYear()}-01-01`; hasta = hoyISO(); }
            if (b.dataset.r === 'mesant') { const a = new Date(x.getFullYear(), x.getMonth() - 1, 1), z = new Date(x.getFullYear(), x.getMonth(), 0); const f = v => `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`; desde = f(a); hasta = f(z); }
            recargar();
        });
    }
    function enlazarSalidas(titulo, tablaId, csvFilas) {
        const imp = document.getElementById('cta-imp'), csv = document.getElementById('cta-csv');
        if (imp) imp.onclick = () => imprimir(titulo, document.getElementById(tablaId).outerHTML);
        if (csv) csv.onclick = () => descargarCSV(titulo, csvFilas());
    }
    function imprimir(titulo, html) {
        const w = window.open('', '_blank'); if (!w) return;
        const cli = (estado && estado.clinica) || '';
        w.document.write(`<html><head><title>${esc(titulo)}</title><style>body{font-family:Segoe UI,Arial;font-size:10.5px;margin:18px}h2{margin:0 0 2px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ddd;padding:3px 6px;text-align:left;vertical-align:top}th{font-size:9.5px;text-transform:uppercase;color:#555}.n{text-align:right;white-space:nowrap}tr.tot td{font-weight:700;border-top:2px solid #333}tr.grp td{font-weight:700;background:#f3f4f6}tr.anul td{color:#999;text-decoration:line-through}button,.no-imp{display:none}.cta-tag{font-size:9px}.firmas{display:flex;gap:60px;margin-top:50px}.firmas div{border-top:1px solid #333;padding-top:4px;width:200px;text-align:center}</style></head>
            <body><h2>${esc(titulo)}</h2><div style="color:#666">${esc(cli)} · ${fmtF(desde)} – ${fmtF(hasta)} · Impreso ${new Date().toLocaleString('es-EC')} · AMETRA Advanced</div><br>${html}
            <div class="firmas"><div>Contador(a)</div><div>Representante legal</div></div></body></html>`);
        w.document.close(); setTimeout(() => { try { w.print(); } catch (_) { } }, 300);
    }
    function descargarCSV(nombre, filas) {
        const csv = '﻿' + filas.map(f => f.map(v => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(';')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = `${nombre.replace(/[^\w\-áéíóúñ ]+/gi, '').replace(/\s+/g, '_')}_${desde}_${hasta}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    const num2 = n => Number(n || 0).toFixed(2).replace('.', ',');
    async function plan(forzar) { if (!planCache || forzar) { const r = await pedir(() => api.get('/contabilidad/plan')); planCache = r ? r.cuentas : []; } return planCache; }
    const opcionesCuentas = (cuentas, sel, soloMov = true) => cuentas.filter(c => (!soloMov || c.EsMovimiento) && c.Estado).map(c => `<option value="${c.CuentaID}" ${c.CuentaID === sel ? 'selected' : ''}>${esc(c.Codigo)} · ${esc(c.Nombre)}</option>`).join('');
    const avisoCorrida = c => c && c.errores && c.errores.length ? `<div class="am-aviso am-aviso-alerta" style="margin-bottom:10px"><b>Documentos sin contabilizar (${c.errores.length}):</b><br>${c.errores.slice(0, 8).map(esc).join('<br>')}</div>` : '';

    // ---------------- RESUMEN ----------------
    async function verResumen() {
        const e = await pedir(() => api.get('/contabilidad/estado')); if (!e) return;
        estado = e;
        if (!e.inicio) {
            cuerpo().innerHTML = tarjeta('<i class="fas fa-flag-checkered"></i> Iniciar la contabilidad', `
                <p>La contabilidad se genera sola a partir de la operación de la clínica. Elija la <b>fecha de inicio</b> (normalmente el primer día del mes o del año fiscal):
                desde esa fecha se contabilizan los cobros, los ingresos y gastos, el costo del kárdex de inventario y los arqueos de caja.</p>
                <p class="cta-mini">Se registra un asiento de apertura con el inventario de insumos y materiales valorizado al costo a esa fecha. Los demás saldos iniciales
                (bancos, equipos, préstamos, capital) los ingresa el contador con un asiento manual de apertura.</p>
                <div class="cta-bar"><label class="cta-mini">Fecha de inicio <input type="date" class="am-input" id="cta-ini" value="${primeroMes()}" max="${hoyISO()}"></label>
                <button class="am-btn am-btn-primario" id="cta-ini-b"><i class="fas fa-play"></i> Iniciar contabilidad</button></div>`);
            document.getElementById('cta-ini-b').onclick = async () => {
                const f = document.getElementById('cta-ini').value;
                const ok = await Swal.fire({ icon: 'question', title: 'Iniciar la contabilidad', html: `Desde el <b>${fmtF(f)}</b>. Esta fecha no se puede cambiar después.`, showCancelButton: true, confirmButtonText: 'Iniciar' });
                if (!ok.isConfirmed) return;
                const r = await pedir(() => api.post('/contabilidad/iniciar', { fecha: f })); if (!r) return;
                toast(`Contabilidad iniciada · ${r.corrida ? r.corrida.asientos : 0} asiento(s) generados`); verResumen();
            };
            return;
        }
        const c = e.conciliacion, dif = Math.round((c.inventarioContable - c.inventarioOperativo) * 100) / 100;
        const caja = (t, v, nota, tipo) => `<div><span class="cta-mini">${t}</span><b>${$m(v)}</b>${nota ? `<span class="cta-tag ${tipo || 'cta-gris'}">${nota}</span>` : ''}</div>`;
        cuerpo().innerHTML = avisoCorrida(e.corrida) + tarjeta('<i class="fas fa-gauge"></i> Estado', `
            <div class="cta-bar"><span>Inicio: <b>${fmtF(e.inicio)}</b></span><span>·</span><span>${e.asientos.Asientos} asientos (${e.asientos.Anulados} anulados)</span>
            <span>·</span><span>Último: ${fmtF(e.asientos.Ultimo)}</span><span>·</span><span>Periodos cerrados: ${e.cerrados.length ? e.cerrados.join(', ') : 'ninguno'}</span>
            <span style="flex:1"></span><button class="am-btn" id="cta-hoy"><i class="fas fa-bolt"></i> Contabilizar hasta hoy</button><button class="am-btn" id="cta-rep"><i class="fas fa-rotate"></i> Rehacer desde…</button></div>
            <p class="cta-mini">Automáticamente se contabilizan los días completos (hasta ayer). "Contabilizar hasta hoy" incluye lo de hoy. "Rehacer desde" vuelve a generar los asientos automáticos de periodos abiertos con las cuentas actuales (después de cambiar una cuenta automática o la cuenta de una categoría de gastos).</p>`) +
            tarjeta('<i class="fas fa-scale-balanced"></i> Conciliación con la operación', `<div class="cta-conc">
                ${caja('Inventario según contabilidad', c.inventarioContable)}
                ${caja('Inventario según el módulo Inventario (a costo)', c.inventarioOperativo, dif ? `Diferencia ${$m(dif)}` : 'Cuadra', dif ? 'cta-mal' : 'cta-ok')}
                ${caja('Caja general (efectivo)', c.caja)}${caja('Bancos (transferencias)', c.bancos)}${caja('Tarjetas por acreditar', c.tarjetas)}
                ${caja('Proveedores por pagar', c.proveedores)}${caja('IVA por pagar (ventas − crédito)', c.ivaPorPagar)}
                ${caja('Facturas manuales por cobrar', c.cxc)}${caja('Reposiciones sin documento', c.inventarioPorLiquidar, c.inventarioPorLiquidar ? 'Regularizar con la factura' : '', 'cta-warn')}
                ${caja('Egresos sin cuenta (Otros gastos)', c.gastoGeneral, c.gastosSinCuenta ? `${c.gastosSinCuenta} movimiento(s) de categorías sin cuenta` : '', 'cta-warn')}
            </div>
            <h3 style="font-size:13px;margin:14px 0 6px">Informativo (base de efectivo: aún no son ingreso)</h3><div class="cta-conc">
                ${caja('Saldos de pacientes por cobrar (planes)', c.porCobrarPacientes)}${caja('Por cobrar a convenios / aseguradoras', c.porCobrarConvenios)}
                <div><span class="cta-mini">Alertas de control</span><div style="margin-top:4px;display:flex;flex-direction:column;gap:3px">
                    <span class="cta-tag ${c.cajasSinArqueo ? 'cta-warn' : 'cta-ok'}">${c.cajasSinArqueo} caja(s) cerradas sin arqueo (60 días)</span>
                    <span class="cta-tag ${c.gastosEliminados30d ? 'cta-warn' : 'cta-ok'}">${c.gastosEliminados30d} gasto(s) eliminados (30 días)</span>
                    <span class="cta-tag ${c.movimientosSinCosto ? 'cta-mal' : 'cta-ok'}">${c.movimientosSinCosto} movimiento(s) de kárdex sin costo</span></div></div>
            </div>`);
        document.getElementById('cta-hoy').onclick = async () => { const r = await pedir(() => api.post('/contabilidad/contabilizar', { hasta: hoyISO() })); if (!r) return; toast(`${r.asientos} asiento(s) nuevo(s), ${r.anulados} anulado(s), ${r.revertidos} revertido(s)`, r.errores.length ? 'warning' : 'success'); verResumen(); };
        document.getElementById('cta-rep').onclick = async () => {
            const s = await Swal.fire({ title: 'Rehacer asientos automáticos', html: `<p class="cta-mini">Se anulan (quedan guardados) los asientos automáticos desde la fecha elegida, solo en periodos abiertos, y se vuelven a generar con las cuentas actuales.</p><input type="date" id="rp-d" class="am-input" value="${primeroMes()}">`,
                showCancelButton: true, confirmButtonText: 'Rehacer', preConfirm: () => document.getElementById('rp-d').value });
            if (!s.isConfirmed) return;
            const r = await pedir(() => api.post('/contabilidad/reprocesar', { desde: s.value, hasta: hoyISO() })); if (!r) return;
            toast(`${r.anulados} anulado(s) · ${r.asientos} nuevo(s)`); verResumen();
        };
    }

    // ---------------- LIBRO DIARIO / ASIENTOS ----------------
    async function verDiario() {
        const origen = cuerpo().dataset.origen || '', buscar = cuerpo().dataset.buscar || '';
        const r = await pedir(() => api.get(`/contabilidad/asientos?desde=${desde}&hasta=${hasta}${origen ? '&origen=' + origen : ''}${buscar ? '&buscar=' + encodeURIComponent(buscar) : ''}`)); if (!r) return;
        ultimo = r.items;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-book"></i> Libro diario', barraRango(`<select class="am-input" id="cta-or"><option value="">Todos los orígenes</option>${Object.entries(ORIGEN).map(([k, v]) => `<option value="${k}" ${k === origen ? 'selected' : ''}>${v}</option>`).join('')}</select>
                <input class="am-input" id="cta-bu" placeholder="Buscar glosa o referencia" value="${esc(buscar)}" style="width:200px"><button class="am-btn am-btn-primario" id="cta-nuevo"><i class="fas fa-plus"></i> Asiento manual</button>`) +
            `<div class="cta-sc"><table class="cta-t" id="cta-tabla"><thead><tr><th>N.º</th><th>Fecha</th><th>Origen</th><th>Referencia</th><th>Glosa</th><th class="n">Importe</th><th>Estado</th></tr></thead><tbody>
            ${r.items.map(a => `<tr class="clic ${a.Estado === 'ANULADO' ? 'anul' : ''}" data-id="${a.AsientoID}"><td>${a.Numero}</td><td>${fmtF(a.Fecha)}</td><td><span class="cta-tag cta-gris">${ORIGEN[a.Origen] || a.Origen}</span></td>
                <td>${esc(a.Referencia || '')}</td><td>${esc(a.Glosa)}</td><td class="n">${$m(a.TotalDebe)}</td>
                <td>${a.Estado === 'ANULADO' ? '<span class="cta-tag cta-mal">Anulado</span>' : a.RevertidoPor ? `<span class="cta-tag cta-warn">Revertido (N.º ${a.RevertidoPor})</span>` : '<span class="cta-tag cta-ok">Confirmado</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="cta-mini">Sin asientos en el rango.</td></tr>'}
            </tbody></table></div><p class="cta-mini">Clic en un asiento para ver sus líneas, anularlo (manual, periodo abierto) o revertirlo (periodo cerrado). "Imprimir" saca el libro diario con todas las líneas.</p>`);
        enlazarRango(verDiario);
        document.getElementById('cta-or').onchange = e => { cuerpo().dataset.origen = e.target.value; verDiario(); };
        document.getElementById('cta-bu').onkeydown = e => { if (e.key === 'Enter') { cuerpo().dataset.buscar = e.target.value.trim(); verDiario(); } };
        document.getElementById('cta-nuevo').onclick = asientoManual;
        cuerpo().querySelector('#cta-tabla tbody').onclick = e => { const tr = e.target.closest('[data-id]'); if (tr) verAsiento(+tr.dataset.id); };
        const libro = async () => (await pedir(() => api.get(`/contabilidad/diario?desde=${desde}&hasta=${hasta}`))) || { asientos: [], totales: {} };
        document.getElementById('cta-imp').onclick = async () => {
            const d = await libro();
            imprimir('Libro diario', `<table><thead><tr><th>N.º</th><th>Fecha</th><th>Código</th><th>Cuenta / detalle</th><th class="n">Debe</th><th class="n">Haber</th></tr></thead><tbody>
                ${d.asientos.map(a => `<tr class="grp"><td>${a.Numero}</td><td>${fmtF(a.Fecha)}</td><td colspan="4">${esc(a.Glosa)}</td></tr>` + a.lineas.map(l => `<tr><td></td><td></td><td>${esc(l.Codigo)}</td><td>${l.Haber ? '&nbsp;&nbsp;&nbsp;&nbsp;' : ''}${esc(l.Cuenta)}${l.Detalle ? ` <span style="color:#777">· ${esc(l.Detalle)}</span>` : ''}</td><td class="n">${l.Debe ? $m(l.Debe) : ''}</td><td class="n">${l.Haber ? $m(l.Haber) : ''}</td></tr>`).join('')).join('')}
                <tr class="tot"><td colspan="4">Totales ${d.totales.cuadra ? '(cuadra)' : '(¡NO CUADRA!)'}</td><td class="n">${$m(d.totales.Debe)}</td><td class="n">${$m(d.totales.Haber)}</td></tr></tbody></table>`);
        };
        document.getElementById('cta-csv').onclick = async () => {
            const d = await libro();
            descargarCSV('Libro diario', [['Asiento', 'Fecha', 'Origen', 'Referencia', 'Glosa', 'Código', 'Cuenta', 'Detalle', 'Área', 'Debe', 'Haber']]
                .concat(...d.asientos.map(a => a.lineas.map(l => [a.Numero, a.Fecha, ORIGEN[a.Origen] || a.Origen, a.Referencia, a.Glosa, l.Codigo, l.Cuenta, l.Detalle, AREA[l.Area] || l.Area || '', num2(l.Debe), num2(l.Haber)]))));
        };
    }

    async function verAsiento(id) {
        const r = await pedir(() => api.get('/contabilidad/asiento/' + id)); if (!r) return;
        const a = r.asiento, manual = a.Origen === 'MANUAL' || a.Origen === 'APERTURA';
        if (!estado) estado = await pedir(() => api.get('/contabilidad/estado'));
        const cerrado = !!(estado && estado.cerrados && estado.cerrados.includes(a.Fecha.slice(0, 7)));
        const revertible = a.Estado === 'CONFIRMADO' && !a.RevertidoPor && a.Origen !== 'REVERSO' && (manual || cerrado);
        const s = await Swal.fire({ width: 860, title: `Asiento N.º ${a.Numero}`,
            html: `<div style="text-align:left"><div class="cta-mini">${fmtF(a.Fecha)} · ${ORIGEN[a.Origen] || a.Origen}${a.OrigenID ? ' #' + a.OrigenID : ''} · ${esc(a.TipoDocumento || '')} · registrado por ${esc(a.NombreUsuario || '')} el ${esc(a.Creado)}</div>
                <p style="margin:6px 0"><b>${esc(a.Glosa)}</b>${a.Referencia ? ` <span class="cta-mini">(${esc(a.Referencia)})</span>` : ''}</p>
                ${a.Estado === 'ANULADO' ? `<div class="am-aviso am-aviso-alerta">Anulado por ${esc(a.AnuladoPor)} el ${esc(a.FechaAnulacion)}: ${esc(a.MotivoAnulacion)}</div>` : ''}
                ${a.RevertidoPor ? `<div class="am-aviso">Revertido por el asiento N.º ${a.RevertidoPor}.</div>` : ''}${a.Estado === 'CONFIRMADO' && !manual && !cerrado && a.Origen !== 'REVERSO' ? '<div class="cta-mini" style="margin-bottom:6px">Asiento automático: para corregirlo, corrija o anule el documento de origen; la contabilidad se ajusta sola.</div>' : ''}
                <table class="cta-t"><thead><tr><th>Código</th><th>Cuenta</th><th>Detalle</th><th>Área</th><th class="n">Debe</th><th class="n">Haber</th></tr></thead><tbody>
                ${r.lineas.map(l => `<tr><td>${esc(l.Codigo)}</td><td>${esc(l.CuentaNombre)}</td><td>${esc(l.Glosa || '')}</td><td>${esc(AREA[l.Area] || l.Area || '')}</td><td class="n">${Number(l.Debe) ? $m(l.Debe) : ''}</td><td class="n">${Number(l.Haber) ? $m(l.Haber) : ''}</td></tr>`).join('')}
                <tr class="tot"><td colspan="4">Totales</td><td class="n">${$m(a.TotalDebe)}</td><td class="n">${$m(a.TotalHaber)}</td></tr></tbody></table></div>`,
            showDenyButton: revertible, denyButtonText: '<i class="fas fa-rotate-left"></i> Revertir',
            showCancelButton: a.Estado === 'CONFIRMADO' && manual && !a.RevertidoPor && !cerrado, cancelButtonText: '<i class="fas fa-ban"></i> Anular', confirmButtonText: 'Cerrar' });
        const accion = s.isDenied ? 'revertir' : (s.dismiss === Swal.DismissReason.cancel ? 'anular' : null);
        if (!accion) return;
        const m = await Swal.fire({ title: accion === 'anular' ? 'Anular asiento' : 'Revertir asiento', input: 'text', inputLabel: 'Motivo (queda registrado)', showCancelButton: true,
            inputValidator: v => (!v || v.trim().length < 5) && 'Escriba el motivo (mínimo 5 caracteres)' });
        if (!m.isConfirmed) return;
        const res = await pedir(() => api.post(`/contabilidad/asiento/${id}/${accion}`, { motivo: m.value.trim() })); if (!res) return;
        toast(accion === 'anular' ? 'Asiento anulado' : `Reverso registrado (N.º ${res.numero})`); verDiario();
    }

    async function asientoManual() {
        const cuentas = await plan(), opts = opcionesCuentas(cuentas);
        const fila = () => `<tr><td style="width:46%"><select class="am-input cl-c"><option value="">Cuenta…</option>${opts}</select></td><td><input class="am-input cl-g" placeholder="Detalle"></td>
            <td style="width:13%"><input class="am-input cl-d" type="number" step="0.01" min="0" placeholder="Debe"></td><td style="width:13%"><input class="am-input cl-h" type="number" step="0.01" min="0" placeholder="Haber"></td></tr>`;
        const s = await Swal.fire({ width: 980, title: 'Asiento manual', html: `<div class="cta-form"><label>Fecha<input type="date" id="am-f" class="am-input" value="${hoyISO()}" max="${hoyISO()}"></label>
                <label>Referencia<input id="am-r" class="am-input" placeholder="Doc. de respaldo"></label><label class="c2"><span>Tipo</span><select id="am-t" class="am-input"><option value="">Ajuste / registro manual</option><option value="1">Apertura (saldos iniciales)</option></select></label>
                <label class="c4">Glosa<input id="am-g" class="am-input" placeholder="Descripción del asiento (depreciación del mes, provisión, retenciones, saldos de bancos…)"></label></div>
            <table class="cta-t cta-lin" style="margin-top:10px"><thead><tr><th>Cuenta</th><th>Detalle</th><th class="n">Debe</th><th class="n">Haber</th></tr></thead><tbody id="am-l">${fila()}${fila()}${fila()}</tbody></table>
            <div class="cta-bar" style="margin-top:6px"><button type="button" class="am-btn" id="am-mas">+ Línea</button><span style="flex:1"></span><span id="am-tot" class="cta-mini"></span></div>`,
            showCancelButton: true, confirmButtonText: 'Registrar asiento',
            didOpen: () => {
                const tb = document.getElementById('am-l'), tot = () => { let d = 0, h = 0; tb.querySelectorAll('tr').forEach(t => { d += +t.querySelector('.cl-d').value || 0; h += +t.querySelector('.cl-h').value || 0; }); document.getElementById('am-tot').innerHTML = `Debe <b>${$m(d)}</b> · Haber <b>${$m(h)}</b> ${Math.abs(d - h) < 0.005 && d > 0 ? '<span class="cta-tag cta-ok">Cuadra</span>' : '<span class="cta-tag cta-mal">Descuadrado</span>'}`; };
                tb.oninput = tot; document.getElementById('am-mas').onclick = () => { tb.insertAdjacentHTML('beforeend', fila()); }; tot();
            },
            preConfirm: () => {
                const lineas = [...document.querySelectorAll('#am-l tr')].map(t => ({ cuentaId: t.querySelector('.cl-c').value, glosa: t.querySelector('.cl-g').value, debe: +t.querySelector('.cl-d').value || 0, haber: +t.querySelector('.cl-h').value || 0 })).filter(l => l.cuentaId && (l.debe || l.haber));
                const g = document.getElementById('am-g').value.trim();
                if (!g) { Swal.showValidationMessage('Escriba la glosa'); return false; }
                if (lineas.length < 2) { Swal.showValidationMessage('Necesita al menos dos líneas con cuenta e importe'); return false; }
                if (lineas.some(l => l.debe && l.haber)) { Swal.showValidationMessage('Una línea no puede tener Debe y Haber'); return false; }
                const d = lineas.reduce((a, l) => a + l.debe, 0), h = lineas.reduce((a, l) => a + l.haber, 0);
                if (Math.abs(d - h) >= 0.005) { Swal.showValidationMessage(`Descuadrado: Debe ${d.toFixed(2)} ≠ Haber ${h.toFixed(2)}`); return false; }
                return { fecha: document.getElementById('am-f').value, referencia: document.getElementById('am-r').value, glosa: g, apertura: !!document.getElementById('am-t').value, lineas };
            } });
        if (!s.isConfirmed) return;
        const r = await pedir(() => api.post('/contabilidad/asiento', s.value)); if (!r) return;
        toast(`Asiento N.º ${r.numero} registrado`); verDiario();
    }

    // ---------------- MAYOR ----------------
    async function verMayor() {
        const cuentas = await plan(), sel = +(cuerpo().dataset.cuenta || 0) || (cuentas.find(c => c.EsMovimiento) || {}).CuentaID;
        const r = sel ? await pedir(() => api.get(`/contabilidad/mayor?cuentaId=${sel}&desde=${desde}&hasta=${hasta}`)) : null;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-book-open"></i> Libro mayor', barraRango(`<select class="am-input" id="cta-cu" style="min-width:320px">${opcionesCuentas(cuentas, sel)}</select>`) +
            (r ? `<div class="cta-sc"><table class="cta-t" id="cta-tabla"><thead><tr><th>Fecha</th><th>Asiento</th><th>Glosa</th><th>Detalle</th><th class="n">Debe</th><th class="n">Haber</th><th class="n">Saldo</th></tr></thead><tbody>
                <tr class="grp"><td colspan="6">${esc(r.cuenta.Codigo)} · ${esc(r.cuenta.Nombre)} — saldo inicial</td><td class="n">${$m(r.saldoInicial)}</td></tr>
                ${r.items.map(m => `<tr><td>${fmtF(m.Fecha)}</td><td>${m.Numero}</td><td>${esc(m.Glosa)}</td><td>${esc(m.Detalle || '')}${m.Area ? ` <span class="cta-tag cta-azul">${esc(AREA[m.Area] || m.Area)}</span>` : ''}</td><td class="n">${Number(m.Debe) ? $m(m.Debe) : ''}</td><td class="n">${Number(m.Haber) ? $m(m.Haber) : ''}</td><td class="n">${$m(m.Saldo)}</td></tr>`).join('')}
                <tr class="tot"><td colspan="4">Saldo final</td><td class="n">${$m(r.items.reduce((a, m) => a + Number(m.Debe), 0))}</td><td class="n">${$m(r.items.reduce((a, m) => a + Number(m.Haber), 0))}</td><td class="n">${$m(r.saldoFinal)}</td></tr></tbody></table></div>` : '<p class="cta-mini">Elija una cuenta.</p>'));
        enlazarRango(verMayor);
        document.getElementById('cta-cu').onchange = e => { cuerpo().dataset.cuenta = e.target.value; verMayor(); };
        if (r) enlazarSalidas(`Libro mayor ${r.cuenta.Codigo} ${r.cuenta.Nombre}`, 'cta-tabla', () => [['Fecha', 'Asiento', 'Glosa', 'Detalle', 'Área', 'Debe', 'Haber', 'Saldo'], ['', '', 'Saldo inicial', '', '', '', '', num2(r.saldoInicial)]]
            .concat(r.items.map(m => [m.Fecha, m.Numero, m.Glosa, m.Detalle, AREA[m.Area] || m.Area || '', num2(m.Debe), num2(m.Haber), num2(m.Saldo)])));
    }

    // ---------------- COMPROBACIÓN ----------------
    async function verComprobacion() {
        const r = await pedir(() => api.get(`/contabilidad/comprobacion?desde=${desde}&hasta=${hasta}`)); if (!r) return;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-list-check"></i> Balance de comprobación', barraRango() + `<div class="cta-sc"><table class="cta-t" id="cta-tabla"><thead><tr><th>Código</th><th>Cuenta</th><th class="n">Saldo inicial</th><th class="n">Debe</th><th class="n">Haber</th><th class="n">Saldo final</th></tr></thead><tbody>
            ${r.filas.map(f => `<tr class="clic" data-c="${f.CuentaID}"><td>${esc(f.Codigo)}</td><td>${esc(f.Nombre)}</td><td class="n">${$m(f.SaldoInicial)}</td><td class="n">${$m(f.Debe)}</td><td class="n">${$m(f.Haber)}</td><td class="n">${$m(f.SaldoFinal)}</td></tr>`).join('')}
            <tr class="tot"><td colspan="3">Totales del periodo ${r.totales.cuadra ? '<span class="cta-tag cta-ok no-imp">Cuadra</span>' : '<span class="cta-tag cta-mal">NO cuadra</span>'}</td><td class="n">${$m(r.totales.Debe)}</td><td class="n">${$m(r.totales.Haber)}</td><td></td></tr></tbody></table></div>
            <p class="cta-mini">Saldos en sentido deudor (positivo = deudor, negativo = acreedor). Clic en una cuenta para ver su mayor.</p>`);
        enlazarRango(verComprobacion);
        cuerpo().querySelector('#cta-tabla tbody').onclick = e => { const tr = e.target.closest('[data-c]'); if (tr) { cuerpo().dataset.cuenta = tr.dataset.c; irA('mayor'); } };
        enlazarSalidas('Balance de comprobación', 'cta-tabla', () => [['Código', 'Cuenta', 'Saldo inicial', 'Debe', 'Haber', 'Saldo final']].concat(r.filas.map(f => [f.Codigo, f.Nombre, num2(f.SaldoInicial), num2(f.Debe), num2(f.Haber), num2(f.SaldoFinal)])));
    }

    // ---------------- RESULTADOS POR ÁREA ----------------
    async function verResultados() {
        const r = await pedir(() => api.get(`/contabilidad/resultados?desde=${desde}&hasta=${hasta}`)); if (!r) return;
        const t = r.totales, A = r.areas;
        const fila = f => `<tr><td>${esc(f.Codigo)}</td><td>${esc(f.Nombre)}</td>${A.map(a => `<td class="n">${f.areas[a] ? $m(f.areas[a]) : ''}</td>`).join('')}<td class="n"><b>${$m(f.Total)}</b></td></tr>`;
        const sub = (titulo, pref, tipo) => { const fs = r.filas.filter(f => f.Tipo === tipo && f.Codigo.startsWith(pref)); return fs.length ? `<tr class="grp"><td colspan="${A.length + 3}">${titulo}</td></tr>` + fs.map(fila).join('') : ''; };
        const res = r.resumen;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-chart-pie"></i> Estado de resultados por área de servicio', barraRango() + `
            <div class="cta-conc" style="margin-bottom:12px">
                <div><span class="cta-mini">Ingresos operacionales</span><b>${$m(t.IngresosOperacionales)}</b></div><div><span class="cta-mini">Costos de operación</span><b>${$m(t.Costos)}</b></div>
                <div><span class="cta-mini">Utilidad bruta</span><b>${$m(t.UtilidadBruta)}</b><span class="cta-tag cta-gris">${t.IngresosOperacionales ? Math.round(t.UtilidadBruta / t.IngresosOperacionales * 100) : 0}% margen</span></div>
                <div><span class="cta-mini">Gastos operacionales</span><b>${$m(t.GastosOperacionales)}</b></div><div><span class="cta-mini">Otros ingresos</span><b>${$m(t.OtrosIngresos)}</b></div>
                <div><span class="cta-mini">Resultado del periodo</span><b style="color:${t.Resultado < 0 ? '#B91C1C' : '#15803D'}">${$m(t.Resultado)}</b><span class="cta-tag ${t.Resultado < 0 ? 'cta-mal' : 'cta-ok'}">${t.Resultado < 0 ? 'Pérdida' : 'Utilidad'}</span></div></div>
            <div class="cta-sc"><table class="cta-t" id="cta-tabla"><thead><tr><th>Código</th><th>Cuenta</th>${A.map(a => `<th class="n">${esc(AREA[a] || a)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
                ${sub('INGRESOS OPERACIONALES', '4.1', 'INGRESO')}${sub('OTROS INGRESOS', '4.2', 'INGRESO')}${sub('COSTOS DE OPERACIÓN', '5.1', 'GASTO')}${sub('GASTOS OPERACIONALES', '5.2', 'GASTO')}
                <tr class="tot"><td colspan="2">Ingresos</td>${res.map(x => `<td class="n">${$m(x.Ingresos)}</td>`).join('')}<td class="n">${$m(t.Ingresos)}</td></tr>
                <tr class="tot"><td colspan="2">Costos y gastos</td>${res.map(x => `<td class="n">${$m(x.Costos + x.Gastos)}</td>`).join('')}<td class="n">${$m(t.Gastos)}</td></tr>
                <tr class="tot"><td colspan="2">Resultado</td>${res.map(x => `<td class="n" style="color:${x.Resultado < 0 ? '#B91C1C' : 'inherit'}">${$m(x.Resultado)}</td>`).join('')}<td class="n">${$m(t.Resultado)}</td></tr>
            </tbody></table></div>
            <p class="cta-mini">El área sale de la especialidad del plan cobrado (las especialidades odontológicas van a Odontología) y del kárdex (insumos asignados a los doctores). "Administración / general" agrupa los gastos que no son de un área (arriendo, sueldos, servicios básicos…).</p>`);
        enlazarRango(verResultados);
        enlazarSalidas('Estado de resultados por área', 'cta-tabla', () => [['Código', 'Cuenta', ...A.map(a => AREA[a] || a), 'Total']].concat(r.filas.map(f => [f.Codigo, f.Nombre, ...A.map(a => num2(f.areas[a] || 0)), num2(f.Total)]), [['', 'RESULTADO', ...res.map(x => num2(x.Resultado)), num2(t.Resultado)]]));
    }

    // ---------------- BALANCE GENERAL ----------------
    async function verBalance() {
        const r = await pedir(() => api.get(`/contabilidad/balance?hasta=${hasta}`)); if (!r) return;
        const g = r.grupos, t = r.totales;
        const bloque = (titulo, xs, total) => `<tr class="grp"><td colspan="3">${titulo}</td></tr>${xs.map(x => `<tr class="clic" data-c="${x.CuentaID}"><td>${esc(x.Codigo)}</td><td>${esc(x.Nombre)}</td><td class="n">${$m(x.Saldo)}</td></tr>`).join('')}<tr class="tot"><td colspan="2">Total ${titulo.toLowerCase()}</td><td class="n">${$m(total)}</td></tr>`;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-landmark"></i> Balance general (estado de situación financiera)', `<div class="cta-bar"><label class="cta-mini">Al <input type="date" class="am-input" id="cta-h" value="${hasta}"></label><span style="flex:1"></span>
                ${t.cuadra ? '<span class="cta-tag cta-ok">Activo = Pasivo + Patrimonio</span>' : '<span class="cta-tag cta-mal">No cuadra</span>'}<button class="am-btn" id="cta-imp"><i class="fas fa-print"></i> Imprimir</button><button class="am-btn" id="cta-csv"><i class="fas fa-file-excel"></i> Excel</button></div>
            <table class="cta-t" id="cta-tabla"><tbody>${bloque('ACTIVO', g.ACTIVO, t.Activo)}${bloque('PASIVO', g.PASIVO, t.Pasivo)}${bloque('PATRIMONIO', g.PATRIMONIO, t.Patrimonio)}
                <tr><td></td><td>Resultado del ejercicio (no cerrado)</td><td class="n">${$m(r.resultado)}</td></tr>
                <tr class="tot"><td colspan="2">Total pasivo + patrimonio + resultado</td><td class="n">${$m(t.PasivoPatrimonio)}</td></tr></tbody></table>`);
        document.getElementById('cta-h').onchange = e => { hasta = e.target.value; verBalance(); };
        cuerpo().querySelector('#cta-tabla tbody').onclick = e => { const tr = e.target.closest('[data-c]'); if (tr) { cuerpo().dataset.cuenta = tr.dataset.c; irA('mayor'); } };
        enlazarSalidas('Balance general', 'cta-tabla', () => [['Grupo', 'Código', 'Cuenta', 'Saldo']].concat(...['ACTIVO', 'PASIVO', 'PATRIMONIO'].map(k => g[k].map(x => [k, x.Codigo, x.Nombre, num2(x.Saldo)])), [['PATRIMONIO', '', 'Resultado del ejercicio', num2(r.resultado)]]));
    }

    // ---------------- PLAN DE CUENTAS ----------------
    async function verPlan() {
        const cuentas = await plan(true);
        cuerpo().innerHTML = tarjeta('<i class="fas fa-sitemap"></i> Plan de cuentas', `<div class="cta-bar"><input class="am-input" id="cta-f" placeholder="Filtrar por código o nombre" style="width:260px">
                <span style="flex:1"></span><button class="am-btn am-btn-primario" id="cta-nc"><i class="fas fa-plus"></i> Nueva cuenta</button><button class="am-btn" id="cta-imp"><i class="fas fa-print"></i> Imprimir</button><button class="am-btn" id="cta-csv"><i class="fas fa-file-excel"></i> Excel</button></div>
            <div class="cta-sc"><table class="cta-t" id="cta-tabla"><thead><tr><th>Código</th><th>Nombre</th><th>Tipo</th><th>Naturaleza</th><th>Uso</th><th></th></tr></thead><tbody>
            ${cuentas.map(c => `<tr data-q="${esc((c.Codigo + ' ' + c.Nombre).toLowerCase())}" class="${c.EsMovimiento ? '' : 'grp'}" style="${c.Estado ? '' : 'opacity:.5'}"><td>${esc(c.Codigo)}</td><td style="padding-left:${(c.Nivel - 1) * 14 + 8}px">${esc(c.Nombre)}</td><td>${c.Tipo}</td><td>${c.Naturaleza}</td>
                <td>${c.EsMovimiento ? '<span class="cta-tag cta-gris">Movimiento</span>' : '<span class="cta-tag cta-azul">Agrupación</span>'}${c.Estado ? '' : ' <span class="cta-tag cta-mal">Inactiva</span>'}</td>
                <td class="no-imp"><button class="am-btn" data-ed="${c.CuentaID}" style="height:26px;padding:0 8px"><i class="fas fa-pen"></i></button></td></tr>`).join('')}</tbody></table></div>
            <p class="cta-mini">Plan base NIIF para PYMES adaptado a un establecimiento de salud. Una cuenta nueva cuelga de la cuenta con el código más cercano (5.2.18 → 5.2). Las cuentas con movimientos no se borran: se desactivan.</p>`);
        document.getElementById('cta-f').oninput = e => { const q = e.target.value.toLowerCase(); cuerpo().querySelectorAll('#cta-tabla tbody tr').forEach(tr => tr.style.display = tr.dataset.q.includes(q) ? '' : 'none'); };
        document.getElementById('cta-nc').onclick = async () => {
            const s = await Swal.fire({ title: 'Nueva cuenta', html: `<div class="cta-form"><label>Código<input id="nc-c" class="am-input" placeholder="5.2.18"></label><label class="c2">Nombre<input id="nc-n" class="am-input"></label>
                <label>Naturaleza<select id="nc-na" class="am-input"><option value="">Igual a la cuenta padre</option><option>DEUDORA</option><option>ACREEDORA</option></select></label></div>`,
                showCancelButton: true, confirmButtonText: 'Crear', preConfirm: () => ({ Codigo: document.getElementById('nc-c').value.trim(), Nombre: document.getElementById('nc-n').value.trim(), Naturaleza: document.getElementById('nc-na').value || undefined }) });
            if (!s.isConfirmed) return;
            const r = await pedir(() => api.post('/contabilidad/cuenta', s.value)); if (!r) return; toast('Cuenta creada'); verPlan();
        };
        cuerpo().querySelector('#cta-tabla tbody').onclick = async e => {
            const b = e.target.closest('[data-ed]'); if (!b) return;
            const c = cuentas.find(x => x.CuentaID === +b.dataset.ed);
            const s = await Swal.fire({ title: `Cuenta ${c.Codigo}`, html: `<div class="cta-form"><label class="c4">Nombre<input id="ec-n" class="am-input" value="${esc(c.Nombre)}"></label>
                <label class="c4" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="ec-e" ${c.Estado ? 'checked' : ''}> Activa</label></div>`,
                showCancelButton: true, confirmButtonText: 'Guardar', preConfirm: () => ({ Nombre: document.getElementById('ec-n').value.trim(), Estado: document.getElementById('ec-e').checked }) });
            if (!s.isConfirmed) return;
            const r = await pedir(() => api.put('/contabilidad/cuenta/' + c.CuentaID, s.value)); if (!r) return; toast('Cuenta actualizada'); verPlan();
        };
        enlazarSalidas('Plan de cuentas', 'cta-tabla', () => [['Código', 'Nombre', 'Tipo', 'Naturaleza', 'Movimiento', 'Activa']].concat(cuentas.map(c => [c.Codigo, c.Nombre, c.Tipo, c.Naturaleza, c.EsMovimiento ? 'Sí' : 'No', c.Estado ? 'Sí' : 'No'])));
    }

    // ---------------- CUENTAS AUTOMÁTICAS ----------------
    async function verMapeo() {
        const [r, cuentas] = await Promise.all([pedir(() => api.get('/contabilidad/mapeo')), plan()]); if (!r) return;
        cuerpo().innerHTML = tarjeta('<i class="fas fa-gears"></i> Cuentas de los asientos automáticos', `<p class="cta-mini">Qué cuenta usa el motor en cada caso. Después de cambiar una cuenta, use "Rehacer desde…" en Resumen para regenerar los asientos de periodos abiertos.</p>
            <div class="cta-sc" style="max-height:none"><table class="cta-t"><thead><tr><th>Uso</th><th>Cuenta</th></tr></thead><tbody>
            ${r.claves.map(k => `<tr><td><b>${esc(k.Descripcion || k.Clave)}</b><div class="cta-mini">${esc(k.Clave)}${k.PropiaDeClinica ? ' · solo esta sede' : ''}</div></td><td><select class="am-input" data-k="${esc(k.Clave)}" style="width:100%">${opcionesCuentas(cuentas, k.CuentaID)}</select></td></tr>`).join('')}
            </tbody></table></div>`) +
            tarjeta('<i class="fas fa-wallet"></i> Cuenta de cada categoría de "Ingresos y gastos"', `<p class="cta-mini">Cada egreso se carga a la cuenta de su categoría (sin cuenta → "Otros gastos"). La categoría "Pago a proveedores" va contra Cuentas por pagar: úsela para pagar las compras de farmacia a crédito.</p>
            <table class="cta-t"><thead><tr><th>Categoría</th><th class="n">Movimientos</th><th>Cuenta</th></tr></thead><tbody>
            ${r.categorias.map(g => `<tr style="${g.Activo ? '' : 'opacity:.55'}"><td>${esc(g.Nombre_Categoria)}${g.Activo ? '' : ' <span class="cta-tag cta-gris">inactiva</span>'}</td><td class="n">${g.Movimientos}</td>
                <td><select class="am-input" data-g="${g.ID_Categoria}" style="width:100%"><option value="">— Otros gastos (automática) —</option>${opcionesCuentas(cuentas, g.ID_Cuenta_Contable)}</select></td></tr>`).join('')}
            </tbody></table>`);
        cuerpo().querySelectorAll('[data-k]').forEach(s => s.onchange = async () => { const x = await pedir(() => api.put('/contabilidad/mapeo', { Clave: s.dataset.k, CuentaID: +s.value })); if (x) toast('Cuenta automática actualizada'); });
        cuerpo().querySelectorAll('[data-g]').forEach(s => s.onchange = async () => { const x = await pedir(() => api.put(`/contabilidad/categoria/${s.dataset.g}/cuenta`, { CuentaID: s.value ? +s.value : null })); if (x) toast('Categoría actualizada'); });
    }

    // ---------------- PERIODOS ----------------
    async function verPeriodos() {
        const r = await pedir(() => api.get('/contabilidad/periodos')); if (!r) return;
        const MES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const x = new Date(), ant = new Date(x.getFullYear(), x.getMonth() - 1, 1);
        cuerpo().innerHTML = tarjeta('<i class="fas fa-lock"></i> Cierre de periodos', `<p class="cta-mini">Al cerrar un mes se contabiliza todo lo pendiente; luego nada se escribe en él: los gastos de ese mes no se pueden borrar,
                los cambios se registran con un asiento de reverso en el periodo abierto. La reapertura exige motivo y queda registrada.</p>
            <div class="cta-bar"><select class="am-input" id="pe-m">${MES.slice(1).map((m, i) => `<option value="${i + 1}" ${i === ant.getMonth() ? 'selected' : ''}>${m}</option>`).join('')}</select>
                <input type="number" class="am-input" id="pe-a" value="${ant.getFullYear()}" style="width:90px"><input class="am-input" id="pe-o" placeholder="Observación (opcional)" style="width:260px">
                <button class="am-btn am-btn-primario" id="pe-c"><i class="fas fa-lock"></i> Cerrar periodo</button></div>
            <table class="cta-t"><thead><tr><th>Periodo</th><th>Estado</th><th>Cierre</th><th>Reapertura</th><th></th></tr></thead><tbody>
            ${r.items.map(p => `<tr><td><b>${MES[p.Mes]} ${p.Anio}</b></td><td>${p.Estado === 'CERRADO' ? '<span class="cta-tag cta-mal">Cerrado</span>' : '<span class="cta-tag cta-ok">Reabierto</span>'}</td>
                <td>${esc(p.FechaCierre)} · ${esc(p.NombreUsuario || '')}${p.Observacion ? `<div class="cta-mini">${esc(p.Observacion)}</div>` : ''}</td>
                <td>${p.FechaReapertura ? `${esc(p.FechaReapertura)} · ${esc(p.ReabiertoPor || '')}<div class="cta-mini">${esc(p.MotivoReapertura || '')}</div>` : ''}</td>
                <td>${p.Estado === 'CERRADO' ? `<button class="am-btn" data-re="${p.Anio}-${p.Mes}"><i class="fas fa-lock-open"></i> Reabrir</button>` : `<button class="am-btn" data-ce="${p.Anio}-${p.Mes}"><i class="fas fa-lock"></i> Cerrar de nuevo</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="cta-mini">Ningún periodo cerrado todavía.</td></tr>'}
            </tbody></table>`);
        const cerrar = async (anio, mes, obs) => {
            const ok = await Swal.fire({ icon: 'warning', title: `Cerrar ${MES[mes]} ${anio}`, text: 'Se contabiliza todo lo pendiente del mes y queda bloqueado.', showCancelButton: true, confirmButtonText: 'Cerrar periodo' });
            if (!ok.isConfirmed) return;
            const res = await pedir(() => api.post('/contabilidad/periodo/cerrar', { anio, mes, observacion: obs })); if (!res) return; toast('Periodo cerrado'); verPeriodos();
        };
        document.getElementById('pe-c').onclick = () => cerrar(+document.getElementById('pe-a').value, +document.getElementById('pe-m').value, document.getElementById('pe-o').value.trim() || null);
        cuerpo().querySelectorAll('[data-ce]').forEach(b => b.onclick = () => { const [a, m] = b.dataset.ce.split('-').map(Number); cerrar(a, m, null); });
        cuerpo().querySelectorAll('[data-re]').forEach(b => b.onclick = async () => {
            const [a, m] = b.dataset.re.split('-').map(Number);
            const s = await Swal.fire({ title: `Reabrir ${MES[m]} ${a}`, input: 'textarea', inputLabel: 'Motivo de la reapertura (queda registrado)', showCancelButton: true, confirmButtonText: 'Reabrir',
                inputValidator: v => (!v || v.trim().length < 10) && 'Explique el motivo (mínimo 10 caracteres)' });
            if (!s.isConfirmed) return;
            const res = await pedir(() => api.post('/contabilidad/periodo/reabrir', { anio: a, mes: m, motivo: s.value.trim() })); if (!res) return; toast('Periodo reabierto'); verPeriodos();
        });
    }

    return { init };
})();

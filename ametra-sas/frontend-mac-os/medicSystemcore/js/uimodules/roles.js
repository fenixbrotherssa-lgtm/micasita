// ==========================================================
// AMETRA-OS — ROLES Y PERMISOS CON EXCEPCIONES (views/roles.html) · 2026-12-14, portado de AMETRA Advanced
// API: /api/permisos/*. El backend valida y audita cada cambio (Auditoria_Sistema); esta pantalla solo
// arma y envía la configuración. Permiso efectivo = rol, corregido por las excepciones del usuario
// (Hereda / Conceder / Quitar). El Administrador siempre tiene todo.
// ==========================================================
window.rolesModule = (function () {
    'use strict';
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ACC = ['ver', 'crear', 'editar', 'eliminar'];
    const ACC_TXT = { ver: 'Ver', crear: 'Crear', editar: 'Editar', eliminar: 'Eliminar' };
    const COLORES = ['#4f46e5', '#0E9A8C', '#D0457F', '#D27417', '#7A5AE0', '#2F9E57', '#0B6158', '#64748b'];
    const ok = r => r && r.status === 'Success';
    const avisar = (icon, title, text) => Swal.fire({ icon, title, text, confirmButtonText: 'Entendido' });
    const $ = id => document.getElementById(id);

    let catalogo = [], idRolAdmin = 1, roles = [], rolSel = null, matriz = {}, matrizOriginal = {};
    let usuarios = [], usuarioSel = null, excepciones = {}, delRol = {}, tab = 'roles';

    const CSS = `<style id="rol-css">
        #rol-raiz{padding:22px;background:#f8fafc;min-height:100vh;font-family:'Inter',sans-serif;color:#1e293b}
        .rol-cab{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#fff;padding:16px 20px;border-radius:16px;box-shadow:0 4px 12px rgba(0,0,0,.05);margin-bottom:16px}
        .rol-cab h1{margin:0;font-size:1.2rem;font-weight:800;display:flex;gap:10px;align-items:center}.rol-cab p{margin:3px 0 0;font-size:12.5px;color:#64748b}
        .rol-tabs{display:inline-flex;gap:2px;background:#e2e8f0;padding:3px;border-radius:12px}.rol-tabs button{border:0;background:transparent;padding:8px 14px;border-radius:9px;font-weight:700;font-size:12.5px;color:#475569;cursor:pointer}
        .rol-tabs button.on{background:#fff;color:#4f46e5;box-shadow:0 1px 4px rgba(0,0,0,.08)}
        .rol-btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:10px;border:1px solid #e2e8f0;background:#f1f5f9;color:#334155;font-weight:700;font-size:12.5px;cursor:pointer}
        .rol-btn.pri{background:#4f46e5;border-color:#4f46e5;color:#fff}.rol-btn.pel{background:#fee2e2;border-color:#fecaca;color:#b91c1c}
        .rol-grid{display:grid;grid-template-columns:280px 1fr;gap:16px;align-items:start}
        .rol-card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 2px 10px rgba(0,0,0,.03);padding:14px 16px;margin-bottom:14px}
        .rol-card h3{margin:0 0 10px;font-size:14px;display:flex;align-items:center;gap:8px}
        .rol-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px;border:1px solid transparent;border-radius:12px;background:none;cursor:pointer;margin-bottom:4px}
        .rol-item:hover{background:#f1f5f9}.rol-item.on{background:#eef2ff;border-color:#c7d2fe}.rol-item.off{opacity:.55}
        .rol-item b{display:block;font-size:13px}.rol-item small{font-size:11.5px;color:#64748b}.rol-punto{width:12px;height:12px;border-radius:50%;flex-shrink:0}
        .rol-form{display:grid;grid-template-columns:1fr 2fr 90px;gap:10px}.rol-form label{font-size:11.5px;font-weight:700;color:#475569;display:flex;flex-direction:column;gap:4px}
        .rol-form input{height:36px;border:1px solid #e2e8f0;border-radius:8px;padding:0 10px;font-size:13px}
        .rol-t{width:100%;border-collapse:collapse;font-size:13px}.rol-t th,.rol-t td{padding:7px 8px;border-bottom:1px solid #eef2f7;text-align:left}
        .rol-t th{font-size:10.5px;text-transform:uppercase;color:#94a3b8;letter-spacing:.05em}.rol-t .c{text-align:center}
        .rol-t tr.grp td{font-weight:800;font-size:11px;text-transform:uppercase;color:#4f46e5;background:#f8fafc;letter-spacing:.05em}
        .rol-t input[type=checkbox]{width:17px;height:17px;cursor:pointer}.rol-mini{font-size:11.5px;color:#64748b}
        .rol-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:10px;font-size:11.5px;font-weight:700;background:#f1f5f9;color:#475569;margin-right:6px}
        .rol-chip.aviso{background:#fef3c7;color:#92400e}.rol-chip.info{background:#dbeafe;color:#1d4ed8}
        .rol-tri{height:30px;border-radius:8px;border:1px solid #e2e8f0;font-size:12px;padding:0 6px}.rol-tri.c{background:#dcfce7;border-color:#86efac}.rol-tri.q{background:#fee2e2;border-color:#fca5a5}
        .rol-ef{font-size:11.5px;font-weight:700}.rol-ef.si{color:#15803d}.rol-ef.no{color:#94a3b8}
        .rol-link{border:0;background:none;color:#4f46e5;font-size:10.5px;cursor:pointer;display:block;margin:2px auto 0;font-weight:700}
    </style>`;

    async function init() {
        const raiz = $('rol-raiz'); if (!raiz) return;
        if (!$('rol-css')) document.head.insertAdjacentHTML('beforeend', CSS);
        raiz.innerHTML = `<div class="rol-cab"><div style="display:flex;align-items:center;gap:14px">
                <button class="rol-btn pri" onclick="window.router.load('dashboard')" title="Regresar"><i class="fas fa-arrow-left"></i></button>
                <div><h1><i class="fas fa-user-shield" style="color:#4f46e5"></i> Roles y permisos</h1>
                <p>Qué puede ver y hacer cada rol, con excepciones por usuario. Todo cambio queda en la auditoría.</p></div></div>
            <div class="rol-tabs" id="rol-tabs"><button data-t="roles">Roles</button><button data-t="usuarios">Excepciones por usuario</button><button data-t="auditoria">Auditoría</button></div></div>
            <div id="rol-cuerpo"></div>`;
        $('rol-tabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b) pestana(b.dataset.t); };
        const c = await window.api.get('/permisos/catalogo');
        if (!ok(c)) { $('rol-cuerpo').innerHTML = `<div class="rol-card">No se pudo cargar el catálogo de permisos. ${esc(c && c.message)}</div>`; return; }
        catalogo = c.modulos || []; idRolAdmin = c.idRolAdmin || 1;
        pestana(tab);
    }
    function pestana(t) {
        tab = t;
        document.querySelectorAll('#rol-tabs [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t));
        ({ roles: verRoles, usuarios: verUsuarios, auditoria: verAuditoria })[t]();
    }
    const grupos = () => { const g = []; catalogo.forEach(m => { let x = g.find(y => y.n === m.grupo); if (!x) g.push(x = { n: m.grupo, mods: [] }); x.mods.push(m); }); return g; };

    // ===================== ROLES =====================
    async function verRoles(seleccionar) {
        const r = await window.api.get('/permisos/roles');
        roles = (r && r.data) || [];
        $('rol-cuerpo').innerHTML = `<div class="rol-grid"><div class="rol-card"><h3 style="justify-content:space-between"><span><i class="fas fa-users-gear"></i> Roles</span>
                <button class="rol-btn pri" id="rol-nuevo"><i class="fas fa-plus"></i> Nuevo</button></h3><div id="rol-lista"></div></div>
            <div id="rol-detalle"><div class="rol-card rol-mini">Elija un rol.</div></div></div>`;
        $('rol-nuevo').onclick = nuevoRol;
        const id = seleccionar || (rolSel && rolSel.ID_Rol) || (roles[0] && roles[0].ID_Rol);
        pintarLista(); if (id) seleccionarRol(id);
    }
    function pintarLista() {
        $('rol-lista').innerHTML = roles.map((r, i) => `<button class="rol-item ${rolSel && rolSel.ID_Rol === r.ID_Rol ? 'on' : ''} ${r.Activo ? '' : 'off'}" data-id="${r.ID_Rol}">
            <span class="rol-punto" style="background:${esc(r.Color || COLORES[i % COLORES.length])}"></span>
            <span><b>${esc(r.Descripcion)}</b><small>${r.Usuarios} usuario(s)${r.Es_Sistema ? ' · sistema' : ''}${r.Activo ? '' : ' · inactivo'}</small></span></button>`).join('');
        $('rol-lista').querySelectorAll('[data-id]').forEach(b => b.onclick = () => seleccionarRol(+b.dataset.id));
    }
    async function seleccionarRol(id) {
        rolSel = roles.find(r => r.ID_Rol === id) || null; pintarLista(); if (!rolSel) return;
        const esAdmin = rolSel.ID_Rol === idRolAdmin;
        $('rol-detalle').innerHTML = `<div class="rol-card"><h3><i class="fas fa-id-card"></i> ${esc(rolSel.Descripcion)} ${rolSel.Es_Sistema ? '<span class="rol-chip"><i class="fas fa-lock"></i> Rol del sistema</span>' : ''}${rolSel.Activo ? '' : '<span class="rol-chip aviso">Inactivo</span>'}</h3>
            <div class="rol-form"><label>Nombre<input id="rol-nombre" maxlength="50" value="${esc(rolSel.Descripcion)}" ${rolSel.Es_Sistema ? 'disabled title="El nombre de los roles del sistema no se cambia"' : ''}></label>
            <label>Descripción<input id="rol-det" maxlength="250" value="${esc(rolSel.Detalle || '')}" placeholder="Para qué sirve este rol"></label>
            <label>Color<input id="rol-color" type="color" value="${esc(rolSel.Color || '#4f46e5')}" style="padding:2px"></label></div>
            <div style="display:flex;gap:8px;margin-top:10px;justify-content:flex-end">${rolSel.Es_Sistema ? '' : '<button class="rol-btn pel" id="rol-elim"><i class="fas fa-trash"></i> Eliminar / desactivar</button>'}
            <button class="rol-btn" id="rol-gdatos"><i class="fas fa-floppy-disk"></i> Guardar datos</button></div></div>
            <div class="rol-card"><h3 style="justify-content:space-between"><span><i class="fas fa-table-cells"></i> Permisos por módulo</span><span class="rol-mini" id="rol-cambios"></span></h3>
            ${esAdmin ? '<div class="rol-chip info" style="margin-bottom:8px"><i class="fas fa-crown"></i> El Administrador siempre tiene acceso total.</div>' : ''}
            <div style="max-height:calc(100vh - 380px);overflow:auto"><table class="rol-t" id="rol-matriz"></table></div>
            ${esAdmin ? '' : '<div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="rol-btn pri" id="rol-gperm"><i class="fas fa-check"></i> Guardar permisos</button></div>'}</div>`;
        $('rol-gdatos').onclick = guardarDatos;
        if ($('rol-elim')) $('rol-elim').onclick = eliminarRol;
        if ($('rol-gperm')) $('rol-gperm').onclick = guardarPermisos;
        const p = await window.api.get(`/permisos/roles/${id}/permisos`);
        matriz = JSON.parse(JSON.stringify((p && p.permisos) || {})); matrizOriginal = JSON.parse(JSON.stringify(matriz));
        pintarMatriz(!esAdmin);
    }
    function pintarMatriz(ed) {
        let h = `<thead><tr><th>Módulo</th>${ACC.map(a => `<th class="c">${ACC_TXT[a]}${ed ? `<button class="rol-link" data-col="${a}">todos</button>` : ''}</th>`).join('')}<th></th></tr></thead><tbody>`;
        grupos().forEach(g => {
            h += `<tr class="grp"><td colspan="6">${esc(g.n)}</td></tr>`;
            g.mods.forEach(m => { const p = matriz[m.id] || {};
                h += `<tr><td><i class="fas ${esc(m.icono)}" style="width:20px;color:#64748b"></i> ${esc(m.nombre)}<div class="rol-mini">${esc(m.detalle || '')}${m.soloAdmin ? ' · por defecto solo Administrador' : ''}</div></td>`
                    + ACC.map(a => `<td class="c"><input type="checkbox" data-m="${m.id}" data-a="${a}" ${p[a] ? 'checked' : ''} ${ed ? '' : 'disabled'}></td>`).join('')
                    + `<td class="c">${ed ? `<button class="rol-link" data-fila="${m.id}">${ACC.every(a => p[a]) ? 'Ninguno' : 'Todo'}</button>` : ''}</td></tr>`; });
        });
        $('rol-matriz').innerHTML = h + '</tbody>';
        if (!ed) return;
        const vacio = () => ({ ver: false, crear: false, editar: false, eliminar: false });
        $('rol-matriz').querySelectorAll('input[type=checkbox]').forEach(ch => ch.onchange = () => {
            const m = ch.dataset.m, a = ch.dataset.a; matriz[m] = matriz[m] || vacio(); matriz[m][a] = ch.checked;
            if (a === 'ver' && !ch.checked) ACC.forEach(x => { matriz[m][x] = false; });
            if (a !== 'ver' && ch.checked) matriz[m].ver = true;
            pintarMatriz(true);
        });
        $('rol-matriz').querySelectorAll('[data-fila]').forEach(b => b.onclick = () => { const m = b.dataset.fila, t = !ACC.every(a => matriz[m] && matriz[m][a]); matriz[m] = { ver: t, crear: t, editar: t, eliminar: t }; pintarMatriz(true); });
        $('rol-matriz').querySelectorAll('[data-col]').forEach(b => b.onclick = () => {
            const a = b.dataset.col, t = !catalogo.every(m => matriz[m.id] && matriz[m.id][a]);
            catalogo.forEach(m => { matriz[m.id] = matriz[m.id] || vacio(); matriz[m.id][a] = t; if (a === 'ver' && !t) ACC.forEach(x => { matriz[m.id][x] = false; }); if (a !== 'ver' && t) matriz[m.id].ver = true; });
            pintarMatriz(true);
        });
        const n = catalogo.filter(m => ACC.some(a => !!(matriz[m.id] || {})[a] !== !!(matrizOriginal[m.id] || {})[a])).length;
        $('rol-cambios').textContent = n ? `${n} módulo(s) con cambios sin guardar` : 'Sin cambios';
    }
    async function guardarPermisos() {
        const r = await window.api.put(`/permisos/roles/${rolSel.ID_Rol}/permisos`, { permisos: matriz });
        if (!ok(r)) return avisar('error', 'No se guardó', (r && r.message) || 'Error desconocido');
        matrizOriginal = JSON.parse(JSON.stringify(matriz)); pintarMatriz(true);
        Swal.fire({ icon: 'success', title: 'Permisos guardados', text: r.message, timer: 1600, showConfirmButton: false });
    }
    async function guardarDatos() {
        const r = await window.api.post('/permisos/roles', { id_rol: rolSel.ID_Rol, descripcion: $('rol-nombre').value, detalle: $('rol-det').value, color: $('rol-color').value });
        if (!ok(r)) return avisar('error', 'No se guardó', (r && r.message) || 'Error desconocido');
        await verRoles(rolSel.ID_Rol); Swal.fire({ icon: 'success', title: 'Rol actualizado', timer: 1300, showConfirmButton: false });
    }
    async function nuevoRol() {
        const op = roles.filter(r => r.Activo).map(r => `<option value="${r.ID_Rol}">${esc(r.Descripcion)}</option>`).join('');
        const { value } = await Swal.fire({ title: 'Nuevo rol', focusConfirm: false, showCancelButton: true, confirmButtonText: 'Crear rol', cancelButtonText: 'Cancelar',
            html: `<div style="display:flex;flex-direction:column;gap:8px;text-align:left"><label style="font-size:12px;font-weight:700">Nombre</label>
                <input id="nr-n" class="swal2-input" style="margin:0;width:100%" maxlength="50" placeholder="Ej. Recepción, Higienista, Contador">
                <label style="font-size:12px;font-weight:700">Descripción</label><input id="nr-d" class="swal2-input" style="margin:0;width:100%" maxlength="250" placeholder="Opcional">
                <label style="font-size:12px;font-weight:700">Partir de los permisos de</label>
                <select id="nr-c" class="swal2-select" style="margin:0;width:100%"><option value="">Ninguno (empieza sin accesos)</option>${op}</select></div>`,
            preConfirm: () => { const n = $('nr-n').value.trim(); if (!n) { Swal.showValidationMessage('Escriba el nombre del rol'); return false; }
                return { descripcion: n, detalle: $('nr-d').value.trim(), copiar_de: $('nr-c').value || null, color: COLORES[roles.length % COLORES.length] }; } });
        if (!value) return;
        const r = await window.api.post('/permisos/roles', value);
        if (!ok(r)) return avisar('error', 'No se creó', (r && r.message) || 'Error desconocido');
        await verRoles(r.id_rol); Swal.fire({ icon: 'success', title: 'Rol creado', text: 'Ahora ajuste sus permisos por módulo y asígnelo en Personal.', timer: 2200, showConfirmButton: false });
    }
    async function eliminarRol() {
        const c = await Swal.fire({ icon: 'warning', title: `¿Eliminar el rol "${rolSel.Descripcion}"?`, showCancelButton: true, cancelButtonText: 'Cancelar', confirmButtonColor: '#b91c1c',
            text: rolSel.Usuarios ? `Tiene ${rolSel.Usuarios} usuario(s): no se borra, se desactiva para conservar la trazabilidad.` : 'Queda registrado en la auditoría.',
            confirmButtonText: rolSel.Usuarios ? 'Desactivar' : 'Eliminar' });
        if (!c.isConfirmed) return;
        const r = await window.api.delete(`/permisos/roles/${rolSel.ID_Rol}`);
        if (!ok(r)) return avisar('error', 'No se pudo', (r && r.message) || 'Error desconocido');
        const quedo = rolSel.Usuarios ? rolSel.ID_Rol : null; rolSel = null; await verRoles(quedo);
        Swal.fire({ icon: 'success', title: r.message, timer: 1800, showConfirmButton: false });
    }

    // ===================== EXCEPCIONES POR USUARIO =====================
    async function verUsuarios() {
        const r = await window.api.get('/permisos/usuarios');
        usuarios = (r && r.data) || [];
        $('rol-cuerpo').innerHTML = `<div class="rol-card"><h3><i class="fas fa-user-gear"></i> Excepciones por usuario</h3>
            <p class="rol-mini" style="margin-top:-4px">Cada casilla <b>hereda</b> del rol, o <b>concede</b> / <b>quita</b> solo para esta persona (p. ej. una asistente que también lleva Ingresos y gastos, o un doctor sin acceso a Inventario).</p>
            <select id="rol-usu" class="rol-tri" style="height:38px;min-width:380px;font-size:13px"><option value="">Seleccione un usuario…</option>
            ${usuarios.map(u => `<option value="${u.ID_Usuario}">${esc(`${u.Nombres || ''} ${u.Apellidos || ''}`.trim() || u.Username)} — ${esc(u.Rol || '')}${u.Activo ? '' : ' (inactivo)'}${u.Excepciones ? ` · ${u.Excepciones} excepción(es)` : ''}</option>`).join('')}</select>
            <div id="rol-usu-info" style="margin:10px 0"></div><div style="max-height:calc(100vh - 360px);overflow:auto"><table class="rol-t" id="rol-matriz-usu"></table></div>
            <div id="rol-usu-pie" style="display:none;justify-content:flex-end;margin-top:10px"><button class="rol-btn pri" id="rol-gusu"><i class="fas fa-check"></i> Guardar excepciones</button></div></div>`;
        $('rol-usu').onchange = e => cargarUsuario(e.target.value);
        $('rol-gusu').onclick = guardarUsuario;
        if (usuarioSel) { $('rol-usu').value = usuarioSel.ID_Usuario; cargarUsuario(usuarioSel.ID_Usuario); }
    }
    async function cargarUsuario(id) {
        usuarioSel = null; $('rol-matriz-usu').innerHTML = ''; $('rol-usu-info').innerHTML = ''; $('rol-usu-pie').style.display = 'none';
        if (!id) return;
        const r = await window.api.get(`/permisos/usuarios/${id}`);
        if (!ok(r)) return avisar('error', 'No se pudo cargar', (r && r.message) || '');
        usuarioSel = r.usuario; delRol = r.delRol || {}; excepciones = JSON.parse(JSON.stringify(r.excepciones || {}));
        const s = JSON.parse(localStorage.getItem('usuario_sesion') || '{}'), propio = String(s.ID_Usuario) === String(id);
        $('rol-usu-info').innerHTML = `<span class="rol-chip"><i class="fas fa-user-shield"></i> Rol: ${esc(r.usuario.Rol || '—')}</span>`
            + (r.esAdmin ? '<span class="rol-chip info">Administrador: acceso total, sin excepciones</span>' : '')
            + (propio ? '<span class="rol-chip aviso">Es su propio usuario: no puede cambiar sus permisos</span>' : '');
        pintarUsuario(!r.esAdmin && !propio);
    }
    function pintarUsuario(ed) {
        let h = `<thead><tr><th>Módulo</th>${ACC.map(a => `<th class="c">${ACC_TXT[a]}</th>`).join('')}<th class="c">Resultado</th></tr></thead><tbody>`;
        grupos().forEach(g => {
            h += `<tr class="grp"><td colspan="6">${esc(g.n)}</td></tr>`;
            g.mods.forEach(m => {
                const base = delRol[m.id] || {}, ex = excepciones[m.id] || {}, ef = {};
                ACC.forEach(a => { ef[a] = ex[a] === null || ex[a] === undefined ? !!base[a] : !!ex[a]; });
                if (!ef.ver) ACC.forEach(a => { ef[a] = false; });
                h += `<tr><td><i class="fas ${esc(m.icono)}" style="width:20px;color:#64748b"></i> ${esc(m.nombre)}</td>` + ACC.map(a => {
                    const v = ex[a] === null || ex[a] === undefined ? 'h' : (ex[a] ? 'c' : 'q');
                    return `<td class="c"><select class="rol-tri ${v}" data-m="${m.id}" data-a="${a}" ${ed ? '' : 'disabled'}>
                        <option value="h" ${v === 'h' ? 'selected' : ''}>Hereda (${base[a] ? 'sí' : 'no'})</option><option value="c" ${v === 'c' ? 'selected' : ''}>Conceder</option><option value="q" ${v === 'q' ? 'selected' : ''}>Quitar</option></select></td>`;
                }).join('') + `<td class="c"><span class="rol-ef ${ef.ver ? 'si' : 'no'}">${ef.ver ? ACC.filter(a => ef[a]).map(a => ACC_TXT[a]).join(', ') : 'Sin acceso'}</span></td></tr>`;
            });
        });
        $('rol-matriz-usu').innerHTML = h + '</tbody>';
        $('rol-usu-pie').style.display = ed ? 'flex' : 'none';
        if (!ed) return;
        $('rol-matriz-usu').querySelectorAll('.rol-tri').forEach(s => s.onchange = () => {
            const m = s.dataset.m, a = s.dataset.a;
            excepciones[m] = excepciones[m] || { ver: null, crear: null, editar: null, eliminar: null };
            excepciones[m][a] = s.value === 'h' ? null : s.value === 'c';
            pintarUsuario(true);
        });
    }
    async function guardarUsuario() {
        if (!usuarioSel) return;
        const r = await window.api.put(`/permisos/usuarios/${usuarioSel.ID_Usuario}`, { excepciones });
        if (!ok(r)) return avisar('error', 'No se guardó', (r && r.message) || 'Error desconocido');
        Swal.fire({ icon: 'success', title: 'Excepciones guardadas', text: r.message, timer: 1600, showConfirmButton: false });
        cargarUsuario(usuarioSel.ID_Usuario);
    }

    // ===================== AUDITORÍA =====================
    async function verAuditoria() {
        $('rol-cuerpo').innerHTML = '<div class="rol-card"><i class="fas fa-circle-notch fa-spin"></i> Cargando…</div>';
        const r = await window.api.get('/permisos/auditoria?limite=200');
        const filas = (r && r.data) || [];
        const nombreMod = id => (catalogo.find(m => m.id === id) || {}).nombre || id;
        const resumen = a => {
            try {
                const d = JSON.parse(a.Detalle || '{}');
                if (d.cambios && Array.isArray(d.cambios)) return d.cambios.map(c => `${nombreMod(c.modulo)}: ${ACC.filter(k => (c.despues || {})[k] === true).map(k => ACC_TXT[k]).join('/') || (ACC.every(k => (c.despues || {})[k] === null) ? 'hereda' : 'sin acceso')}`).join(' · ');
                if (d.despues) return `${d.antes && d.antes.nombre && d.antes.nombre !== d.despues.nombre ? `${d.antes.nombre} → ` : ''}${d.despues.nombre || ''}`;
                return d.nombre || d.usuario || d.motivo || '';
            } catch (_) { return a.Detalle || ''; }
        };
        $('rol-cuerpo').innerHTML = `<div class="rol-card"><h3><i class="fas fa-clock-rotate-left"></i> Auditoría del sistema (roles, permisos y contabilidad)</h3>
            <div style="max-height:calc(100vh - 260px);overflow:auto"><table class="rol-t"><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Sobre</th><th>Detalle</th></tr></thead><tbody>
            ${filas.map(a => `<tr><td style="white-space:nowrap">${esc(new Date(a.Fecha).toLocaleString('es-EC'))}</td><td>${esc((a.Usuario || '').trim() || '—')}</td>
                <td><span class="rol-chip ${a.Accion === 'ELIMINAR' ? 'aviso' : ''}">${esc(a.Accion)}</span></td><td>${esc(a.Entidad)} #${esc(a.ID_Entidad || '')}</td><td class="rol-mini">${esc(resumen(a))}</td></tr>`).join('')
              || '<tr><td colspan="5" class="rol-mini">Aún no hay cambios registrados.</td></tr>'}</tbody></table></div></div>`;
    }

    return { init };
})();

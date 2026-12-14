// ==========================================================
// AMETRA-OS — PERMISOS EN EL CLIENTE (2026-12-14, portado de AMETRA Advanced)
// ----------------------------------------------------------
// Copia local de los permisos efectivos del usuario (GET /api/permisos/mis-permisos).
// Sirve para ocultar menú/botones; la seguridad REAL la aplica el backend
// (middlewares/permisos.js) — esto es solo la cara visible.
//
//   ametraPermisos.puede('pacientes', 'eliminar')  → true/false
//   ametraPermisos.cargar()                         → refresca desde el servidor
// ==========================================================
(function () {
    const LS = 'ametra_permisos';
    let datos = null; // { rol, esAdmin, permisos, t }

    function sesion() {
        try { return JSON.parse(localStorage.getItem('usuario_sesion') || 'null'); } catch (_) { return null; }
    }
    function leerLocal() {
        try {
            const d = JSON.parse(localStorage.getItem(LS) || 'null');
            const s = sesion();
            // Solo vale si es del mismo usuario de la sesión actual
            if (d && s && String(d.usuario) === String(s.ID_Usuario)) return d;
        } catch (_) {}
        return null;
    }

    let enCurso = null, intentado = false;
    // Espera a tener los permisos del usuario (el router no dibuja una pantalla sin ellos). Si el servidor no responde,
    // sigue con el comportamiento por rol (una sola vez, sin bucle).
    function asegurar() {
        if (actuales() || intentado) return Promise.resolve(datos);
        if (!enCurso) enCurso = cargar().finally(() => { enCurso = null; intentado = true; });
        return enCurso;
    }

    async function cargar() {
        const s = sesion();
        if (!s || !window.api) return null;
        try {
            const r = await window.api.get('/permisos/mis-permisos');
            if (r && r.status === 'Success') {
                datos = { usuario: s.ID_Usuario, rol: r.rol, rolNombre: r.rolNombre || null, esAdmin: !!r.esAdmin, permisos: r.permisos || {}, especialidad: r.especialidad || null, t: Date.now() };
                localStorage.setItem(LS, JSON.stringify(datos));
                window.dispatchEvent(new CustomEvent('ametra-permisos', { detail: datos }));
            }
        } catch (e) {
            console.warn('⚠️ No se pudieron cargar los permisos (se usa el comportamiento por rol):', e.message || e);
        }
        return datos;
    }

    function actuales() {
        if (!datos) datos = leerLocal();
        return datos;
    }

    // Sin datos cargados devuelve null: quien pregunta decide el comportamiento por defecto.
    function puede(modulo, accion) {
        const d = actuales();
        if (!d) return null;
        if (d.esAdmin) return true;
        const p = d.permisos[modulo];
        return !!(p && p[accion || 'ver']);
    }

    function limpiar() { datos = null; intentado = false; localStorage.removeItem(LS); }

    // ¿Alguno de los módulos? "historia_clinica,laboratorio" o "caja:editar". Sin permisos cargados → true (comportamiento anterior).
    function alguno(lista) {
        const d = actuales();
        if (!d || d.esAdmin) return true;
        return String(lista || '').split(',').map(x => x.trim()).filter(Boolean).some(x => {
            const [m, a] = x.split(':'); return puede(m, a || 'ver') === true;
        });
    }
    // Oculta en una pantalla lo que el rol no debe ver: [data-permiso="m1,m2"] se muestra si tiene alguno;
    // [data-permiso-sin="m"] solo si NO lo tiene (textos alternativos). Lo llama el router al cargar cada vista.
    function aplicar(raiz) {
        const r = raiz || document;
        r.querySelectorAll('[data-permiso]').forEach(el => { if (!alguno(el.dataset.permiso)) { el.hidden = true; el.style.display = 'none'; el.dataset.ocultoPorPermiso = '1'; } });
        r.querySelectorAll('[data-permiso-sin]').forEach(el => { if (alguno(el.dataset.permisoSin)) { el.hidden = true; el.style.display = 'none'; } });
    }
    // Vista del router → módulo de permisos (null = libre para cualquier usuario con sesión)
    const VISTA_MODULO = { pacientes: 'pacientes', historia_clinica: 'historia_clinica', odontograma: 'historia_clinica', tratamientos: 'historia_clinica',
        citas: 'agenda', inventario: 'inventario', caja: 'caja', pagos: 'caja', facturacion: 'facturacion', gastos: 'gastos', contabilidad: 'contabilidad',
        kpi: 'reportes', reportes: 'reportes', comisiones: 'comisiones', nomina: 'nomina', crm: 'crm', usuarios: 'personal', sucursales: 'sucursales', roles: 'roles' };
    // ¿Puede abrir la vista? Sin permisos cargados devuelve null (el router usa la regla anterior por rol).
    function vista(v) {
        const m = VISTA_MODULO[v]; if (!m) return true;
        return puede(m, 'ver');
    }
    // Muestra u oculta lo marcado con data-modulo="m1,m2" (alguno basta). Lo llama el dashboard.
    function aplicarModulos(raiz) {
        const d = actuales();
        // Servidor todavía sin la versión 4.12 (la app se actualiza antes que el servidor, que espera a las 23:30):
        // sin permisos no existen Contabilidad ni Roles en el servidor → se ocultan sus tarjetas; lo demás, por rol como siempre.
        if (!d) { (raiz || document).querySelectorAll('[data-modulo="contabilidad"],[data-modulo="roles"]').forEach(el => el.remove()); return; }
        if (d.esAdmin) return;
        (raiz || document).querySelectorAll('[data-modulo]').forEach(el => {
            const ok = el.dataset.modulo.split(',').some(m => puede(m.trim(), 'ver') === true);
            if (ok) el.style.setProperty('display', el.tagName === 'SECTION' ? 'block' : 'flex', 'important');
            else el.remove();
        });
        (raiz || document).querySelectorAll('section[data-modulos-hijos]').forEach(sec => {
            if (sec.querySelector('[data-modulo]')) sec.style.setProperty('display', 'block', 'important'); else sec.remove();
        });
    }

    window.ametraPermisos = { cargar, asegurar, puede, actuales, limpiar, alguno, aplicar, vista, aplicarModulos, VISTA_MODULO };
})();

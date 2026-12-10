// AMETRA Advanced · Fechas para parámetros sql.Date (auditoría 2026-11-27).
// El driver (useUTC:false) interpreta el texto 'AAAA-MM-DD' como medianoche UTC y en Ecuador (UTC-5) guardaba/filtraba UN DÍA MENOS.
// fechaSQL convierte el texto a una fecha LOCAL; un Date se respeta; vacío → null.
function fechaSQL(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : v;
    const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(v); return isNaN(d) ? null : d;
}
module.exports = { fechaSQL };

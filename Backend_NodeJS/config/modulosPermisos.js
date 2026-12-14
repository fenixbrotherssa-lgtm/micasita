// ==========================================================
// AMETRA-OS — CATÁLOGO DE MÓDULOS PARA ROLES Y PERMISOS (2026-12-14, portado de AMETRA Advanced)
// Los mismos IDs usa la app (js/core/permisos.js y el router). soloAdmin = por defecto solo el Administrador
// (como era antes: Ingresos y gastos, Reportes, Comisiones, Nómina, CRM, Personal, Sucursales…); se puede
// conceder a otro rol o a un usuario puntual en Roles y permisos. El Administrador (rol 1) siempre tiene todo.
// ==========================================================
const ID_ROL_ADMIN = 1;
const ROLES_SISTEMA = [1, 2, 3];
const ACCIONES = ['ver', 'crear', 'editar', 'eliminar'];

const MODULOS = [
    { id: 'pacientes',        nombre: 'Pacientes',                    grupo: 'Clínica',        icono: 'fa-users',               detalle: 'Ficha del paciente, datos personales y búsqueda' },
    { id: 'historia_clinica', nombre: 'Historia clínica y odontograma', grupo: 'Clínica',      icono: 'fa-tooth',               detalle: 'Historia, odontograma, planes de tratamiento, recetas, certificados y órdenes' },
    { id: 'agenda',           nombre: 'Agenda',                       grupo: 'Clínica',        icono: 'fa-calendar-check',      detalle: 'Citas y agenda del día' },
    { id: 'inventario',       nombre: 'Inventario',                   grupo: 'Operación',      icono: 'fa-boxes-stacked',       detalle: 'Insumos, asignación a doctores y salidas' },
    { id: 'caja',             nombre: 'Caja y cobros',                grupo: 'Finanzas',       icono: 'fa-cash-register',       detalle: 'Apertura, cobros, abonos y cierre de caja' },
    { id: 'facturacion',      nombre: 'Facturación electrónica',      grupo: 'Finanzas',       icono: 'fa-file-invoice-dollar', detalle: 'Facturas al SRI y recibos' },
    { id: 'gastos',           nombre: 'Ingresos y gastos',            grupo: 'Finanzas',       icono: 'fa-money-bill-transfer', detalle: 'Egresos, proveedores y rubros', soloAdmin: true },
    { id: 'contabilidad',     nombre: 'Contabilidad y ATS',           grupo: 'Finanzas',       icono: 'fa-scale-balanced',      detalle: 'Libros, balances, periodos, compras SRI y ATS', soloAdmin: true },
    { id: 'reportes',         nombre: 'Reportes KPI',                 grupo: 'Finanzas',       icono: 'fa-chart-line',          detalle: 'Estadísticas y reportes', soloAdmin: true },
    { id: 'comisiones',       nombre: 'Comisiones',                   grupo: 'Finanzas',       icono: 'fa-hand-holding-usd',    detalle: '% por doctor y liquidaciones', soloAdmin: true },
    { id: 'nomina',           nombre: 'Nómina',                       grupo: 'Finanzas',       icono: 'fa-id-badge',            detalle: 'Rol de pagos, IESS y beneficios', soloAdmin: true },
    { id: 'crm',              nombre: 'CRM y marketing',              grupo: 'Finanzas',       icono: 'fa-heart',               detalle: 'Recurrencia, cumpleaños y demografía', soloAdmin: true },
    { id: 'personal',         nombre: 'Personal (usuarios)',          grupo: 'Administración', icono: 'fa-user-md',             detalle: 'Usuarios del sistema', soloAdmin: true },
    { id: 'sucursales',       nombre: 'Sucursales',                   grupo: 'Administración', icono: 'fa-clinic-medical',      detalle: 'Datos de la clínica y sedes', soloAdmin: true },
    { id: 'convenios',        nombre: 'Convenios y seguros',          grupo: 'Administración', icono: 'fa-shield-heart',        detalle: 'Gestión de convenios', soloAdmin: true },
    { id: 'cuotas',           nombre: 'Cobros en línea y cuotas',     grupo: 'Administración', icono: 'fa-credit-card',         detalle: 'Panel de cuotas y enlaces de pago', soloAdmin: true },
    { id: 'roles',            nombre: 'Roles y permisos',             grupo: 'Administración', icono: 'fa-user-shield',         detalle: 'Roles, permisos y excepciones por usuario', soloAdmin: true }
];

const existeModulo = id => MODULOS.some(m => m.id === id);

module.exports = { MODULOS, ACCIONES, ID_ROL_ADMIN, ROLES_SISTEMA, existeModulo };

// ==========================================================
// AMETRA-OS — ROLES Y PERMISOS CON EXCEPCIONES + AUDITORÍA DEL SISTEMA (2026-12-14, portado de AMETRA Advanced)
// Aditiva e idempotente. Los roles 2 (Asistente) y 3 (Médico) conservan EXACTAMENTE el acceso que tenían:
// todos los módulos que no eran solo del Administrador. Solo se siembran filas que falten (lo que el
// administrador ya ajustó se respeta; un módulo nuevo entra con su valor por defecto).
// ==========================================================
const { sql } = require('../config/db');
const { MODULOS, ROLES_SISTEMA, ID_ROL_ADMIN } = require('../config/modulosPermisos');

const existeTabla = async (pool, n) => (await pool.request().input('n', sql.NVarChar, n).query('SELECT 1 FROM sys.tables WHERE name = @n')).recordset.length > 0;
const existeColumna = async (pool, t, c) => (await pool.request().input('t', sql.NVarChar, t).input('c', sql.NVarChar, c)
    .query('SELECT 1 FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id WHERE t.name = @t AND c.name = @c')).recordset.length > 0;
async function paso(nombre, fn) { try { await fn(); } catch (e) { console.error(`❌ [Schema permisos]: Error en paso "${nombre}":`, e.message); } }

async function ensureSchemaPermisos(pool) {
    await paso('Roles columnas', async () => {
        if (!(await existeColumna(pool, 'Roles', 'Es_Sistema'))) {
            await pool.request().query(`ALTER TABLE Roles ADD Es_Sistema BIT NOT NULL CONSTRAINT DF_Roles_EsSistema DEFAULT 0`);
            await pool.request().query(`UPDATE Roles SET Es_Sistema = 1 WHERE ID_Rol IN (${ROLES_SISTEMA.join(',')})`);
            console.log('   ➕ Roles.Es_Sistema');
        }
        if (!(await existeColumna(pool, 'Roles', 'Activo'))) { await pool.request().query(`ALTER TABLE Roles ADD Activo BIT NOT NULL CONSTRAINT DF_Roles_Activo DEFAULT 1`); console.log('   ➕ Roles.Activo'); }
        if (!(await existeColumna(pool, 'Roles', 'Detalle'))) await pool.request().query(`ALTER TABLE Roles ADD Detalle NVARCHAR(250) NULL`);
        if (!(await existeColumna(pool, 'Roles', 'Color'))) await pool.request().query(`ALTER TABLE Roles ADD Color NVARCHAR(20) NULL`);
        if (!(await existeColumna(pool, 'Roles', 'Fecha_Creacion'))) await pool.request().query(`ALTER TABLE Roles ADD Fecha_Creacion DATETIME NULL CONSTRAINT DF_Roles_Fecha DEFAULT GETDATE()`);
    });
    await paso('Permisos_Rol', async () => {
        if (await existeTabla(pool, 'Permisos_Rol')) return;
        await pool.request().query(`CREATE TABLE Permisos_Rol (
            ID_Rol INT NOT NULL, Modulo NVARCHAR(60) NOT NULL, Ver BIT NOT NULL DEFAULT 0, Crear BIT NOT NULL DEFAULT 0,
            Editar BIT NOT NULL DEFAULT 0, Eliminar BIT NOT NULL DEFAULT 0, Fecha_Modificacion DATETIME NOT NULL DEFAULT GETDATE(),
            ID_Usuario_Modifica INT NULL, CONSTRAINT PK_Permisos_Rol PRIMARY KEY (ID_Rol, Modulo))`);
        console.log('   ➕ Permisos_Rol');
    });
    // Excepciones por usuario: NULL = hereda del rol; 1 = concede; 0 = quita.
    await paso('Permisos_Usuario', async () => {
        if (await existeTabla(pool, 'Permisos_Usuario')) return;
        await pool.request().query(`CREATE TABLE Permisos_Usuario (
            ID_Usuario INT NOT NULL, Modulo NVARCHAR(60) NOT NULL, Ver BIT NULL, Crear BIT NULL, Editar BIT NULL, Eliminar BIT NULL,
            Fecha_Modificacion DATETIME NOT NULL DEFAULT GETDATE(), ID_Usuario_Modifica INT NULL,
            CONSTRAINT PK_Permisos_Usuario PRIMARY KEY (ID_Usuario, Modulo))`);
        console.log('   ➕ Permisos_Usuario');
    });
    await paso('Semilla de permisos', async () => {
        let n = 0;
        for (const idRol of ROLES_SISTEMA.filter(r => r !== ID_ROL_ADMIN)) {
            if (!(await pool.request().input('r', sql.Int, idRol).query('SELECT 1 FROM Roles WHERE ID_Rol = @r')).recordset.length) continue;
            for (const m of MODULOS) {
                const v = m.soloAdmin ? 0 : 1;
                const r = await pool.request().input('r', sql.Int, idRol).input('m', sql.NVarChar, m.id).input('v', sql.Bit, v)
                    .query(`IF NOT EXISTS (SELECT 1 FROM Permisos_Rol WHERE ID_Rol = @r AND Modulo = @m)
                            BEGIN INSERT INTO Permisos_Rol (ID_Rol, Modulo, Ver, Crear, Editar, Eliminar) VALUES (@r, @m, @v, @v, @v, @v); SELECT 1 AS ins; END`);
                if (r.recordset && r.recordset.length) n++;
            }
        }
        if (n) console.log(`   🌱 Permisos por defecto sembrados: ${n}`);
    });
    await paso('Auditoria_Sistema', async () => {
        if (await existeTabla(pool, 'Auditoria_Sistema')) return;
        await pool.request().query(`CREATE TABLE Auditoria_Sistema (
            ID_Auditoria BIGINT IDENTITY(1,1) PRIMARY KEY, Fecha DATETIME NOT NULL DEFAULT GETDATE(), ID_Usuario INT NULL, ID_Clinica INT NULL,
            Accion NVARCHAR(60) NOT NULL, Entidad NVARCHAR(60) NOT NULL, ID_Entidad NVARCHAR(60) NULL, Detalle NVARCHAR(MAX) NULL, IP NVARCHAR(60) NULL);
            CREATE INDEX IX_Auditoria_Sistema_Fecha ON Auditoria_Sistema (Fecha DESC);`);
        console.log('   ➕ Auditoria_Sistema');
    });
}

module.exports = { ensureSchemaPermisos };

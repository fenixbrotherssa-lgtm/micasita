// ==========================================================
// AMETRA-OS — CONTABILIDAD DE PARTIDA DOBLE + COMPRAS SRI / ATS (2026-12-14)
// ----------------------------------------------------------
// Portado de AMETRA Advanced (A21 contabilidad y A46 compras con sustento / ATS).
// Migración aditiva e idempotente: solo crea tablas, columnas, índices y el trigger de
// "Gastos" (archiva lo borrado y bloquea borrar en un periodo contable CERRADO).
// Se llama al final de ensureSchemaExtendida (server.js → connectWithRetry).
// ==========================================================
const { sql } = require('../config/db');

async function existeTabla(pool, nombre) {
    const r = await pool.request().input('n', sql.NVarChar, nombre).query('SELECT 1 FROM sys.tables WHERE name = @n');
    return r.recordset.length > 0;
}
async function existeColumna(pool, tabla, columna) {
    const r = await pool.request().input('t', sql.NVarChar, tabla).input('c', sql.NVarChar, columna)
        .query('SELECT 1 FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id WHERE t.name = @t AND c.name = @c');
    return r.recordset.length > 0;
}
async function paso(nombre, fn) {
    try { await fn(); } catch (e) { console.error(`❌ [Schema contabilidad]: Error en paso "${nombre}":`, e.message); }
}

async function ensureSchemaContabilidad(pool) {
    await paso('A21 contabilidad', async () => {
        const tablas = {
            PlanCuentas: `CREATE TABLE PlanCuentas (
                CuentaID INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NULL,          -- NULL = de toda la empresa
                Codigo NVARCHAR(30) NOT NULL, Nombre NVARCHAR(200) NOT NULL,
                Tipo NVARCHAR(20) NOT NULL, Naturaleza NVARCHAR(10) NOT NULL, CuentaPadreID INT NULL, Nivel INT NOT NULL DEFAULT 1,
                EsMovimiento BIT NOT NULL DEFAULT 1, Estado BIT NOT NULL DEFAULT 1, FechaCreacion DATETIME DEFAULT GETDATE(),
                CONSTRAINT CK_PlanCuentas_Tipo CHECK (Tipo IN ('ACTIVO','PASIVO','PATRIMONIO','INGRESO','GASTO')),
                CONSTRAINT CK_PlanCuentas_Nat CHECK (Naturaleza IN ('DEUDORA','ACREEDORA')));
                CREATE UNIQUE INDEX UQ_PlanCuentas_Codigo ON PlanCuentas(ID_Clinica, Codigo);`,
            AsientoContable: `CREATE TABLE AsientoContable (
                AsientoID INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NOT NULL, Numero INT NOT NULL, Fecha DATE NOT NULL,
                TipoDocumento NVARCHAR(30) NULL, Referencia NVARCHAR(80) NULL, Glosa NVARCHAR(500) NOT NULL,
                Origen NVARCHAR(20) NOT NULL DEFAULT 'MANUAL', OrigenID INT NULL,
                TotalDebe DECIMAL(18,2) NOT NULL DEFAULT 0, TotalHaber DECIMAL(18,2) NOT NULL DEFAULT 0,
                Estado NVARCHAR(12) NOT NULL DEFAULT 'CONFIRMADO', RevierteAsientoID INT NULL,
                UsuarioID INT NULL, NombreUsuario NVARCHAR(100) NULL, FechaCreacion DATETIME NOT NULL DEFAULT GETDATE(),
                AnuladoPor NVARCHAR(100) NULL, FechaAnulacion DATETIME NULL, MotivoAnulacion NVARCHAR(300) NULL,
                CONSTRAINT CK_Asiento_Estado CHECK (Estado IN ('CONFIRMADO','ANULADO')),
                CONSTRAINT CK_Asiento_Cuadrado CHECK (TotalDebe = TotalHaber));
                CREATE UNIQUE INDEX UQ_Asiento_Numero ON AsientoContable(ID_Clinica, Numero);
                CREATE INDEX IX_Asiento_Clinica_Fecha ON AsientoContable(ID_Clinica, Fecha);
                CREATE UNIQUE INDEX UQ_Asiento_OrigenVivo ON AsientoContable(ID_Clinica, Origen, OrigenID)
                    WHERE Estado = 'CONFIRMADO' AND OrigenID IS NOT NULL AND Origen <> 'MANUAL';`,
            AsientoDetalle: `CREATE TABLE AsientoDetalle (
                DetalleID INT IDENTITY(1,1) PRIMARY KEY, AsientoID INT NOT NULL, CuentaID INT NOT NULL,
                Codigo NVARCHAR(30) NOT NULL, CuentaNombre NVARCHAR(200) NOT NULL,     -- copia histórica
                Debe DECIMAL(18,2) NOT NULL DEFAULT 0, Haber DECIMAL(18,2) NOT NULL DEFAULT 0, Glosa NVARCHAR(300) NULL,
                Orden INT NOT NULL DEFAULT 0, Area NVARCHAR(30) NULL,                    -- área de servicio (resultados por área)
                CONSTRAINT FK_AsientoDetalle_Asiento FOREIGN KEY (AsientoID) REFERENCES AsientoContable(AsientoID),
                CONSTRAINT FK_AsientoDetalle_Cuenta FOREIGN KEY (CuentaID) REFERENCES PlanCuentas(CuentaID),
                CONSTRAINT CK_AsientoDetalle_Lado CHECK (Debe >= 0 AND Haber >= 0 AND NOT (Debe > 0 AND Haber > 0)));
                CREATE INDEX IX_AsientoDetalle_Asiento ON AsientoDetalle(AsientoID);
                CREATE INDEX IX_AsientoDetalle_Cuenta ON AsientoDetalle(CuentaID);`,
            ConfiguracionContable: `CREATE TABLE ConfiguracionContable (
                ConfigID INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NULL, Clave NVARCHAR(40) NOT NULL, CuentaID INT NOT NULL,
                Descripcion NVARCHAR(200) NULL,
                CONSTRAINT FK_ConfigContable_Cuenta FOREIGN KEY (CuentaID) REFERENCES PlanCuentas(CuentaID));
                CREATE UNIQUE INDEX UQ_ConfigContable ON ConfiguracionContable(ID_Clinica, Clave);`,
            PeriodosContables: `CREATE TABLE PeriodosContables (
                PeriodoID INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NOT NULL, Anio INT NOT NULL, Mes INT NOT NULL,
                Estado NVARCHAR(10) NOT NULL DEFAULT 'CERRADO', FechaCierre DATETIME NOT NULL DEFAULT GETDATE(),
                NombreUsuario NVARCHAR(100) NULL, Observacion NVARCHAR(300) NULL,
                FechaReapertura DATETIME NULL, ReabiertoPor NVARCHAR(100) NULL, MotivoReapertura NVARCHAR(300) NULL,
                CONSTRAINT CK_Periodos_Mes CHECK (Mes BETWEEN 1 AND 12), CONSTRAINT CK_Periodos_Estado CHECK (Estado IN ('CERRADO','ABIERTO')));
                CREATE UNIQUE INDEX UQ_PeriodosContables ON PeriodosContables(ID_Clinica, Anio, Mes);`,
            Contabilidad_Config: `CREATE TABLE Contabilidad_Config (
                ID_Clinica INT NOT NULL, Clave VARCHAR(40) NOT NULL, Valor NVARCHAR(400) NULL,
                Fecha_Actualizacion DATETIME NOT NULL DEFAULT GETDATE(), Actualizado_Por NVARCHAR(100) NULL,
                CONSTRAINT PK_Contabilidad_Config PRIMARY KEY (ID_Clinica, Clave))`,
            Gastos_Eliminados: `CREATE TABLE Gastos_Eliminados (
                ID_Eliminado INT IDENTITY(1,1) PRIMARY KEY, ID_Gasto INT NOT NULL, ID_Clinica INT NULL, ID_Usuario INT NULL,
                Tipo NVARCHAR(50) NULL, Categoria NVARCHAR(100) NULL, Monto DECIMAL(18,2) NULL, Descripcion NVARCHAR(MAX) NULL,
                Fecha DATETIME NULL, Metodo_Pago NVARCHAR(50) NULL, Referencia NVARCHAR(200) NULL,
                Fecha_Eliminacion DATETIME NOT NULL DEFAULT GETDATE(), Usuario_SQL NVARCHAR(128) NULL, Aplicacion NVARCHAR(128) NULL)`
        };
        for (const [t, ddl] of Object.entries(tablas)) if (!(await existeTabla(pool, t))) { await pool.request().query(ddl); console.log(`   ➕ ${t}`); }
        if (!(await existeColumna(pool, 'Gastos_Categorias', 'ID_Cuenta_Contable'))) { await pool.request().query('ALTER TABLE Gastos_Categorias ADD ID_Cuenta_Contable INT NULL'); console.log('   ➕ Gastos_Categorias.ID_Cuenta_Contable'); }

        // Un gasto borrado queda archivado (quién/cuándo) y NO se puede borrar uno de un periodo contable CERRADO.
        await pool.request().query(`CREATE OR ALTER TRIGGER TR_Gastos_Eliminar ON Gastos AFTER DELETE AS
            BEGIN
                SET NOCOUNT ON;
                IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
                IF EXISTS (SELECT 1 FROM deleted d JOIN PeriodosContables p ON p.ID_Clinica = d.ID_Clinica
                           AND p.Anio = YEAR(d.Fecha) AND p.Mes = MONTH(d.Fecha) WHERE p.Estado = 'CERRADO')
                    THROW 51021, N'El movimiento pertenece a un periodo contable CERRADO: no se puede eliminar. Pida al contador un asiento de ajuste o que reabra el periodo.', 1;
                INSERT INTO Gastos_Eliminados (ID_Gasto, ID_Clinica, ID_Usuario, Tipo, Categoria, Monto, Descripcion, Fecha, Metodo_Pago, Referencia, Usuario_SQL, Aplicacion)
                SELECT d.ID_Gasto, d.ID_Clinica, d.ID_Usuario, d.Tipo, d.Categoria, d.Monto, d.Descripcion, d.Fecha, d.Metodo_Pago, d.Referencia, SUSER_SNAME(), APP_NAME()
                FROM deleted d;
            END`);

        // Plan de cuentas inicial (NIIF para PYMES, adaptado a un establecimiento de salud). El contador lo edita.
        const plan = await pool.request().query('SELECT COUNT(*) AS n FROM PlanCuentas WHERE ID_Clinica IS NULL');
        if (!plan.recordset[0].n) {
            const C = [
                ['1', 'ACTIVO', 'ACTIVO', 'DEUDORA', 0], ['1.1', 'ACTIVO CORRIENTE', 'ACTIVO', 'DEUDORA', 0],
                ['1.1.01', 'CAJA GENERAL', 'ACTIVO', 'DEUDORA', 1], ['1.1.02', 'CAJA CHICA', 'ACTIVO', 'DEUDORA', 1], ['1.1.03', 'BANCOS', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.04', 'CUENTAS POR COBRAR PACIENTES', 'ACTIVO', 'DEUDORA', 1], ['1.1.05', 'CUENTAS POR COBRAR CONVENIOS Y ASEGURADORAS', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.06', '(-) PROVISIÓN CUENTAS INCOBRABLES', 'ACTIVO', 'ACREEDORA', 1], ['1.1.07', 'CRÉDITO TRIBUTARIO IVA', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.08', 'CRÉDITO TRIBUTARIO RENTA (RETENCIONES QUE NOS HACEN)', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.09', 'INVENTARIO DE MEDICAMENTOS E INSUMOS MÉDICOS', 'ACTIVO', 'DEUDORA', 1], ['1.1.10', 'ANTICIPOS A PROVEEDORES', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.11', 'TARJETAS DE CRÉDITO Y DÉBITO POR COBRAR', 'ACTIVO', 'DEUDORA', 1], ['1.1.12', 'ANTICIPOS Y PRÉSTAMOS A EMPLEADOS', 'ACTIVO', 'DEUDORA', 1],
                ['1.1.99', 'PARTIDAS PENDIENTES DE CLASIFICAR', 'ACTIVO', 'DEUDORA', 1],
                ['1.2', 'ACTIVO NO CORRIENTE', 'ACTIVO', 'DEUDORA', 0], ['1.2.01', 'EQUIPO MÉDICO', 'ACTIVO', 'DEUDORA', 1],
                ['1.2.02', 'MUEBLES, ENSERES Y EQUIPO DE OFICINA', 'ACTIVO', 'DEUDORA', 1], ['1.2.03', 'EQUIPO DE CÓMPUTO', 'ACTIVO', 'DEUDORA', 1],
                ['1.2.04', 'EDIFICIOS E INSTALACIONES', 'ACTIVO', 'DEUDORA', 1], ['1.2.05', '(-) DEPRECIACIÓN ACUMULADA', 'ACTIVO', 'ACREEDORA', 1],
                ['1.2.06', 'ACTIVOS INTANGIBLES (SOFTWARE, LICENCIAS)', 'ACTIVO', 'DEUDORA', 1],
                ['2', 'PASIVO', 'PASIVO', 'ACREEDORA', 0], ['2.1', 'PASIVO CORRIENTE', 'PASIVO', 'ACREEDORA', 0],
                ['2.1.01', 'CUENTAS POR PAGAR PROVEEDORES', 'PASIVO', 'ACREEDORA', 1], ['2.1.02', 'IVA COBRADO / POR PAGAR (SRI)', 'PASIVO', 'ACREEDORA', 1],
                ['2.1.03', 'RETENCIONES EN LA FUENTE POR PAGAR (RENTA)', 'PASIVO', 'ACREEDORA', 1], ['2.1.04', 'RETENCIONES DE IVA POR PAGAR', 'PASIVO', 'ACREEDORA', 1],
                ['2.1.05', 'SUELDOS Y BENEFICIOS POR PAGAR', 'PASIVO', 'ACREEDORA', 1], ['2.1.06', 'IESS POR PAGAR', 'PASIVO', 'ACREEDORA', 1],
                ['2.1.07', 'IMPUESTO A LA RENTA POR PAGAR', 'PASIVO', 'ACREEDORA', 1], ['2.1.08', 'ANTICIPOS DE PACIENTES', 'PASIVO', 'ACREEDORA', 1],
                ['2.1.09', 'HONORARIOS Y COMISIONES MÉDICAS POR PAGAR', 'PASIVO', 'ACREEDORA', 1], ['2.1.10', 'INGRESOS DE INVENTARIO POR LIQUIDAR', 'PASIVO', 'ACREEDORA', 1],
                ['2.1.11', 'OBLIGACIONES BANCARIAS CORTO PLAZO', 'PASIVO', 'ACREEDORA', 1],
                ['2.2', 'PASIVO NO CORRIENTE', 'PASIVO', 'ACREEDORA', 0], ['2.2.01', 'OBLIGACIONES BANCARIAS LARGO PLAZO', 'PASIVO', 'ACREEDORA', 1],
                ['3', 'PATRIMONIO', 'PATRIMONIO', 'ACREEDORA', 0], ['3.1', 'CAPITAL', 'PATRIMONIO', 'ACREEDORA', 0],
                ['3.1.01', 'CAPITAL SOCIAL', 'PATRIMONIO', 'ACREEDORA', 1], ['3.1.02', 'APORTES FUTURAS CAPITALIZACIONES', 'PATRIMONIO', 'ACREEDORA', 1],
                ['3.1.03', '(-) RETIROS DEL PROPIETARIO', 'PATRIMONIO', 'DEUDORA', 1], ['3.2', 'RESULTADOS', 'PATRIMONIO', 'ACREEDORA', 0],
                ['3.2.01', 'RESULTADOS ACUMULADOS', 'PATRIMONIO', 'ACREEDORA', 1], ['3.2.02', 'UTILIDAD DEL EJERCICIO', 'PATRIMONIO', 'ACREEDORA', 1],
                ['3.2.03', '(-) PÉRDIDA DEL EJERCICIO', 'PATRIMONIO', 'DEUDORA', 1],
                ['4', 'INGRESOS', 'INGRESO', 'ACREEDORA', 0], ['4.1', 'INGRESOS OPERACIONALES (SERVICIOS DE SALUD)', 'INGRESO', 'ACREEDORA', 0],
                ['4.1.01', 'INGRESOS POR CONSULTAS Y ATENCIÓN MÉDICA', 'INGRESO', 'ACREEDORA', 1], ['4.1.02', 'INGRESOS POR ODONTOLOGÍA', 'INGRESO', 'ACREEDORA', 1],
                ['4.1.03', 'INGRESOS POR HOSPITALIZACIÓN', 'INGRESO', 'ACREEDORA', 1], ['4.1.04', 'INGRESOS POR EMERGENCIA Y PROCEDIMIENTOS', 'INGRESO', 'ACREEDORA', 1],
                ['4.1.05', 'INGRESOS POR LABORATORIO CLÍNICO', 'INGRESO', 'ACREEDORA', 1], ['4.1.06', 'INGRESOS POR IMAGEN', 'INGRESO', 'ACREEDORA', 1],
                ['4.1.07', 'INGRESOS POR CIRUGÍA Y QUIRÓFANO', 'INGRESO', 'ACREEDORA', 1], ['4.1.08', 'VENTAS DE FARMACIA, MEDICAMENTOS E INSUMOS', 'INGRESO', 'ACREEDORA', 1],
                ['4.1.09', '(-) DESCUENTOS Y DEVOLUCIONES EN VENTAS', 'INGRESO', 'DEUDORA', 1],
                ['4.2', 'OTROS INGRESOS', 'INGRESO', 'ACREEDORA', 0], ['4.2.01', 'INTERESES GANADOS', 'INGRESO', 'ACREEDORA', 1],
                ['4.2.02', 'OTROS INGRESOS NO OPERACIONALES', 'INGRESO', 'ACREEDORA', 1], ['4.2.03', 'SOBRANTES DE INVENTARIO', 'INGRESO', 'ACREEDORA', 1],
                ['4.2.04', 'DONACIONES RECIBIDAS', 'INGRESO', 'ACREEDORA', 1], ['4.2.05', 'SOBRANTES DE CAJA', 'INGRESO', 'ACREEDORA', 1],
                ['5', 'COSTOS Y GASTOS', 'GASTO', 'DEUDORA', 0], ['5.1', 'COSTOS DE OPERACIÓN', 'GASTO', 'DEUDORA', 0],
                ['5.1.01', 'COSTO DE VENTAS DE FARMACIA', 'GASTO', 'DEUDORA', 1], ['5.1.02', 'MEDICAMENTOS E INSUMOS APLICADOS A PACIENTES', 'GASTO', 'DEUDORA', 1],
                ['5.1.03', 'INSUMOS MÉDICOS Y ODONTOLÓGICOS (COMPRAS DIRECTAS)', 'GASTO', 'DEUDORA', 1], ['5.1.04', 'MERMAS, VENCIDOS Y PÉRDIDAS DE INVENTARIO', 'GASTO', 'DEUDORA', 1],
                ['5.1.05', 'HONORARIOS Y COMISIONES MÉDICAS', 'GASTO', 'DEUDORA', 1], ['5.1.06', 'SERVICIOS DE LABORATORIO E IMAGEN CONTRATADOS', 'GASTO', 'DEUDORA', 1],
                ['5.2', 'GASTOS OPERACIONALES', 'GASTO', 'DEUDORA', 0], ['5.2.01', 'SUELDOS Y SALARIOS', 'GASTO', 'DEUDORA', 1],
                ['5.2.02', 'BENEFICIOS SOCIALES', 'GASTO', 'DEUDORA', 1], ['5.2.03', 'APORTE PATRONAL IESS', 'GASTO', 'DEUDORA', 1],
                ['5.2.04', 'SERVICIOS BÁSICOS Y COMUNICACIONES', 'GASTO', 'DEUDORA', 1], ['5.2.05', 'ARRIENDOS', 'GASTO', 'DEUDORA', 1],
                ['5.2.06', 'SUMINISTROS DE OFICINA Y LIMPIEZA', 'GASTO', 'DEUDORA', 1], ['5.2.07', 'MANTENIMIENTO Y REPARACIONES', 'GASTO', 'DEUDORA', 1],
                ['5.2.08', 'GASTO DEPRECIACIÓN', 'GASTO', 'DEUDORA', 1], ['5.2.09', 'LAVANDERÍA Y ESTERILIZACIÓN', 'GASTO', 'DEUDORA', 1],
                ['5.2.10', 'PUBLICIDAD Y MARKETING', 'GASTO', 'DEUDORA', 1], ['5.2.11', 'HONORARIOS PROFESIONALES (NO MÉDICOS)', 'GASTO', 'DEUDORA', 1],
                ['5.2.12', 'COMISIONES BANCARIAS Y DE TARJETAS', 'GASTO', 'DEUDORA', 1], ['5.2.13', 'MANEJO DE DESECHOS SANITARIOS', 'GASTO', 'DEUDORA', 1],
                ['5.2.14', 'SOFTWARE Y LICENCIAS', 'GASTO', 'DEUDORA', 1], ['5.2.15', 'MOVILIZACIÓN, VIÁTICOS Y ENVÍOS', 'GASTO', 'DEUDORA', 1],
                ['5.2.16', 'ALIMENTACIÓN', 'GASTO', 'DEUDORA', 1], ['5.2.17', 'FALTANTES DE CAJA', 'GASTO', 'DEUDORA', 1],
                ['5.2.99', 'OTROS GASTOS', 'GASTO', 'DEUDORA', 1]
            ];
            for (const [cod, nom, tipo, nat, mov] of C) {
                await pool.request().input('c', sql.NVarChar(30), cod).input('n', sql.NVarChar(200), nom).input('t', sql.NVarChar(20), tipo)
                    .input('na', sql.NVarChar(10), nat).input('m', sql.Bit, mov).input('nv', sql.Int, cod.split('.').length)
                    .query('INSERT INTO PlanCuentas (ID_Clinica, Codigo, Nombre, Tipo, Naturaleza, EsMovimiento, Nivel) VALUES (NULL, @c, @n, @t, @na, @m, @nv)');
            }
            await pool.request().query(`UPDATE c SET CuentaPadreID = p.CuentaID FROM PlanCuentas c
                CROSS APPLY (SELECT TOP 1 x.CuentaID FROM PlanCuentas x WHERE x.ID_Clinica IS NULL AND LEN(x.Codigo) < LEN(c.Codigo)
                             AND c.Codigo LIKE x.Codigo + '.%' ORDER BY LEN(x.Codigo) DESC) p WHERE c.ID_Clinica IS NULL`);
            console.log(`   ➕ Plan de cuentas inicial (${C.length} cuentas)`);
        }
        // Cuentas de los asientos automáticos (solo agrega las claves que falten)
        const claves = [
            ['TESORERIA_EFECTIVO', '1.1.01', 'Cobros y pagos en efectivo'],
            ['TESORERIA_TRANSFERENCIA', '1.1.03', 'Transferencias y depósitos bancarios'],
            ['TESORERIA_TARJETA', '1.1.11', 'Tarjetas y pagos en línea (hasta que el banco acredite)'],
            ['CXC_CLIENTES', '1.1.04', 'Facturas manuales sin cobro en caja (por cobrar)'],
            ['INGRESO_CONSULTAS', '4.1.01', 'Consultas y atención de medicina general y especialidades'],
            ['INGRESO_ODONTOLOGIA', '4.1.02', 'Tratamientos odontológicos'],
            ['INGRESO_HOSPITALIZACION', '4.1.03', 'Cuentas de hospitalización'],
            ['INGRESO_EMERGENCIA', '4.1.04', 'Emergencia, triaje y procedimientos de enfermería'],
            ['INGRESO_LABORATORIO', '4.1.05', 'Laboratorio clínico'],
            ['INGRESO_IMAGEN', '4.1.06', 'Imagen (RX, ecografía, tomografía…)'],
            ['INGRESO_QUIROFANO', '4.1.07', 'Cirugías y uso de quirófano'],
            ['INGRESO_FARMACIA', '4.1.08', 'Ventas de farmacia y medicamentos cobrados al paciente'],
            ['INGRESO_OTROS', '4.2.02', 'Ingresos registrados en Ingresos y gastos'],
            ['IVA_VENTAS', '2.1.02', 'IVA cobrado en ventas'],
            ['IVA_COMPRAS', '1.1.07', 'Crédito tributario IVA en compras'],
            ['PROVEEDORES', '2.1.01', 'Compras a crédito por pagar'],
            ['COMPRAS_CONTADO', '1.1.01', 'Con qué se pagan las compras de farmacia al contado'],
            ['INVENTARIO', '1.1.09', 'Inventario de medicamentos e insumos'],
            ['INVENTARIO_POR_LIQUIDAR', '2.1.10', 'Reposiciones de inventario sin documento de compra'],
            ['COSTO_FARMACIA', '5.1.01', 'Costo de lo vendido en farmacia'],
            ['COSTO_PACIENTES', '5.1.02', 'Medicamentos e insumos aplicados/dispensados a pacientes'],
            ['MERMAS', '5.1.04', 'Bajas, vencidos, roturas y ajustes negativos'],
            ['SOBRANTES', '4.2.03', 'Ajustes positivos de inventario'],
            ['DONACIONES', '4.2.04', 'Donaciones de medicamentos recibidas'],
            ['APERTURA_PATRIMONIO', '3.2.01', 'Contrapartida de los saldos de apertura'],
            ['GASTO_GENERAL', '5.2.99', 'Egresos cuya categoría no tiene cuenta asignada'],
            ['FALTANTES_CAJA', '5.2.17', 'Faltantes en el arqueo de caja'],
            ['SOBRANTES_CAJA', '4.2.05', 'Sobrantes en el arqueo de caja']
        ];
        for (const [k, cod, d] of claves) {
            await pool.request().input('k', sql.NVarChar(40), k).input('c', sql.NVarChar(30), cod).input('d', sql.NVarChar(200), d).query(`
                IF NOT EXISTS (SELECT 1 FROM ConfiguracionContable WHERE ID_Clinica IS NULL AND Clave = @k)
                INSERT INTO ConfiguracionContable (ID_Clinica, Clave, CuentaID, Descripcion)
                SELECT NULL, @k, CuentaID, @d FROM PlanCuentas WHERE ID_Clinica IS NULL AND Codigo = @c`);
        }
        // Cuenta sugerida para las categorías de gastos existentes (solo las que no tienen cuenta; el contador la cambia)
        const sug = [['%sueldo%', '5.2.01'], ['%n_mina%', '5.2.01'], ['%personal%', '5.2.01'], ['%arriendo%', '5.2.05'], ['%servicios b%', '5.2.04'],
            ['%insumo%', '5.1.03'], ['%resina%', '5.1.03'], ['%mantenim%', '5.2.07'], ['%papeler%', '5.2.06'], ['%comisi%', '5.1.05'],
            ['%env_o%', '5.2.15'], ['%vi_tico%', '5.2.15'], ['%alimenta%', '5.2.16'], ['%redes%', '5.2.10'], ['%publicidad%', '5.2.10'],
            ['%plan m_vil%', '5.2.04'], ['%internet%', '5.2.04'], ['%proveedor%', '2.1.01']];
        for (const [like, cod] of sug) {
            await pool.request().input('l', sql.NVarChar(60), like).input('c', sql.NVarChar(30), cod).query(`
                UPDATE g SET ID_Cuenta_Contable = p.CuentaID FROM Gastos_Categorias g
                JOIN PlanCuentas p ON p.ID_Clinica IS NULL AND p.Codigo = @c
                WHERE g.ID_Cuenta_Contable IS NULL AND g.Nombre_Categoria LIKE @l`);
        }
        // Categoría para pagar compras a crédito desde Ingresos y gastos (contra Cuentas por pagar).
        // El IDENTITY de Gastos_Categorias viene desfasado en bases heredadas: se alinea al máximo (no toca datos).
        await pool.request().query(`IF IDENT_CURRENT('Gastos_Categorias') < (SELECT ISNULL(MAX(ID_Categoria), 0) FROM Gastos_Categorias) DBCC CHECKIDENT ('Gastos_Categorias', RESEED) WITH NO_INFOMSGS`);
        await pool.request().query(`IF NOT EXISTS (SELECT 1 FROM Gastos_Categorias WHERE Nombre_Categoria = N'Pago a proveedores')
            INSERT INTO Gastos_Categorias (Nombre_Categoria, Activo, ID_Cuenta_Contable)
            SELECT N'Pago a proveedores', 1, CuentaID FROM PlanCuentas WHERE ID_Clinica IS NULL AND Codigo = '2.1.01'`);
    });

    // Kárdex valorizado: costo de cada movimiento (las reposiciones desde Inventario ahora dejan su entrada).
    await paso('kárdex con costo', async () => {
        if (!(await existeColumna(pool, 'Inventario_Movimientos', 'Costo_Unitario'))) { await pool.request().query('ALTER TABLE Inventario_Movimientos ADD Costo_Unitario DECIMAL(12,4) NULL'); console.log('   ➕ Inventario_Movimientos.Costo_Unitario'); }
        if (!(await existeColumna(pool, 'Inventario_Movimientos', 'Saldo_Item'))) { await pool.request().query('ALTER TABLE Inventario_Movimientos ADD Saldo_Item INT NULL'); console.log('   ➕ Inventario_Movimientos.Saldo_Item'); }
    });

    // Compras con sustento tributario (retenciones) y ATS
    await paso('compras SRI y ATS', async () => {
        const crear = async (tabla, ddl, extra = []) => {
            if (await existeTabla(pool, tabla)) return;
            await pool.request().query(ddl);
            for (const x of extra) await pool.request().query(x);
            console.log('   ➕ ' + tabla);
        };
        await crear('SRI_Compras', `CREATE TABLE SRI_Compras (
            ID_Compra INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NOT NULL, Origen VARCHAR(12) NOT NULL CONSTRAINT DF_SRIC_Or DEFAULT 'MANUAL', ID_Origen INT NULL,
            Prov_Tipo_Id CHAR(2) NOT NULL, Prov_Identificacion VARCHAR(20) NOT NULL, Prov_Nombre NVARCHAR(300) NOT NULL, Parte_Relacionada BIT NOT NULL CONSTRAINT DF_SRIC_PR DEFAULT 0,
            Cod_Sustento CHAR(2) NOT NULL, Tipo_Comprobante CHAR(2) NOT NULL, Establecimiento CHAR(3) NOT NULL, Punto_Emision CHAR(3) NOT NULL, Secuencial VARCHAR(9) NOT NULL,
            Autorizacion VARCHAR(49) NOT NULL, Fecha_Emision DATE NOT NULL, Fecha_Registro_Contable DATE NOT NULL, Base_No_Objeto DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_B1 DEFAULT 0,
            Base_0 DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_B2 DEFAULT 0, Base_Gravada DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_B3 DEFAULT 0,
            Base_Exenta DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_B4 DEFAULT 0, Monto_IVA DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_IV DEFAULT 0,
            Monto_ICE DECIMAL(14,2) NOT NULL CONSTRAINT DF_SRIC_IC DEFAULT 0, Total DECIMAL(14,2) NOT NULL, Forma_Pago CHAR(2) NOT NULL CONSTRAINT DF_SRIC_FP DEFAULT '20',
            Ret_Establecimiento CHAR(3) NULL, Ret_Punto_Emision CHAR(3) NULL, Ret_Secuencial VARCHAR(9) NULL, Ret_Autorizacion VARCHAR(49) NULL, Ret_Fecha DATE NULL,
            Observacion NVARCHAR(500) NULL, Estado VARCHAR(10) NOT NULL CONSTRAINT DF_SRIC_Es DEFAULT 'REGISTRADA', Motivo_Anulacion NVARCHAR(400) NULL,
            ID_Usuario INT NULL, ID_Usuario_Anula INT NULL, Fecha_Anulacion DATETIME NULL, Fecha_Registro DATETIME NOT NULL CONSTRAINT DF_SRIC_F DEFAULT GETDATE())`,
            ["CREATE UNIQUE INDEX UX_SRIC_Doc ON SRI_Compras (ID_Clinica, Prov_Identificacion, Tipo_Comprobante, Establecimiento, Punto_Emision, Secuencial) WHERE Estado = 'REGISTRADA'",
             'CREATE INDEX IX_SRIC_Periodo ON SRI_Compras (ID_Clinica, Fecha_Registro_Contable)',
             "CREATE UNIQUE INDEX UX_SRIC_Origen ON SRI_Compras (Origen, ID_Origen) WHERE ID_Origen IS NOT NULL AND Estado = 'REGISTRADA'"]);
        await crear('SRI_Compra_Retenciones', `CREATE TABLE SRI_Compra_Retenciones (
            ID_Linea INT IDENTITY(1,1) PRIMARY KEY, ID_Compra INT NOT NULL, Impuesto VARCHAR(5) NOT NULL, Codigo VARCHAR(10) NULL, Base DECIMAL(14,2) NOT NULL,
            Porcentaje DECIMAL(6,2) NOT NULL, Valor DECIMAL(14,2) NOT NULL)`, ['CREATE INDEX IX_SRICR_Compra ON SRI_Compra_Retenciones (ID_Compra)']);
        await crear('ATS_Generaciones', `CREATE TABLE ATS_Generaciones (
            ID_Generacion INT IDENTITY(1,1) PRIMARY KEY, ID_Clinica INT NOT NULL, RUC VARCHAR(13) NOT NULL, Anio SMALLINT NOT NULL, Mes TINYINT NOT NULL,
            Compras INT NOT NULL, Ventas INT NOT NULL, Total_Ventas DECIMAL(14,2) NOT NULL, Huella CHAR(64) NOT NULL, Avisos_JSON NVARCHAR(MAX) NULL,
            ID_Usuario INT NULL, Fecha_Registro DATETIME NOT NULL CONSTRAINT DF_ATS_F DEFAULT GETDATE())`);
    });
}

module.exports = { ensureSchemaContabilidad };

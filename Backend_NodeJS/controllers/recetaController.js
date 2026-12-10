const { getConnection, sql } = require('../config/db');
const { fechaSQL } = require('../services/fechaSQL');   // v4.9.0: 'AAAA-MM-DD' → fecha local (antes filtraba/guardaba un día menos)
const fs = require('fs');
const docs = require('../services/documentosFirmaService');

const guardarReceta = async (req, res) => {
    const { 
        id_paciente, 
        id_usuario, 
        id_clinica, 
        medicamentos, 
        indicaciones, 
        proxima_cita,
        cie_cod, 
        cie_texto,
        id_plan
    } = req.body;
    
    if (!id_paciente || !id_usuario || !id_clinica) {
        return res.status(400).json({ 
            status: "Error", 
            message: "Faltan datos obligatorios: Paciente, Médico o Clínica." 
        });
    }

    try {
        const pool = await getConnection();

        // Trazabilidad: plan / procedimiento del que nace la receta (debe ser del paciente)
        const idPlan = parseInt(id_plan, 10) || null;
        const atencionTexto = idPlan ? await docs.textoAtencion(pool, idPlan, id_paciente) : null;
        if (idPlan && !atencionTexto) return res.status(400).json({ status: "Error", message: "El tratamiento elegido no pertenece a este paciente." });

        const result = await pool.request()
            .input('paciente', sql.Int, id_paciente)
            .input('usuario', sql.Int, id_usuario) 
            .input('clinica', sql.Int, id_clinica)
            .input('meds', sql.NVarChar, JSON.stringify(medicamentos || []))
            .input('ind', sql.NVarChar, indicaciones || '')
            .input('cita', sql.Date, fechaSQL(proxima_cita || null))
            .input('cie_cod', sql.NVarChar, cie_cod || null)
            .input('cie_txt', sql.NVarChar, cie_texto || null)
            .input('plan', sql.Int, idPlan)
            .input('atencion', sql.NVarChar(400), atencionTexto)
            .input('prepara', sql.Int, req.usuarioAuth?.id_usuario || null)
            .query(`
                INSERT INTO Recetas (
                    ID_Paciente, 
                    ID_Usuario, 
                    ID_Clinica, 
                    Fecha, 
                    Medicamentos_JSON, 
                    Indicaciones_Generales, 
                    Proxima_Cita,
                    Registro_Doc_Snapshot,
                    CIE10_Cod,
                    CIE10_Texto,
                    ID_Plan,
                    Atencion_Texto,
                    ID_Usuario_Prepara
                )
                SELECT 
                    @paciente, 
                    @usuario, 
                    @clinica, 
                    GETDATE(), 
                    @meds, 
                    @ind, 
                    @cita,
                    Registro_Sanitario,
                    @cie_cod,
                    @cie_txt,
                    @plan,
                    @atencion,
                    @prepara
                FROM Usuarios 
                WHERE ID_Usuario = @usuario;

                SELECT SCOPE_IDENTITY() AS ID_Receta;
            `);

        const idReceta = result.recordset[0].ID_Receta;

        // Código aleatorio para el QR (columna con DEFAULT, ver ensureSchemaExtendida)
        let codigoVerificacion = null;
        try {
            const c = await pool.request().input('id', sql.Int, idReceta)
                .query('SELECT Codigo_Verificacion FROM Recetas WHERE ID_Receta = @id');
            codigoVerificacion = (c.recordset[0] && c.recordset[0].Codigo_Verificacion) || null;
        } catch (_) { /* base sin la columna: el QR usa el número */ }

        res.json({ 
            status: "Success", 
            message: "Receta guardada con éxito",
            id_receta: idReceta,
            codigo_verificacion: codigoVerificacion
        });
        
    } catch (error) {
        console.error("❌ Error en guardarReceta:", error);
        res.status(500).json({ 
            status: "Error", 
            message: "Error interno al guardar",
            details: error.message 
        });
    }
};

const getRecetasPorPaciente = async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('id', sql.Int, req.params.id)
            .query(`
                SELECT 
                    R.*, 
                    U.Nombres + ' ' + U.Apellidos as Nombre_Medico,
                    C.Nombre_Clinica,
                    C.RUC,
                    C.Logo_Ruta,
                    C.Direccion,
                    C.Telefono
                FROM Recetas R
                INNER JOIN Usuarios U ON R.ID_Usuario = U.ID_Usuario
                INNER JOIN Clinicas C ON R.ID_Clinica = C.ID_Clinica
                WHERE R.ID_Paciente = @id 
                ORDER BY R.Fecha DESC
            `);
        res.json(result.recordset);
    } catch (error) {
        console.error("❌ Error en getRecetasPorPaciente:", error);
        res.status(500).json({ status: "Error", message: error.message });
    }
};

// ==========================================
// VERIFICACIÓN DE RECETA VÍA QR
// GET /recetas/verificar/:id
// ==========================================
const verificarReceta = async (req, res) => {
    const { id } = req.params;

    // QR nuevo: código aleatorio de 32 caracteres (no se puede adivinar ni recorrer).
    // QR viejo (número correlativo): solo confirma que la receta existe, sin datos clínicos.
    const codigo = String(id || '').trim().toLowerCase();
    const esLegado = /^\d{1,10}$/.test(codigo);
    if (!esLegado && !/^[0-9a-f]{32}$/.test(codigo)) {
        return res.status(404).send(`<html><body style="font-family:sans-serif; text-align:center; padding:60px; color:#ef4444;"><h2>⚠️ Receta no encontrada</h2><p>El código QR no corresponde a ninguna receta registrada en el sistema.</p></body></html>`);
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('id', sql.Int, esLegado ? Number(codigo) : 0)
            .input('codigo', sql.VarChar(32), esLegado ? '' : codigo)
            .query(`
                SELECT 
                    R.ID_Receta,
                    R.Fecha,
                    R.Medicamentos_JSON,
                    R.Indicaciones_Generales,
                    R.Proxima_Cita,
                    R.CIE10_Cod,
                    R.CIE10_Texto,
                    R.Codigo_Verificacion,
                    R.Firma_Titular,
                    R.Firma_Emisor,
                    R.Estado_Firma,
                    R.Archivo_PDF,
                    P.Nombres + ' ' + P.Apellidos AS Nombre_Paciente,
                    P.DNI,
                    U.Nombres + ' ' + U.Apellidos AS Nombre_Medico,
                    U.Registro_Sanitario,
                    C.Nombre_Clinica,
                    C.Direccion,
                    C.Telefono,
                    C.RUC
                FROM Recetas R
                INNER JOIN Pacientes P ON R.ID_Paciente = P.ID_Paciente
                INNER JOIN Usuarios U  ON R.ID_Usuario  = U.ID_Usuario
                INNER JOIN Clinicas C  ON R.ID_Clinica  = C.ID_Clinica
                WHERE ${esLegado ? 'R.ID_Receta = @id' : 'R.Codigo_Verificacion = @codigo'}
            `);

        if (!result.recordset || result.recordset.length === 0) {
            return res.status(404).send(`
                <html><body style="font-family:sans-serif; text-align:center; padding:60px; color:#ef4444;">
                    <h2>⚠️ Receta no encontrada</h2>
                    <p>El código QR no corresponde a ninguna receta registrada en el sistema.</p>
                </body></html>
            `);
        }

        const r = result.recordset[0];

        let medicamentos = [];
        try {
            medicamentos = JSON.parse(r.Medicamentos_JSON || '[]');
        } catch(e) { medicamentos = []; }

        if (esLegado) {
            r.Nombre_Paciente = String(r.Nombre_Paciente || '').split(/\s+/).filter(Boolean).map(p => p[0].toUpperCase() + '.').join(' ');
            r.DNI = r.DNI ? '•••••••' + String(r.DNI).slice(-3) : null;
            r.CIE10_Cod = null;
            r.Indicaciones_Generales = null;
            r.Proxima_Cita = null;
            medicamentos = [];
        }

        const fechaEmision = new Date(r.Fecha).toLocaleDateString('es-EC', { year:'numeric', month:'long', day:'numeric' });
        const fechaVerificacion = new Date().toLocaleString('es-EC', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
});
        const proximaCita  = r.Proxima_Cita ? new Date(r.Proxima_Cita).toLocaleDateString('es-EC', { year:'numeric', month:'long', day:'numeric' }) : null;
        const medsRows     = medicamentos.map(m => `
            <tr>
                <td style="padding:10px; font-weight:600;">${m.nombre}</td>
                <td style="padding:10px;">${m.dosis}</td>
                <td style="padding:10px;">${m.frecuencia}</td>
                <td style="padding:10px;">${m.duracion}</td>
            </tr>
        `).join('');

        return res.send(`
            <!DOCTYPE html>
            <html lang="es">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Verificación Receta N° ${r.ID_Receta}</title>
                <style>
                    * { box-sizing: border-box; margin: 0; padding: 0; }
                    body { font-family: 'Segoe UI', Tahoma, sans-serif; background: #f1f5f9; color: #1e293b; padding: 20px; }
                    .card { max-width: 680px; margin: 0 auto; background: white; border-radius: 16px; box-shadow: 0 4px 24px rgba(0,0,0,0.08); overflow: hidden; }
                    .header { background: #1e3a8a; color: white; padding: 24px 28px; }
                    .header h1 { font-size: 18px; font-weight: 800; margin-bottom: 4px; }
                    .header p { font-size: 12px; opacity: 0.75; }
                    .badge-valido { display: inline-block; background: #10b981; color: white; font-size: 11px; font-weight: 700; padding: 4px 12px; border-radius: 20px; margin-top: 10px; letter-spacing: 0.5px; }
                    .body { padding: 24px 28px; }
                    .section { margin-bottom: 20px; }
                    .section-title { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #64748b; letter-spacing: 1px; margin-bottom: 10px; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
                    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
                    .info-item { background: #f8fafc; padding: 10px 14px; border-radius: 8px; }
                    .info-label { font-size: 9px; text-transform: uppercase; color: #94a3b8; font-weight: 700; margin-bottom: 3px; }
                    .info-value { font-size: 13px; font-weight: 600; color: #1e293b; }
                    table { width: 100%; border-collapse: collapse; font-size: 13px; }
                    thead tr { background: #1e3a8a; color: white; }
                    thead th { padding: 10px 12px; text-align: left; font-size: 10px; text-transform: uppercase; font-weight: 700; }
                    tbody tr { border-bottom: 1px solid #f1f5f9; }
                    tbody tr:last-child { border-bottom: none; }
                    .cie-box { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 10px 14px; }
                    .cie-code { display: inline-block; background: #166534; color: white; font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 4px; margin-right: 8px; }
                    .proxima-cita { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px 14px; font-size: 13px; font-weight: 600; color: #1e3a8a; }
                    .footer { background: #f8fafc; padding: 14px 28px; text-align: center; font-size: 10px; color: #94a3b8; border-top: 1px solid #f1f5f9; }
                </style>
            </head>
            <body>
                <div class="card">
                    <div class="header">
                        <h1>${r.Nombre_Clinica}</h1>
                        <p>${r.Direccion} &nbsp;|&nbsp; Telf: ${r.Telefono} &nbsp;|&nbsp; RUC: ${r.RUC}</p>
                        <div class="badge-valido">✔ DOCUMENTO VALIDADO EN SISTEMA — N° ${r.ID_Receta}</div>
                        ${!esLegado && r.Firma_Titular && r.Estado_Firma === 'FIRMADA' ? `<div class="badge-valido" style="background:#16a34a; margin-left:6px;">✍ FIRMADA ELECTRÓNICAMENTE POR ${String(r.Firma_Titular).replace(/</g, '&lt;')}</div>` : ''}
                        ${!esLegado && r.Archivo_PDF && r.Estado_Firma !== 'PENDIENTE_FIRMA' ? `<div style="margin-top:12px;"><a href="${codigo}/pdf" style="color:white; font-weight:700; font-size:12px;">⬇ Descargar el PDF original</a></div>` : ''}
                    </div>

                    <div class="body">

                        <div class="section">
                            <div class="section-title">Datos del Paciente</div>
                            <div class="grid-2">
                                <div class="info-item">
                                    <div class="info-label">Nombre Completo</div>
                                    <div class="info-value">${r.Nombre_Paciente}</div>
                                </div>
                                <div class="info-item">
                                    <div class="info-label">Cédula / DNI</div>
                                    <div class="info-value">${r.DNI || 'S/N'}</div>
                                </div>
                            </div>
                        </div>

                        <div class="section">
                            <div class="section-title">Profesional Prescriptor</div>
                            <div class="grid-2">
                                <div class="info-item">
                                    <div class="info-label">Médico</div>
                                    <div class="info-value">${r.Nombre_Medico}</div>
                                </div>
                                <div class="info-item">
                                    <div class="info-label">Registro Sanitario</div>
                                    <div class="info-value">${r.Registro_Sanitario || '—'}</div>
                                </div>
                                <div class="info-item">
                                    <div class="info-label">Fecha de Emisión</div>
                                    <div class="info-value">${fechaEmision}</div>
                                </div>
                            </div>
                        </div>

                        ${r.CIE10_Cod ? `
                        <div class="section">
                            <div class="section-title">Diagnóstico (CIE-10)</div>
                            <div class="cie-box">
                                <span class="cie-code">${r.CIE10_Cod}</span>
                                <span style="font-size:13px; font-weight:600; color:#166534;">${r.CIE10_Texto || ''}</span>
                            </div>
                        </div>
                        ` : ''}

                        <div class="section">
                            <div class="section-title">Medicamentos Prescritos</div>
                            <table>
                                <thead>
                                    <tr>
                                        <th>Medicamento</th>
                                        <th>Dosis</th>
                                        <th>Frecuencia</th>
                                        <th>Duración</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${medsRows || (esLegado
                                        ? '<tr><td colspan="4" style="padding:15px; text-align:center; color:#94a3b8;">Detalle reservado por confidencialidad. Este QR es de una versión anterior: reimprima la receta para obtener el QR con código seguro.</td></tr>'
                                        : '<tr><td colspan="4" style="padding:15px; text-align:center; color:#94a3b8;">Sin datos</td></tr>')}
                                </tbody>
                            </table>
                        </div>

                        ${r.Indicaciones_Generales ? `
                        <div class="section">
                            <div class="section-title">Indicaciones / Observaciones</div>
                            <div class="info-item" style="white-space: pre-line; font-size:13px;">
                                ${r.Indicaciones_Generales}
                            </div>
                        </div>
                        ` : ''}

                        ${proximaCita ? `
                        <div class="section">
                            <div class="proxima-cita">📅 Próxima Cita: ${proximaCita}</div>
                        </div>
                        ` : ''}

                    </div>

                    <div class="footer">
    Documento generado por MEDIC SYSTEM PRO &nbsp;|&nbsp;
    Verificación automática vía QR &nbsp;|&nbsp;
    Receta N° ${r.ID_Receta} <br>
    🕒 Verificado el: ${fechaVerificacion}
</div>
                </div>
            </body>
            </html>
        `);

    } catch (err) {
        console.error("❌ Error al verificar receta:", err);
        return res.status(500).send(`
            <html><body style="font-family:sans-serif; text-align:center; padding:60px; color:#ef4444;">
                <h2>❌ Error del servidor</h2>
                <p>No se pudo procesar la verificación. Intente más tarde.</p>
            </body></html>
        `);
    }
};

// ==========================================
// EXPORTAR TODO JUNTO
// ==========================================
// ==========================================
// FIRMA ELECTRÓNICA DE LA RECETA
// POST /recetas/:id/firmar  { firma: 'MEDICO'|'CLINICA'|'NINGUNA', pin, url_publica }
// MEDICO solo con el PIN del propio médico; si la prepara otra persona queda pendiente.
// ==========================================
const firmarReceta = async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const firmaPref = String(req.body?.firma || 'NINGUNA').toUpperCase();
    if (!id || !['MEDICO', 'CLINICA', 'NINGUNA'].includes(firmaPref)) return res.status(400).json({ status: "Error", message: "Datos no válidos." });
    try {
        const pool = await getConnection();
        const d = await docs.cargar(pool, 'RECETA', id);
        if (!d) return res.status(404).json({ status: "Error", message: "Receta no encontrada." });
        if (d.Estado_Firma === 'FIRMADA') return res.status(409).json({ status: "Error", message: "La receta ya está firmada electrónicamente." });
        if (d.Estado_Firma === docs.PENDIENTE && Number(req.usuarioAuth.id_usuario) !== Number(d.ID_Medico)) {
            return res.status(409).json({ status: "Error", message: "La receta ya está pendiente de la firma del médico." });
        }
        const r = await docs.procesarFirma(pool, req, 'RECETA', id, {
            firmaPref, idMedico: d.ID_Medico, pin: req.body?.pin, descripcion: `receta de ${d.Nombres_Paciente} ${d.Apellidos_Paciente}`
        });
        res.json({
            status: "Success",
            pendiente: r.pendiente, firmado: r.firmado, numero: r.numero,
            message: r.pendiente
                ? `Receta preparada. Quedó pendiente de la firma del Dr(a). ${d.Nombre_Medico}, que ya fue notificado.`
                : (r.firmado ? 'Receta firmada electrónicamente.' : 'PDF de la receta generado.')
        });
    } catch (error) {
        res.status(400).json({ status: "Error", message: error.message });
    }
};

// PÚBLICO: GET /recetas/verificar/:codigo/pdf — PDF original (para validar la firma)
const verificarRecetaPdf = async (req, res) => {
    const codigo = String(req.params.id || '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(codigo)) return res.status(404).send('No encontrado');
    try {
        const pool = await getConnection();
        const r = await pool.request().input('c', sql.VarChar(32), codigo)
            .query(`SELECT ID_Receta, Archivo_PDF, Estado_Firma FROM Recetas WHERE Codigo_Verificacion = @c`);
        const d = r.recordset[0];
        const ruta = d && d.Estado_Firma !== docs.PENDIENTE ? docs.rutaPdf('RECETA', d) : null;
        if (!ruta || !fs.existsSync(ruta)) return res.status(404).send('No encontrado');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${docs.numero.RECETA(d.ID_Receta)}.pdf"`);
        fs.createReadStream(ruta).pipe(res);
    } catch (e) {
        res.status(404).send('No encontrado');
    }
};

module.exports = { guardarReceta, getRecetasPorPaciente, verificarReceta,
    firmarReceta,
    verificarRecetaPdf
};
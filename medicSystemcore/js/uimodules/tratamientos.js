// ==========================================
// MÓDULO: TRATAMIENTOS Y PLANES (Versión Integral)
// ==========================================
let cieSeleccionadoCod = null;
let cieSeleccionadoTexto = null;
window.tratamientosModule = {
   
    init: async function(id) {
        if (!id) return;
        window.router.currentPatientId = id;
        
        // 1. Cargar nombre del paciente en el encabezado
        window.api.getHistoriaClinicaCompleta(id).then(res => {
            const el = document.getElementById('paciente_nombre_tra');
            if (el && res && res.perfil) {
                el.innerText = `Plan de: ${res.perfil.Nombres} ${res.perfil.Apellidos}`;
            }
        });

        // 2. Cargar catálogo de prestaciones
        try {
            const data = await window.api.get('/tratamientos/catalogo');
            window.router.catalogoPrestaciones = Array.isArray(data) ? data : [];
        } catch (e) { 
            console.error("Error cargando catálogo", e); 
            window.router.catalogoPrestaciones = [];
        }
        
        // 3. Renderizar tabla de tratamientos actuales
        this.renderTablaTratamientos(id);
        
        // 4. Renderizar catálogo lateral si existe el contenedor
        if (typeof window.renderCatalogoLateral === 'function') {
            window.renderCatalogoLateral();
        }

        // 5. Cargar presupuestos pendientes
        if (typeof window.cargarHistorialPresupuestos === 'function') {
            window.cargarHistorialPresupuestos(id);
        }
    },

    /**
     * Renderiza la tabla principal de tratamientos del paciente.
     */
    renderTablaTratamientos: function(id) {
        const tbody = document.getElementById('tbodyTratamientos');
        const totalEl = document.getElementById('totalDeudaPaciente');
        if (!tbody) return;

        window.api.get(`/tratamientos/paciente/${id}`).then(data => {
            if (!Array.isArray(data) || data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px; color:#94a3b8;">Sin tratamientos registrados</td></tr>';
                if (totalEl) {
                    totalEl.innerText = "Saldo: $0.00";
                    totalEl.style.background = "#dcfce7";
                    totalEl.style.color = "#166534";
                }
                return;
            }
            
            let totalDeuda = 0;
            tbody.innerHTML = data.map(t => {
                const costo = parseFloat(t.Costo_Total || 0);
                const saldo = parseFloat(t.Saldo_Pendiente || 0);
                totalDeuda += saldo;

                // Formateo de caras si existen
                const displayCaras = t.Caras ? `<span style="display:block; font-size:0.7rem; color:#4f46e5; font-weight:bold;">Caras: ${t.Caras}</span>` : '';

                return `
                    <tr style="border-bottom: 1px solid #f1f5f9;">
                        <td style="padding:12px;">${new Date(t.Fecha_Inicio).toLocaleDateString()}</td>
                        <td style="padding:12px;">
                            <strong style="color:#1e293b;">${t.Nombre_Tratamiento || 'Sin nombre'}</strong><br>
                            <small style="color:#64748b;">Dr. ${t.Nombre_Medico || 'No asignado'}</small>
                            ${window.conveniosModule ? window.conveniosModule.badgeCobertura(t) : ''}
                            ${window.cuotasModule ? window.cuotasModule.badge(t) : ''}
                        </td>
                        <td style="padding:12px; text-align:center;">
                            <span style="background:#f1f5f9; padding:4px 8px; border-radius:4px; font-weight:600; font-size:0.8rem; color:#475569;">
                                ${t.Numero_Diente ? `Pieza ${t.Numero_Diente}` : 'Gral.'}
                            </span>
                            ${displayCaras}
                        </td>
                        <td style="padding:12px; font-weight:500;">$${costo.toFixed(2)}</td>
                        <td style="padding:12px; color:#b91c1c; font-weight:bold;">$${saldo.toFixed(2)}</td>
                        <td style="padding:12px;">
                            <span class="badge-estado estado-${(t.Estado_Tratamiento || 'pendiente').toLowerCase()}" ${t.Estado_Tratamiento === 'ANULADO' ? 'style="background:#f1f5f9;color:#64748b;text-decoration:line-through;"' : ''}>
                                ${t.Estado_Tratamiento}
                            </span>
                            ${t.Estado_Tratamiento === 'ANULADO' && t.Motivo_Anulacion ? `<small style="display:block;color:#b91c1c;margin-top:3px" title="${String(t.Motivo_Anulacion).replace(/"/g, '&quot;')}">Motivo: ${String(t.Motivo_Anulacion).slice(0, 60).replace(/</g, '&lt;')}</small>` : ''}
                        </td>
                        <td style="padding:12px; text-align:center;">
                            ${['ANULADO', 'PAGADO'].includes(t.Estado_Tratamiento) ? '' : `<button onclick="window.borrarTratamientoAsignado(${t.ID_Plan})" title="Anular con motivo"
                                    style="background:none; border:none; color:#cbd5e1; cursor:pointer; transition:color 0.2s;"
                                    onmouseover="this.style.color='#ef4444'"
                                    onmouseout="this.style.color='#cbd5e1'">
                                <i class="fas fa-ban"></i>
                            </button>`}
                        </td>
                    </tr>
                `;
            }).join('');
            
            if (totalEl) {
                totalEl.innerText = `Saldo Total: $${totalDeuda.toFixed(2)}`;
                totalEl.style.background = totalDeuda > 0 ? '#fee2e2' : '#dcfce7';
                totalEl.style.color = totalDeuda > 0 ? '#b91c1c' : '#166534';
            }
        });
    }
};

// ==========================================
// GESTIÓN DE PRESUPUESTOS
// ==========================================

window.cargarHistorialPresupuestos = async function(idPaciente) {
    const contenedor = document.getElementById('lista-presupuestos-paciente');
    if (!contenedor) return;

    try {
        const presupuestos = await window.api.get(`/presupuestos/paciente/${idPaciente}`);
        const pendientes = Array.isArray(presupuestos) ? presupuestos.filter(p => p.Estado === 'PENDIENTE') : [];

        if (pendientes.length === 0) {
            contenedor.innerHTML = '<p style="text-align:center; color:#94a3b8; font-size:0.75rem; margin-top:10px;">Sin presupuestos pendientes.</p>';
            return;
        }

        contenedor.innerHTML = pendientes.map(p => {
            let detalle = [];
            try { detalle = JSON.parse(p.Detalle_JSON || '[]'); } catch(e) { detalle = []; }

            return `
                <div style="background: #f8fafc; padding: 12px; border-radius: 8px; margin-bottom: 10px; border: 1px solid #e2e8f0; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
                        <span style="font-size: 0.7rem; font-weight: bold; color: #64748b;">#${p.ID_Presupuesto} - ${new Date(p.Fecha).toLocaleDateString()}</span>
                        <span style="font-size: 0.85rem; font-weight: 800; color: #10b981;">$${parseFloat(p.Total).toFixed(2)}</span>
                    </div>
                    <div style="font-size: 0.75rem; color: #1e293b; margin-bottom: 10px; line-height:1.2;">
                        ${detalle.map(item => `${item.nombre} (x${item.cantidad || 1})`).join(', ')}
                    </div>
                    <button onclick="window.aprobarPresupuestoClick(${p.ID_Presupuesto})" 
                            style="width: 100%; background: #4f46e5; color: white; border: none; padding: 7px; border-radius: 6px; cursor: pointer; font-size: 0.75rem; font-weight: bold; transition: background 0.2s;">
                        APROBAR E INSTALAR EN PLAN
                    </button>
                </div>
            `;
        }).join('');
    } catch (e) {
        console.error("Error cargando presupuestos:", e);
    }
};

// ANTES: esto llamaba a /presupuestos/aprobar, que insertaba el plan DIRECTO en el backend
// sin médico, sin CIE-10 y sin consentimiento MSP-024 — un "plan huérfano" comparado con lo
// que exige planificar desde el Odontograma o Tratamiento. Ahora reutiliza el mismo modal
// completo (modalNuevoTratamiento): el doctor asigna médico/diagnóstico por ítem (con el lápiz
// de edición) y firma el consentimiento, y recién ahí se instala el plan — el backend marca el
// presupuesto como APROBADO en la MISMA transacción del plan (ver asignarTratamientosLote).
window.aprobarPresupuestoClick = async function(id) {
    try {
        const idPaciente = window.router.currentPatientId;
        const presupuestos = await window.api.get(`/presupuestos/paciente/${idPaciente}`);
        const p = presupuestos.find(item => item.ID_Presupuesto === id);

        if (!p) return;
        let detalle = [];
        try { detalle = JSON.parse(p.Detalle_JSON || '[]'); } catch(e) { detalle = []; }

        if (detalle.length === 0) {
            return Swal.fire('Error', 'Este presupuesto no tiene ítems válidos.', 'error');
        }

        const itemsParaModal = detalle.map(d => ({ ...d, id_paciente: idPaciente }));
        window.modalNuevoTratamiento(itemsParaModal, id);
    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo procesar la aprobación', 'error');
    }
};
window.buscarCIETratamiento = function(termino) {
    const lista = document.getElementById('resultados_cie_tratamiento');
    
    if (!termino || termino.length < 2) {
        lista.style.display = 'none';
        return;
    }

    const terminoBusqueda = termino.toLowerCase();
    
    // Filtramos usando 'window.CATALOGO_CIE10' y las propiedades 'c' y 'd'
    const resultados = window.CATALOGO_CIE10.filter(item => 
        item.c.toLowerCase().includes(terminoBusqueda) || 
        item.d.toLowerCase().includes(terminoBusqueda)
    ).slice(0, 15); // Mostramos hasta 15 resultados

    lista.innerHTML = '';
    
    if (resultados.length > 0) {
        resultados.forEach(item => {
            const div = document.createElement('div');
            div.style = 'padding: 8px 12px; cursor: pointer; border-bottom: 1px solid #f1f5f9; font-size: 0.8rem; color: #334155;';
            div.innerHTML = `<span style="color:#4f46e5; font-weight:800;">${item.c}</span> - ${item.d}`;
            
            div.onmouseover = () => div.style.backgroundColor = '#f8fafc';
            div.onmouseout = () => div.style.backgroundColor = 'transparent';

            div.onclick = () => {
                // Guardamos en las variables globales que declaraste al inicio del archivo
                cieSeleccionadoCod = item.c;
                cieSeleccionadoTexto = item.d;
                
                // Ponemos la descripción en el input y cerramos
                document.getElementById('buscar_cie_tra').value = item.d;
                lista.style.display = 'none';
            };
            lista.appendChild(div);
        });
        lista.style.display = 'block';
    } else {
        lista.innerHTML = '<div style="padding:10px; font-size:0.8rem; color:#94a3b8; text-align:center;">No se encontró el diagnóstico</div>';
        lista.style.display = 'block';
    }
};
// ==========================================
// MODAL DE CARGA POR LOTE (PLANIFICACIÓN) - ACTUALIZADO Y CORREGIDO
// ==========================================
// `idPresupuestoOrigen`: si este lote viene de "Aprobar Presupuesto", el backend marca ese
// presupuesto como APROBADO en la MISMA transacción del plan — así el doctor pasa por el
// consentimiento MSP-024, firma y elección de médico en vez de que quede un plan huérfano
// creado directo por el backend sin nada de eso.
window.modalNuevoTratamiento = async function(itemsPreCargados = [], idPresupuestoOrigen = null) {
    const idPaciente = window.router.currentPatientId;
    const cat = window.router.catalogoPrestaciones || [];
    let listaLote = [...itemsPreCargados]; 

    let medicos = [];
    try {
        medicos = await window.api.get('/usuarios/listar-medicos');
    } catch(e) {
        console.error("Error cargando médicos", e);
    }

    // --- DATOS DEL PACIENTE: edad (para detectar menor) y contacto de emergencia (prellenar representante) ---
    let perfilPaciente = {};
    try {
        const histo = await window.api.getHistoriaClinicaCompleta(idPaciente);
        if (histo && histo.perfil) perfilPaciente = histo.perfil;
    } catch(e) { console.warn("No se pudo cargar perfil para representante:", e); }

    const calcEdadModal = (fn) => {
        if (!fn) return parseInt(perfilPaciente.Edad) || 0;
        const hoy = new Date(), nac = new Date(fn);
        let a = hoy.getFullYear() - nac.getFullYear();
        const m = hoy.getMonth() - nac.getMonth();
        if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) a--;
        return a;
    };
    const edadPaciente   = calcEdadModal(perfilPaciente.Fecha_Nacimiento);
    const esMenorPaciente = edadPaciente > 0 && edadPaciente < 18;
    const repNombrePre    = (perfilPaciente.Contacto_Emergencia_Nombre || '').replace(/"/g, '&quot;');
    const repParentescoPre= (perfilPaciente.Parentesco_Contacto || '').replace(/"/g, '&quot;');

    const estilosOdonto = `
        <style>
            :root {
                --medical-blue: #3b82f6; --medical-red: #ef4444; --medical-green: #10b981;
                --medical-gold: #f59e0b; --medical-purple: #a855f7; --medical-cyan: #22d3ee;
                --border-soft: #cbd5e1;
            }
            .v-tooth-wrapper { text-align: center; width: 48px; position: relative; padding: 2px; transition: all 0.2s; }
            .v-tooth-container { position: relative; width: 42px; height: 42px; margin: 0 auto; }
            .v-tooth-img { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 1; pointer-events: none; opacity: 0.8; }
            .v-tooth-svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 2; background: transparent; display: block; overflow: visible; }
            .v-num { font-size: 10px; font-weight: 800; color: #1e293b; display: block; margin-bottom: 1px; }
            
            /* ESTILOS PARA LA RAIZ EN EL MINI VISOR */
            .v-zona-raiz {
                width: 42px; height: 8px; margin: 0 auto 2px auto; border-radius: 2px;
                background: #f1f5f9; border: 1px dashed #cbd5e1; cursor: pointer;
                transition: all 0.2s; font-size: 6px; color: #94a3b8;
                display: flex; align-items: center; justify-content: center; font-weight: 800;
            }
            .v-zona-raiz:hover { background: #e2e8f0; }
            .v-zona-raiz.caries { background: var(--medical-red); border: none; color: transparent; }
            .v-zona-raiz.fractura { background: var(--medical-red); border: 1px dashed #fff; color: transparent; }
            .v-zona-raiz.endodoncia { background: var(--medical-purple); border: none; color: transparent; }
            .v-zona-raiz.raiz { background: #7c2d12; border: none; color: transparent; }
            
            .v-cara-odo { fill: rgba(255,255,255,0); stroke: var(--border-soft); stroke-width: 1.2; transition: all 0.2s; cursor: pointer; }
            .caries { fill: var(--medical-red) !important; opacity: 0.7; }
            .fractura { fill: var(--medical-red) !important; stroke: #fff; stroke-dasharray: 2; }
            .resina { fill: var(--medical-blue) !important; opacity: 0.7; }
            .carilla_resina { fill: #e0f2fe !important; stroke: var(--medical-blue) !important; stroke-width: 2; }
            .carilla_porcelana { fill: #f0f9ff !important; stroke: var(--medical-cyan) !important; stroke-width: 2.5; }
            .corona { fill: var(--medical-gold) !important; opacity: 0.7; }
            .protesis_fija { fill: var(--medical-green) !important; opacity: 0.7; }
            .endodoncia { fill: var(--medical-purple) !important; opacity: 0.7; }
            .sellante { fill: var(--medical-cyan) !important; opacity: 0.7; }
            .raiz { fill: #7c2d12 !important; }
            .extraer { fill: #000 !important; }
            .periodontitis-total { background: rgba(239, 68, 68, 0.1); border-radius: 5px; }
            .ausente-total { opacity: 0.2; filter: grayscale(1); }
            .ortodoncia-total { outline: 2px dashed #6366f1; border-radius: 4px; }
            .supernumerario-total::after {
                content: "S"; position: absolute; top: -5px; right: -5px; width: 16px; height: 16px;
                background: white; border: 2px solid var(--medical-green); color: var(--medical-green);
                border-radius: 50%; font-size: 10px; font-weight: 900; display: flex; align-items: center; justify-content: center; z-index: 10;
            }
            .v-tooth-target:hover { background: #f1f5f9; border-radius: 8px; cursor: pointer; }
            .v-tooltip {
                position: fixed; background: #0f172a; color: white; padding: 10px; border-radius: 8px;
                font-size: 11px; z-index: 10000; display: none; pointer-events: none;
                box-shadow: 0 10px 15px -3px rgba(0,0,0,0.5); border: 1px solid #334155;
            }
            /* Ocultar scrollbar en contenedor de firmas */
            .msp-scroll::-webkit-scrollbar { width: 4px; }
            .msp-scroll::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
        </style>
    `;

    const { value: resultadoLote } = await Swal.fire({
        title: 'Planificar Tratamiento y Consentimiento',
        width: '1300px',
        html: `
            ${estilosOdonto}
            <div id="v-tooltip" class="v-tooltip"></div>
            
            <!-- CONTENEDOR DEL ODONTOGRAMA -->
            <div style="background: #f1f5f9; padding: 15px; border-radius: 12px; margin-bottom: 15px; border: 1px solid #e2e8f0;">
                <div id="render-visor" style="display: flex; flex-direction: column; gap: 10px; align-items: center;">
                    <div style="display: flex; gap: 5px;">
                        <div id="v-c1" style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; border-right: 2px solid #cbd5e1; padding-right: 10px; max-width: 450px;"></div>
                        <div id="v-c2" style="display: flex; flex-wrap: wrap; gap: 2px; max-width: 450px;"></div>
                    </div>
                    <div style="display: flex; gap: 5px;">
                        <div id="v-c4" style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; border-right: 2px solid #cbd5e1; padding-right: 10px; max-width: 450px;"></div>
                        <div id="v-c3" style="display: flex; flex-wrap: wrap; gap: 2px; max-width: 450px;"></div>
                    </div>
                </div>
            </div>

            <!-- CONTENEDOR FLEX PARA FORMULARIO Y FIRMA LADO A LADO -->
            <div id="bulk-container" style="text-align:left; display: flex; gap: 15px; margin-bottom: 15px;">
                
                <!-- COLUMNA IZQUIERDA: FORMULARIO DE TRATAMIENTO -->
                <div style="flex: 1; background: #ffffff; padding: 15px; border-radius: 12px; border: 1px solid #e2e8f0;">
                    <div style="display: grid; grid-template-columns: 1.5fr 1fr; gap: 10px; margin-bottom: 10px;">
                        <div>
                            <label style="font-weight:800; font-size:0.65rem; color:#64748b;">PROCEDIMIENTO:</label>
                            <select id="sw-servicio" class="swal2-select" style="width:100%; margin: 5px 0; font-size:0.85rem;">
                                <option value="">Seleccione servicio...</option>
                                ${cat.map(p => `<option value="${p.ID_Prestacion}" data-nombre="${p.Nombre_Prestacion}" data-precio="${p.Precio_Base}">${p.Nombre_Prestacion}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label style="font-weight:800; font-size:0.65rem; color:#64748b;">ODONTÓLOGO:</label>
                            <select id="sw-medico" class="swal2-select" style="width:100%; margin: 5px 0; font-size:0.85rem;">
                                <option value="">Seleccione Médico...</option>
                                ${medicos.map(m => `<option value="${m.ID_Usuario}">Dr. ${m.Apellidos} ${m.Nombres}</option>`).join('')}
                            </select>
                        </div>
                    </div>

                    <div style="grid-column: span 2; margin-top: 10px;">
                        <label style="font-weight:800; font-size:0.65rem; color:#4f46e5;">DIAGNÓSTICO CIE-10 (Búsqueda):</label>
                        <div style="position: relative;">
                            <input id="buscar_cie_tra" class="swal2-input" 
                                   placeholder="Escriba el diagnóstico para buscar..." 
                                   onkeyup="window.buscarCIETratamiento(this.value)" 
                                   style="width:100%; margin: 5px 0; font-size:0.85rem;" autocomplete="off">
                            
                            <div id="resultados_cie_tratamiento" 
                                 style="position: absolute; z-index: 10000; width: 100%; background: white; 
                                        border: 1px solid #cbd5e1; display: none; max-height: 150px; 
                                        overflow-y: auto; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); border-radius: 4px;">
                            </div>
                        </div>
                    </div>

                    <div style="display: grid; grid-template-columns: 90px 1fr 80px; gap: 10px; align-items: start;">
                        <div>
                            <label style="font-weight:800; font-size:0.65rem; color:#4f46e5;">N° PIEZA:</label>
                            <input id="sw-pieza" type="number" class="swal2-input" style="width:100%; margin: 5px 0; font-weight:900; text-align:center;">
                        </div>
                        <div>
                            <label style="font-weight:800; font-size:0.65rem; color:#64748b;">CARAS A TRATAR:</label>
                            <div id="contenedor-caras" style="display: flex; gap: 4px; margin-top: 5px;">
                                ${['V', 'M', 'D', 'P', 'L', 'O'].map(c => `
                                    <label style="flex:1; text-align:center; background:#f8fafc; border:1px solid #e2e8f0; padding:5px; border-radius:4px; cursor:pointer; font-size:0.7rem; font-weight:bold;">
                                        <input type="checkbox" name="cara-diente" value="${c}"> ${c}
                                    </label>
                                `).join('')}
                            </div>
                        </div>
                        <div>
                            <label style="font-weight:800; font-size:0.65rem; color:#64748b;">CANT:</label>
                            <input id="sw-cantidad" type="number" value="1" class="swal2-input" style="width:100%; margin: 5px 0;">
                        </div>
                    </div>
                    
                    <div style="display: grid; grid-template-columns: 1fr 1fr 140px; gap: 10px; margin-top: 10px; padding-top: 10px; border-top: 1px solid #f1f5f9; align-items: end;">
                        <div><label style="font-size:0.65rem; font-weight:800;">PRECIO UNITARIO ($):</label><input id="sw-precio" type="number" class="swal2-input" style="margin:5px 0 0 0; font-size:0.85rem;"></div>
                        <div><label style="font-size:0.65rem; font-weight:800;">DESC. TOTAL ($):</label><input id="sw-desc" type="number" value="0" class="swal2-input" style="margin:5px 0 0 0; font-size:0.85rem;"></div>
                        <button type="button" onclick="window.agregarALote()" style="height:42px; background:#4f46e5; color:white; border:none; border-radius:8px; cursor:pointer; font-weight:800; font-size:0.75rem;">
                            <i class="fas fa-plus-circle"></i> AGREGAR
                        </button>
                    </div>
                </div>

                <!-- COLUMNA DERECHA: FORMULARIO LEGAL MSP-024 COMPLETO -->
                <div style="width: 380px; background: #ffffff; padding: 15px; border-radius: 12px; border: 2px solid #cbd5e1; display: flex; flex-direction: column;">
                    <label style="font-weight:900; font-size:0.75rem; color:#0f172a; border-bottom: 2px solid #cbd5e1; padding-bottom: 5px; margin-bottom: 10px;">
                        <i class="fas fa-file-signature"></i> CONSENTIMIENTO INFORMADO (MSP-024)
                    </label>
                    
                    <!-- TEXTO LEGAL -->
                    <div class="msp-scroll" style="font-size: 0.65rem; color: #475569; margin-bottom: 10px; line-height: 1.4; max-height: 70px; overflow-y: auto; background: #f8fafc; padding: 8px; border-radius: 4px; border: 1px solid #e2e8f0;">
                        He facilitado la información completa sobre mis antecedentes. He sido informado de forma clara en qué consiste, los beneficios y posibles riesgos del procedimiento. He escuchado, leído y comprendido la información recibida.
                    </div>

                    <!-- ESPECIALIDAD (autodetectada y editable) -->
                    <label style="font-weight:800; font-size:0.65rem; color:#4f46e5; margin-bottom: 4px; display:block;">
                        <i class="fas fa-tooth"></i> ESPECIALIDAD
                        <span id="esp-auto-tag" style="font-weight:600; color:#10b981; font-size:0.6rem;">(autodetectada)</span>
                    </label>
                    <select id="msp-especialidad" onchange="this.dataset.tocado='1'; document.getElementById('esp-auto-tag').style.display='none'"
                            style="width:100%; padding:7px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.72rem; margin-bottom:10px; background:#f8fafc; color:#1e293b; font-family:'Inter';">
                        <option value="Odontología General">Odontología General</option>
                        <option value="Endodoncia">Endodoncia</option>
                        <option value="Ortodoncia y Ortopedia Maxilar">Ortodoncia y Ortopedia Maxilar</option>
                        <option value="Cirugía Oral y Maxilofacial">Cirugía Oral y Maxilofacial</option>
                        <option value="Periodoncia">Periodoncia</option>
                        <option value="Rehabilitación Oral y Prótesis">Rehabilitación Oral y Prótesis</option>
                        <option value="Odontopediatría">Odontopediatría</option>
                        <option value="Estética y Operatoria Dental">Estética y Operatoria Dental</option>
                        <option value="Implantología Oral">Implantología Oral</option>
                        <option value="Patología y Medicina Oral">Patología y Medicina Oral</option>
                        <option value="Radiología Oral y Maxilofacial">Radiología Oral y Maxilofacial</option>
                    </select>

                    <!-- MOTIVO DE LA CONSULTA -->
                    <label style="font-weight:800; font-size:0.65rem; color:#4f46e5; margin-bottom: 4px; display:block;">
                        <i class="fas fa-comment-medical"></i> MOTIVO DE LA CONSULTA
                    </label>
                    <textarea id="msp-motivo" rows="2" placeholder="Ej: Dolor en pieza 36 al masticar..."
                              style="width:100%; padding:7px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.72rem; margin-bottom:10px; resize:vertical; font-family:'Inter'; box-sizing:border-box;"></textarea>

                    <!-- OBSERVACIONES -->
                    <label style="font-weight:800; font-size:0.65rem; color:#4f46e5; margin-bottom: 4px; display:block;">
                        <i class="fas fa-pen"></i> OBSERVACIONES
                    </label>
                    <textarea id="msp-observaciones" rows="2" placeholder="Notas u observaciones del profesional (opcional)..."
                              style="width:100%; padding:7px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.72rem; margin-bottom:10px; resize:vertical; font-family:'Inter'; box-sizing:border-box;"></textarea>
                    
                    <!-- OPCIONES LEGALES (Aceptación, Negativa, Revocatoria) -->
                    <div style="margin-bottom: 10px; display: flex; flex-direction: column; gap: 6px; background: #f1f5f9; padding: 10px; border-radius: 6px;">
                        <label style="font-size: 0.7rem; font-weight: bold; display: flex; align-items: center; gap: 8px; cursor: pointer;">
                            <input type="radio" name="tipo_msp024" value="aceptar" checked style="accent-color: #10b981; transform: scale(1.2);">
                            <span style="color: #047857;">C. Otorgar Consentimiento</span>
                        </label>
                        <label style="font-size: 0.7rem; font-weight: bold; display: flex; align-items: center; gap: 8px; cursor: pointer;">
                            <input type="radio" name="tipo_msp024" value="negar" style="accent-color: #ef4444; transform: scale(1.2);">
                            <span style="color: #b91c1c;">D. Negativa de Procedimiento</span>
                        </label>
                        <label style="font-size: 0.7rem; font-weight: bold; display: flex; align-items: center; gap: 8px; cursor: pointer;">
                            <input type="radio" name="tipo_msp024" value="revocar" style="accent-color: #f59e0b; transform: scale(1.2);">
                            <span style="color: #b45309;">E. Revocatoria de Consentimiento</span>
                        </label>
                    </div>

                    <!-- REPRESENTANTE LEGAL (menor de edad / no apto) -->
                    <div style="margin-bottom:10px;">
                        <label style="font-size:0.7rem; font-weight:bold; display:flex; align-items:center; gap:8px; cursor:pointer; color:#b45309;">
                            <input type="checkbox" id="chk-no-apto" ${esMenorPaciente ? 'checked disabled' : ''} onchange="window.toggleRepresentante()" style="transform:scale(1.2); accent-color:#f59e0b;">
                            <span>Paciente no apto para firmar (menor / discapacidad)</span>
                        </label>
                        ${esMenorPaciente ? `<div style="font-size:0.62rem; color:#b45309; background:#fffbeb; border:1px solid #fde68a; border-radius:5px; padding:5px 8px; margin-top:5px;"><i class="fas fa-exclamation-triangle"></i> Paciente menor de edad (${edadPaciente} años): firma el representante legal.</div>` : ''}
                    </div>

                    <div id="bloque-representante" style="display:${esMenorPaciente ? 'block' : 'none'}; background:#fff7ed; border:1px solid #fed7aa; border-radius:8px; padding:10px; margin-bottom:10px;">
                        <label style="font-weight:800; font-size:0.62rem; color:#b45309; display:block; margin-bottom:5px;"><i class="fas fa-user-shield"></i> DATOS DEL REPRESENTANTE LEGAL</label>
                        <input id="rep-nombre" placeholder="Nombre completo del representante" value="${repNombrePre}" style="width:100%; padding:6px; border:1px solid #fed7aa; border-radius:5px; font-size:0.72rem; margin-bottom:6px; box-sizing:border-box; font-family:'Inter';">
                        <div style="display:flex; gap:6px;">
                            <input id="rep-cedula" placeholder="Cédula" style="width:50%; padding:6px; border:1px solid #fed7aa; border-radius:5px; font-size:0.72rem; box-sizing:border-box; font-family:'Inter';">
                            <input id="rep-parentesco" placeholder="Parentesco" value="${repParentescoPre}" style="width:50%; padding:6px; border:1px solid #fed7aa; border-radius:5px; font-size:0.72rem; box-sizing:border-box; font-family:'Inter';">
                        </div>
                    </div>

                    <!-- ÁREA DE FIRMA -->
                    <label id="lbl-firma" style="font-weight:800; font-size:0.65rem; color:#4f46e5; margin-bottom: 5px;">${esMenorPaciente ? 'FIRMA DEL REPRESENTANTE LEGAL' : 'FIRMA DEL PACIENTE'}</label>
                    <canvas id="canvas-firma" style="border: 1px dashed #94a3b8; border-radius: 8px; width: 100%; height: 110px; cursor: crosshair; background: #f8fafc;"></canvas>
                    <button type="button" id="btn-enviar-firma-movil" style="width:100%; margin-top:8px; padding:7px; border-radius:6px; border:1px dashed #4f46e5; background:#eef2ff; color:#4f46e5; font-weight:800; font-size:0.66rem; cursor:pointer;">
                        <i class="fas fa-mobile-alt"></i> ENVIAR A FIRMA (CELULAR)
                    </button>
                    <div id="estado-firma-movil" style="font-size:0.6rem; color:#64748b; margin-top:4px; text-align:center; min-height:12px;"></div>
                    <div style="display: flex; justify-content: space-between; margin-top: 8px;">
                        <span style="font-size: 0.65rem; color: #ef4444; cursor: pointer; font-weight: bold; padding: 2px 5px; border-radius: 4px; transition: background 0.2s;" onmouseover="this.style.background='#fee2e2'" onmouseout="this.style.background='transparent'" onclick="if(window.modalFirmaPad) window.modalFirmaPad.clear()">
                            <i class="fas fa-eraser"></i> LIMPIAR FIRMA
                        </span>
                        <span style="font-size: 0.6rem; color: #94a3b8;"><i class="fas fa-exclamation-circle"></i> Firma obligatoria</span>
                    </div>
                </div>

            </div>

            <!-- v4.7.1: QUIÉN PAGA (solo aparece si el paciente tiene convenio vigente) -->
            <div id="lote-cobertura-box" style="display:none; grid-template-columns: 2fr 1fr; gap:8px; align-items:end; margin-bottom:8px; background:#f0fdfa; border:1px solid #99f6e4; border-radius:8px; padding:8px 10px; text-align:left;">
                <div><label style="display:block; font-size:0.65rem; font-weight:800; color:#0f766e; text-transform:uppercase; margin-bottom:3px;"><i class="fas fa-shield-heart"></i> Paga estos tratamientos</label>
                    <select id="lote-cobertura" style="width:100%; padding:7px; border:1px solid #99f6e4; border-radius:6px; font-size:0.8rem;"></select></div>
                <div><label style="display:block; font-size:0.65rem; font-weight:800; color:#0f766e; text-transform:uppercase; margin-bottom:3px;">N.° autorización</label>
                    <input id="lote-autorizacion" style="width:100%; padding:7px; border:1px solid #99f6e4; border-radius:6px; font-size:0.8rem; box-sizing:border-box;"></div>
            </div>

            <!-- TABLA DE RESULTADOS -->
            <div style="max-height: 180px; overflow-y: auto; border: 1px solid #e2e8f0; border-radius: 8px; background: white;">
                <table style="width:100%; border-collapse: collapse; font-size: 0.8rem;">
                    <thead style="background:#f8fafc; position: sticky; top:0; border-bottom:2px solid #e2e8f0;">
                        <tr>
                            <th style="padding:10px; text-align:left;">Tratamiento / Médico</th>
                            <th style="padding:10px; text-align:center;">Pieza</th>
                            <th style="padding:10px; text-align:right;">Total</th>
                            <th style="padding:10px; text-align:center;"></th>
                        </tr>
                    </thead>
                    <tbody id="lote-body"></tbody>
                </table>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '<i class="fas fa-save"></i> Guardar Planificación y Firma',
        confirmButtonColor: '#10b981',
        cancelButtonText: 'Cancelar',
        preConfirm: () => {
            if (listaLote.length === 0) {
                Swal.showValidationMessage('Agregue al menos un ítem a la lista de tratamientos.');
                return false;
            }

            // Los ítems precargados (ej. desde "Sugerencias por Pieza" del Odontograma) pueden
            // llegar sin médico asignado — exigirlo acá también, igual que ya exige el
            // formulario manual de "AGREGAR", en vez de guardar un tratamiento sin doctor.
            const sinMedico = listaLote.findIndex(it => !it.id_usuario_medico);
            if (sinMedico !== -1) {
                Swal.showValidationMessage(`Falta asignar médico en "${listaLote[sinMedico].nombre}" — use el lápiz de edición en la tabla.`);
                return false;
            }

            // ¿Requiere representante? (menor de edad o checkbox no-apto)
            const chkNoApto = document.getElementById('chk-no-apto');
            const requiereRep = !!(chkNoApto && chkNoApto.checked);

            // Recolectar la firma de forma OBLIGATORIA
            if (!window.modalFirmaPad || window.modalFirmaPad.isEmpty()) {
                Swal.showValidationMessage(requiereRep
                    ? 'El MSP-024 requiere la firma obligatoria del representante legal.'
                    : 'El formulario MSP-024 requiere la firma obligatoria del paciente.');
                return false;
            }

            // Validar datos del representante cuando aplica
            let representante = { nombre: '', cedula: '', parentesco: '' };
            if (requiereRep) {
                representante.nombre     = document.getElementById('rep-nombre')?.value?.trim() || '';
                representante.cedula     = document.getElementById('rep-cedula')?.value?.trim() || '';
                representante.parentesco = document.getElementById('rep-parentesco')?.value?.trim() || '';
                if (!representante.nombre || !representante.cedula) {
                    Swal.showValidationMessage('Ingrese al menos nombre y cédula del representante legal.');
                    return false;
                }
            }

            const base64Firma = window.modalFirmaPad.toDataURL('image/png');

            // Extraer el estado legal seleccionado del MSP-024
            const tipoMsp = document.querySelector('input[name="tipo_msp024"]:checked').value;
            const aceptado = tipoMsp === 'aceptar' ? 1 : 0;
            const revocatoria = tipoMsp === 'revocar' ? 1 : 0;

            // Especialidad (autodetectada/editable) y observaciones
            const especialidad = document.getElementById('msp-especialidad')?.value || 'Odontología General';
            const observaciones = document.getElementById('msp-observaciones')?.value?.trim() || '';
            const motivoConsulta = document.getElementById('msp-motivo')?.value?.trim() || '';

            // Convenio / seguro que paga (null = particular)
            const cobertura = window.conveniosModule ? window.conveniosModule.leerSelectorCobertura() : null;
            if (cobertura && cobertura.error) {
                Swal.showValidationMessage(cobertura.error);
                return false;
            }

            // Retornamos todo estructurado
            return {
                cobertura: cobertura,
                tratamientos: listaLote,
                firma: base64Firma,
                especialidad: especialidad,
                observaciones: observaciones,
                motivo_consulta: motivoConsulta,
                representante: representante,
                requiere_representante: requiereRep ? 1 : 0,
                consentimiento: {
                    aceptado: aceptado,
                    revocatoria: revocatoria
                }
            };
        },
        didOpen: async () => {
            if (window.conveniosModule) window.conveniosModule.llenarSelectorCobertura(idPaciente);
            const tooltip = document.getElementById('v-tooltip');
            const pInput = document.getElementById('sw-pieza');

            // --- TOGGLE REPRESENTANTE LEGAL ---
            window.toggleRepresentante = function() {
                const chk = document.getElementById('chk-no-apto');
                const bloque = document.getElementById('bloque-representante');
                const lbl = document.getElementById('lbl-firma');
                const activo = !!(chk && chk.checked);
                if (bloque) bloque.style.display = activo ? 'block' : 'none';
                if (lbl) lbl.innerText = activo ? 'FIRMA DEL REPRESENTANTE LEGAL' : 'FIRMA DEL PACIENTE';
            };

            // --- INICIALIZAR LA FIRMA DE MANERA SEGURA ---
            const canvasFirma = document.getElementById('canvas-firma');
            if (canvasFirma) {
                const ratio = Math.max(window.devicePixelRatio || 1, 1);
                canvasFirma.width = canvasFirma.offsetWidth * ratio;
                canvasFirma.height = canvasFirma.offsetHeight * ratio;
                canvasFirma.getContext("2d").scale(ratio, ratio);

                if (typeof SignaturePad !== 'undefined') {
                    window.modalFirmaPad = new SignaturePad(canvasFirma, {
                        backgroundColor: 'rgba(255, 255, 255, 0)',
                        penColor: 'rgb(15, 23, 42)'
                    });
                } else {
                    console.warn("La librería SignaturePad no está definida.");
                    const ctx = canvasFirma.getContext("2d");
                    ctx.font = "10px Arial"; ctx.fillStyle = "#ef4444";
                    ctx.fillText("Error: Librería SignaturePad no cargada", 10, 20);
                }
            }

            // --- FIRMA REMOTA DESDE EL CELULAR (opcional, además del mouse/trackpad) ---
            // Reusa la MISMA conexión socket que ya arma js/app.js (window.socketRT) — no abre
            // una segunda. Solo llena el mismo canvas de siempre con lo que mande el celular;
            // el resto del flujo (preConfirm, guardado, etc.) no se toca para nada.
            (function() {
                const btnEnviarMovil = document.getElementById('btn-enviar-firma-movil');
                const estadoMovil = document.getElementById('estado-firma-movil');
                if (!btnEnviarMovil || !estadoMovil) return;

                let requestIdActivo = null;
                let manejadorFirmaRecibida = null;

                const limpiarSolicitud = () => {
                    if (window.socketRT && manejadorFirmaRecibida) {
                        window.socketRT.off('firma-recibida', manejadorFirmaRecibida);
                    }
                    manejadorFirmaRecibida = null;
                };

                btnEnviarMovil.onclick = () => {
                    if (!window.socketRT || !window.socketRT.connected) {
                        estadoMovil.style.color = '#dc2626';
                        estadoMovil.innerText = 'Sin conexión en tiempo real con el servidor.';
                        return;
                    }
                    limpiarSolicitud();
                    requestIdActivo = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

                    const nombrePaciente = `${perfilPaciente.Nombres || ''} ${perfilPaciente.Apellidos || ''}`.trim();

                    // El servidor ya sabe a qué clínica pertenece este socket (por el token
                    // que verificó al conectar) — no hace falta mandarle un id_clinica acá.
                    window.socketRT.emit('solicitar-firma', {
                        requestId: requestIdActivo,
                        paciente_nombre: nombrePaciente || 'Paciente',
                        resumen: listaLote.length ? listaLote.map(it => it.nombre).join(', ') : 'Sin procedimientos agregados aún'
                    });

                    estadoMovil.style.color = '#4f46e5';
                    estadoMovil.innerText = '📱 Esperando firma en el celular...';

                    manejadorFirmaRecibida = (payload) => {
                        if (!payload || payload.requestId !== requestIdActivo) return;
                        if (window.modalFirmaPad) window.modalFirmaPad.fromDataURL(payload.firma_base64);
                        estadoMovil.style.color = '#059669';
                        estadoMovil.innerText = '✅ Firma recibida del celular.';
                        limpiarSolicitud();
                    };
                    window.socketRT.on('firma-recibida', manejadorFirmaRecibida);
                };

                // Si el doctor cierra el modal (cancela o guarda) con una solicitud activa,
                // avisa al celular para que la saque de su lista de pendientes.
                window._cancelarFirmaMovilPendiente = () => {
                    if (requestIdActivo && window.socketRT) {
                        window.socketRT.emit('cancelar-firma', { requestId: requestIdActivo });
                    }
                    limpiarSolicitud();
                };
            })();

            // 1. RENDERIZAR TABLA
            // `filaEditando` controla qué fila (si alguna) se muestra en modo edición inline.
            // NO se usa un Swal.fire anidado para editar: SweetAlert2 solo sostiene UNA instancia
            // global, así que abrir un segundo Swal.fire mientras este modal está abierto lo
            // reemplaza y resuelve el de este modal como "cancelado" — eso sacaba al doctor de
            // vuelta al Odontograma como si hubiera cancelado toda la planificación.
            let filaEditando = -1;
            let cieTempEdicion = null;

            window.renderLoteTable = () => {
                const tbody = document.getElementById('lote-body');
                if (!tbody) return;
                tbody.innerHTML = listaLote.length === 0
                    ? '<tr><td colspan="4" style="text-align:center; padding:15px; color:#94a3b8;">No hay ítems en el lote</td></tr>'
                    : listaLote.map((item, index) => {
                        if (index === filaEditando) {
                            return `
                            <tr style="border-bottom:1px solid #f1f5f9; background:#f8fafc;">
                                <td colspan="4" style="padding:10px;">
                                    <div style="font-size:0.7rem; font-weight:800; color:#1e293b; margin-bottom:8px;">${item.nombre}</div>
                                    <div style="display:flex; gap:10px; align-items:flex-end; flex-wrap:wrap;">
                                        <div style="flex:1; min-width:150px;">
                                            <label style="font-size:0.62rem; font-weight:800; color:#4f46e5;">MÉDICO</label>
                                            <select id="inline-medico" class="swal2-select" style="width:100%; margin:2px 0 0; font-size:0.75rem;">
                                                <option value="">-- Seleccione --</option>
                                                ${medicos.map(m => `<option value="${m.ID_Usuario}" ${item.id_usuario_medico == m.ID_Usuario ? 'selected' : ''}>Dr. ${m.Apellidos} ${m.Nombres}</option>`).join('')}
                                            </select>
                                        </div>
                                        <div style="width:100px;">
                                            <label style="font-size:0.62rem; font-weight:800; color:#4f46e5;">DESC. ($)</label>
                                            <input id="inline-desc" type="number" value="${item.descuento || 0}" class="swal2-input" style="width:100%; margin:2px 0 0; font-size:0.75rem;">
                                        </div>
                                        <div style="flex:1.3; min-width:180px; position:relative;">
                                            <label style="font-size:0.62rem; font-weight:800; color:#4f46e5;">DIAGNÓSTICO CIE-10</label>
                                            <input id="inline-cie" type="text" placeholder="Buscar..." value="${item.cie_texto || ''}" class="swal2-input" style="width:100%; margin:2px 0 0; font-size:0.75rem;" oninput="window.buscarCieInline(this.value)">
                                            <div id="inline-cie-res" style="position:absolute; top:100%; left:0; z-index:20; background:white; border:1px solid #cbd5e1; border-radius:6px; width:100%; max-height:130px; overflow-y:auto; display:none;"></div>
                                        </div>
                                        <div style="display:flex; gap:6px;">
                                            <button type="button" onclick="window.guardarEdicionLote(${index})" style="background:#10b981; color:white; border:none; padding:9px 14px; border-radius:6px; font-weight:800; cursor:pointer; font-size:0.75rem;">Guardar</button>
                                            <button type="button" onclick="window.cancelarEdicionLote()" style="background:#94a3b8; color:white; border:none; padding:9px 12px; border-radius:6px; font-weight:800; cursor:pointer;"><i class="fas fa-times"></i></button>
                                        </div>
                                    </div>
                                </td>
                            </tr>`;
                        }

                        // Los ítems que vienen de "Exportar a Tratamiento" (odontograma.js) traen
                        // `cara` (singular) y `hallazgo_origen` (qué hallazgo lo generó, ej.
                        // "Caries"). Los que se agregan a mano acá traen `caras` (plural, checkboxes
                        // marcados). Antes solo se mostraba `caras`, así que los ítems exportados
                        // quedaban sin mostrar ni la cara ni el motivo — la "tarjetita" que faltaba.
                        const caraTexto = item.caras || item.cara || '';
                        return `
                        <tr style="border-bottom:1px solid #f1f5f9;">
                            <td style="padding:8px;">
                                <strong>${item.nombre}</strong><br>
                                <small style="color:#64748b;">${item.nombre_medico || ''}</small>
                                ${item.cie_cod ? `<br><small style="color:#4f46e5; font-weight:700;">Diag: ${item.cie_cod}</small>` : ''}
                                ${item.hallazgo_origen ? `<br><small style="color:#b91c1c; font-weight:700;"><i class="fas fa-notes-medical"></i> Sugerido por: ${item.hallazgo_origen}</small>` : ''}
                            </td>
                            <td style="padding:8px; text-align:center;"><span style="background:#eef2ff; color:#4f46e5; padding:2px 6px; border-radius:4px; font-weight:800;">${item.numero_diente || 'Gral'}</span> ${caraTexto ? `<small>(${caraTexto})</small>` : ''}</td>
                            <td style="padding:8px; text-align:right; font-weight:800;">
                                $${item.costo_total.toFixed(2)}
                                ${item.descuento ? `<br><small style="color:#059669; font-weight:700;">Desc: $${parseFloat(item.descuento).toFixed(2)}</small>` : ''}
                            </td>
                            <td style="padding:8px; text-align:center; white-space:nowrap;">
                                <button onclick="window.editarItemLote(${index})" title="Editar médico, descuento y diagnóstico" style="color:#4f46e5; background:none; border:none; cursor:pointer; margin-right:8px;"><i class="fas fa-pencil-alt"></i></button>
                                <button onclick="window.quitarDeLote(${index})" style="color:#ef4444; background:none; border:none; cursor:pointer;"><i class="fas fa-trash"></i></button>
                            </td>
                        </tr>
                    `;
                    }).join('');
            };

            window.editarItemLote = (index) => {
                filaEditando = index;
                cieTempEdicion = { cod: listaLote[index].cie_cod || null, texto: listaLote[index].cie_texto || null };
                window.renderLoteTable();
            };

            window.cancelarEdicionLote = () => {
                filaEditando = -1;
                cieTempEdicion = null;
                window.renderLoteTable();
            };

            window.buscarCieInline = (valor) => {
                const cont = document.getElementById('inline-cie-res');
                if (!cont) return;
                const termino = (valor || '').toLowerCase();
                if (!termino || termino.length < 2) { cont.style.display = 'none'; return; }
                const resultados = (window.CATALOGO_CIE10 || []).filter(it =>
                    it.c.toLowerCase().includes(termino) || it.d.toLowerCase().includes(termino)
                ).slice(0, 15);
                cont.innerHTML = resultados.length ? resultados.map(it =>
                    `<div class="inline-cie-opt" data-cod="${it.c}" data-txt="${it.d.replace(/"/g, '&quot;')}" style="padding:6px 8px; cursor:pointer; font-size:0.72rem; border-bottom:1px solid #f1f5f9;"><strong style="color:#4f46e5;">${it.c}</strong> - ${it.d}</div>`
                ).join('') : '<div style="padding:8px; font-size:0.72rem; color:#94a3b8;">Sin resultados</div>';
                cont.style.display = 'block';
                cont.querySelectorAll('.inline-cie-opt').forEach(div => {
                    div.onclick = () => {
                        cieTempEdicion = { cod: div.dataset.cod, texto: div.dataset.txt };
                        document.getElementById('inline-cie').value = div.dataset.txt;
                        cont.style.display = 'none';
                    };
                });
            };

            window.guardarEdicionLote = (index) => {
                const item = listaLote[index];
                if (!item) return;
                const medSel = document.getElementById('inline-medico');
                const desc = parseFloat(document.getElementById('inline-desc').value) || 0;

                item.id_usuario_medico = medSel.value;
                item.nombre_medico = medSel.value ? medSel.options[medSel.selectedIndex].text : '';
                item.descuento = desc;
                item.costo_total = Math.max(0, (item.precio_lista * (item.cantidad || 1)) - desc);
                item.saldo_pendiente = item.costo_total;
                item.cie_cod = cieTempEdicion ? cieTempEdicion.cod : item.cie_cod;
                item.cie_texto = cieTempEdicion ? cieTempEdicion.texto : item.cie_texto;

                filaEditando = -1;
                cieTempEdicion = null;
                window.renderLoteTable();
            };

            // 2. AGREGAR AL LOTE
            window.agregarALote = () => {
                const sel = document.getElementById('sw-servicio');
                const med = document.getElementById('sw-medico');
                const cieInput = document.getElementById('buscar_cie_tra');
                
                if (!sel.value || !med.value) return Swal.showValidationMessage('Complete Servicio y Médico');
                
                const s = sel.options[sel.selectedIndex];
                const pre = parseFloat(document.getElementById('sw-precio').value || 0);
                const cant = parseInt(document.getElementById('sw-cantidad').value || 1);
                const desc = parseFloat(document.getElementById('sw-desc').value || 0);
                const sub = (pre * cant) - desc;

                listaLote.push({
                    id_paciente: idPaciente, 
                    id_prestacion: sel.value, 
                    id_usuario_medico: med.value,
                    nombre_medico: med.options[med.selectedIndex].text, 
                    nombre: s.dataset.nombre,
                    numero_diente: pInput.value || null, 
                    caras: Array.from(document.querySelectorAll('input[name="cara-diente"]:checked')).map(cb => cb.value).join(','),
                    cantidad: cant, 
                    precio_lista: pre, 
                    descuento: desc, 
                    costo_total: sub, 
                    saldo_pendiente: sub,
                    cie_cod: typeof cieSeleccionadoCod !== 'undefined' ? cieSeleccionadoCod : null,
                    cie_texto: typeof cieSeleccionadoTexto !== 'undefined' ? cieSeleccionadoTexto : null
                });

                window.renderLoteTable();

                // AUTODETECTAR ESPECIALIDAD según los procedimientos del lote
                // (solo si el doctor aún no la cambió manualmente)
                window.autoDetectarEspecialidad();

                // LIMPIEZA
                pInput.value = ""; 
                if(cieInput) cieInput.value = "";
                if(typeof cieSeleccionadoCod !== 'undefined') cieSeleccionadoCod = null;
                if(typeof cieSeleccionadoTexto !== 'undefined') cieSeleccionadoTexto = null;
                document.querySelectorAll('input[name="cara-diente"]').forEach(c => c.checked = false);
            };

            window.quitarDeLote = (i) => { listaLote.splice(i, 1); window.renderLoteTable(); };

            // --- AUTODETECCIÓN DE ESPECIALIDAD (espejo de la lógica del backend) ---
            window._mapaEspecialidades = {
                'conducto':'Endodoncia','endodoncia':'Endodoncia','pulp':'Endodoncia','necropulp':'Endodoncia',
                'extraccion':'Cirugía Oral y Maxilofacial','exodoncia':'Cirugía Oral y Maxilofacial',
                'cirugia':'Cirugía Oral y Maxilofacial','cordal':'Cirugía Oral y Maxilofacial',
                'tercer molar':'Cirugía Oral y Maxilofacial','biopsia':'Cirugía Oral y Maxilofacial',
                'ortodoncia':'Ortodoncia y Ortopedia Maxilar','bracket':'Ortodoncia y Ortopedia Maxilar',
                'alineador':'Ortodoncia y Ortopedia Maxilar','ortopedia':'Ortodoncia y Ortopedia Maxilar',
                'periodon':'Periodoncia','curetaje':'Periodoncia','raspado':'Periodoncia','gingiv':'Periodoncia',
                'profilaxis':'Periodoncia','limpieza':'Periodoncia','destartraje':'Periodoncia',
                'corona':'Rehabilitación Oral y Prótesis','perno':'Rehabilitación Oral y Prótesis',
                'protesis':'Rehabilitación Oral y Prótesis','puente':'Rehabilitación Oral y Prótesis',
                'incrustacion':'Rehabilitación Oral y Prótesis',
                'implante':'Implantología Oral','implantolog':'Implantología Oral',
                'carilla':'Estética y Operatoria Dental','blanqueamiento':'Estética y Operatoria Dental',
                'estetica':'Estética y Operatoria Dental','resina':'Estética y Operatoria Dental',
                'restauracion':'Estética y Operatoria Dental','calza':'Estética y Operatoria Dental',
                'sellante':'Estética y Operatoria Dental','obturacion':'Estética y Operatoria Dental',
                'pediatr':'Odontopediatría','pulpotomia':'Odontopediatría',
                'radiograf':'Radiología Oral y Maxilofacial','tomograf':'Radiología Oral y Maxilofacial'
            };
            window.autoDetectarEspecialidad = () => {
                const selectEsp = document.getElementById('msp-especialidad');
                if (!selectEsp || selectEsp.dataset.tocado === '1') return; // respeta cambio manual
                let detectada = 'Odontología General';
                outer:
                for (const t of listaLote) {
                    const n = (t.nombre || '').toLowerCase();
                    for (const key in window._mapaEspecialidades) {
                        if (n.includes(key)) { detectada = window._mapaEspecialidades[key]; break outer; }
                    }
                }
                selectEsp.value = detectada;
                const tag = document.getElementById('esp-auto-tag');
                if (tag) tag.style.display = 'inline';
            };

            document.getElementById('sw-servicio').onchange = (e) => {
                document.getElementById('sw-precio').value = e.target.options[e.target.selectedIndex].dataset.precio;
            };

            // --- CARGAR ODONTOGRAMA ORIGINAL ---
            const res = await window.api.get(`/odontograma/${idPaciente}`);
            if (res && res.status === "Success") {
                const edad = parseInt(res.perfil?.Edad || 20);
                let config = {};

                if (edad < 6) {
                    config = { 'v-c1': [55,54,53,52,51], 'v-c2': [61,62,63,64,65], 'v-c4': [85,84,83,82,81], 'v-c3': [71,72,73,74,75] };
                } else if (edad >= 6 && edad <= 12) {
                    config = { 
                        'v-c1': [18,17,16,15,14,13,12,11, 55,54,53,52,51], 
                        'v-c2': [21,22,23,24,25,26,27,28, 61,62,63,64,65], 
                        'v-c4': [48,47,46,45,44,43,42,41, 85,84,83,82,81], 
                        'v-c3': [31,32,33,34,35,36,37,38, 71,72,73,74,75] 
                    };
                } else {
                    config = { 'v-c1': [18,17,16,15,14,13,12,11], 'v-c2': [21,22,23,24,25,26,27,28], 'v-c4': [48,47,46,45,44,43,42,41], 'v-c3': [31,32,33,34,35,36,37,38] };
                }

                Object.keys(config).forEach(quad => {
                    const container = document.getElementById(quad);
                    if (container) container.innerHTML = config[quad].map(n => `
                        <div class="v-tooth-target v-tooth-wrapper" id="v-unit-${n}" data-n="${n}" onclick="document.getElementById('sw-pieza').value = ${n};">
                            <span class="v-num" style="${n > 50 ? 'color: #4f46e5;' : ''}">${n}</span>
                            <div class="v-zona-raiz" data-cara="Raiz" title="Raíz (R)">R</div>
                            <div class="v-tooth-container">
                                <img src="assets/dientes/${n}.png" class="v-tooth-img" onerror="this.style.display='none'">
                                <svg viewBox="0 0 100 100" class="v-tooth-svg" data-v-svg="${n}">
                                    <polygon points="0,0 100,0 75,25 25,25" class="v-cara-odo" data-cara="Superior"/>
                                    <polygon points="100,0 100,100 75,75 75,25" class="v-cara-odo" data-cara="Derecha"/>
                                    <polygon points="100,100 0,100 25,75 75,75" class="v-cara-odo" data-cara="Inferior"/>
                                    <polygon points="0,0 0,100 25,75 25,25" class="v-cara-odo" data-cara="Izquierda"/>
                                    <rect x="25" y="25" width="50" height="50" class="v-cara-odo" data-cara="Centro"/>
                                </svg>
                            </div>
                        </div>`).join('');
                });

                const mapaEstados = { 
                    'Caries': 'caries', 'Fractura': 'fractura', 'Resina': 'resina', 
                    'Carilla Resina': 'carilla_resina', 'Carilla Porcelana': 'carilla_porcelana', 
                    'Corona': 'corona', 'Protesis Fija': 'protesis_fija', 'Endodoncia': 'endodoncia', 
                    'Sellante': 'sellante', 'Raiz': 'raiz', 'Extraer': 'extraer'
                };

                const mapaCaras = {
                    'Superior': 'Superior', 'Vestibular': 'Superior', 'V': 'Superior',
                    'Inferior': 'Inferior', 'Palatino': 'Inferior', 'Lingual': 'Inferior', 'P': 'Inferior', 'L': 'Inferior',
                    'Derecha': 'Derecha', 'Distal': 'Derecha', 'D': 'Derecha',
                    'Izquierda': 'Izquierda', 'Mesial': 'Izquierda', 'M': 'Izquierda',
                    'Centro': 'Centro', 'Oclusal': 'Centro', 'O': 'Centro'
                };

                // res.hallazgos ya viene ordenado por fecha ascendente (ORDER BY Fecha ASC en el
                // backend), así que un estado más nuevo para la MISMA cara/pieza debe REEMPLAZAR
                // al viejo, no sumarse. Antes esto usaba classList.add() sin sacar nada, así que
                // una pieza con Caries -> Resina (historial preservado) terminaba con las dos
                // clases CSS puestas a la vez, y ganaba la que estuviera declarada más abajo en el
                // <style> de arriba — no la que realmente fuera el estado actual del diente.
                const ESTADOS_REHAB_LOTE = ['Protesis', 'Protesis Fija', 'Protesis Removible', 'Implante', 'Puente', 'Corona', 'Corona Fija'];

                res.hallazgos.forEach(h => {
                    const unit = document.getElementById(`v-unit-${h.Numero_Diente}`);
                    const svg = document.querySelector(`[data-v-svg="${h.Numero_Diente}"]`);
                    if (!svg || !unit) return;

                    // Si esta pieza había quedado marcada Ausente y llega una rehabilitación más
                    // nueva (prótesis/implante/corona/puente), hay que sacar el gris de "Ausente".
                    if (ESTADOS_REHAB_LOTE.includes(h.Estado)) svg.classList.remove('ausente-total');

                    if (h.Estado === 'Ausente') svg.classList.add('ausente-total');
                    if (h.Estado === 'Ortodoncia') unit.classList.add('ortodoncia-total');
                    if (h.Estado === 'Periodontitis') unit.classList.add('periodontitis-total');
                    if (h.Estado === 'Supernumerario') unit.classList.add('supernumerario-total');

                    const estadoClase = mapaEstados[h.Estado];
                    if (estadoClase) {
                        const esCoberturaTotal = ['Corona', 'Carilla Resina', 'Carilla Porcelana', 'Protesis Fija', 'Extraer', 'Raiz'].includes(h.Estado);

                        // IMPORTANTE: .v-cara-odo son <polygon>/<rect> DENTRO de un <svg> — en SVG
                        // la propiedad .className NO es un string editable (es un SVGAnimatedString
                        // de solo lectura), así que asignarle un valor no cambia nada visualmente.
                        // Hay que usar setAttribute('class', ...) como ya hace el resto del código
                        // para estos mismos elementos (ver pintarHallazgos() en odontograma.js).
                        if (h.Cara_Diente === 'General' || esCoberturaTotal) {
                            svg.querySelectorAll('.v-cara-odo').forEach(c => c.setAttribute('class', `v-cara-odo ${estadoClase}`));
                        } else if (h.Cara_Diente === 'Raiz') {
                            const vRaiz = unit.querySelector('.v-zona-raiz'); // esto sí es un <div> HTML normal
                            if (vRaiz) vRaiz.className = `v-zona-raiz ${estadoClase}`;
                        } else {
                            const caraNombre = mapaCaras[h.Cara_Diente] || h.Cara_Diente;
                            const elCara = svg.querySelector(`[data-cara="${caraNombre}"]`);
                            if (elCara) elCara.setAttribute('class', `v-cara-odo ${estadoClase}`);
                        }
                    }
                });

                document.querySelectorAll('.v-tooth-target').forEach(el => {
                    el.onmouseenter = (e) => {
                        const h = res.hallazgos.filter(x => x.Numero_Diente == el.dataset.n);
                        if (h.length > 0) {
                            tooltip.style.display = 'block';
                            tooltip.innerHTML = `<strong>Pieza ${el.dataset.n}</strong><br>` + h.map(i => `• ${i.Cara_Diente}: ${i.Estado}`).join('<br>');
                        }
                    };
                    el.onmousemove = (e) => { tooltip.style.left = (e.clientX + 15) + 'px'; tooltip.style.top = (e.clientY + 15) + 'px'; };
                    el.onmouseleave = () => tooltip.style.display = 'none';
                });
            }
            window.renderLoteTable();
        },
        willClose: () => {
            // El modal se cierra (guardado o cancelado): si había una firma remota pendiente
            // en el celular, avisa para que la quite de su lista.
            if (window._cancelarFirmaMovilPendiente) {
                window._cancelarFirmaMovilPendiente();
                window._cancelarFirmaMovilPendiente = null;
            }
        }
    });

    // --- INTEGRACIÓN DEL GUARDADO FINAL AL BACKEND ---
    if (resultadoLote) {
    try {
        const payload = {
            tratamientos:              resultadoLote.tratamientos,
            firma_paciente:            resultadoLote.firma,
            especialidad:              resultadoLote.especialidad,
            observaciones:             resultadoLote.observaciones,
            motivo_consulta:           resultadoLote.motivo_consulta,
            representante:             resultadoLote.representante,
            requiere_representante:    resultadoLote.requiere_representante,
            consentimiento_aceptado:   resultadoLote.consentimiento.aceptado,
            consentimiento_revocatoria: resultadoLote.consentimiento.revocatoria,
            id_presupuesto_origen:     idPresupuestoOrigen || null,
            cobertura:                 resultadoLote.cobertura || null
        };
        
        const resPost = await window.api.post('/tratamientos/asignar-lote', payload);
        
        if (resPost.status === 'Success') {
 
            // ✅ FIX CLAVE: El backend ahora devuelve datos del médico y el ID del consentimiento.
            // Los inyectamos en datosLote para que imprimirMSP024 no tenga que adivinarlos.
            const datosParaImprimir = {
                ...resultadoLote,
                especialidad:  resPost.especialidad  || resultadoLote.especialidad,
                observaciones: resPost.observaciones || resultadoLote.observaciones,
                motivo_consulta: resPost.motivo_consulta || resultadoLote.motivo_consulta,
                representante: resPost.representante  || resultadoLote.representante,
                requiere_representante: resPost.requiere_representante ?? resultadoLote.requiere_representante,
                consentimiento: {
                    ...resultadoLote.consentimiento,
                    // Enriquecemos con lo que devuelve el backend
                    ID_Consentimiento: resPost.id_consentimiento,
                    ID_Plan:           resPost.ids_plan?.[0],
                    Hash_Digital:      resPost.hash_digital,
                }
            };
 
            // ✅ FIX: El médico ahora viene del backend con Registro_Sanitario correcto.
            // Lo metemos en el primer tratamiento del lote para que imprimirMSP024 lo encuentre.
            if (resPost.medico && datosParaImprimir.tratamientos?.length > 0) {
                datosParaImprimir.tratamientos[0].Nombre_Medico  = resPost.medico.nombre;
                datosParaImprimir.tratamientos[0].nombre_medico  = resPost.medico.nombre;
                datosParaImprimir.tratamientos[0].Codigo_Medico  = resPost.medico.registro_msp;
                datosParaImprimir.tratamientos[0].medico_codigo  = resPost.medico.registro_msp;
            }
            datosParaImprimir.clinica = resPost.clinica || {};
            Swal.fire({ 
                icon: 'success', 
                title: 'Planificación y MSP-024 Guardados', 
                text: resPost.message,
                timer: 1500, 
                showConfirmButton: false 
            }).then(() => {
                Swal.fire({
                    title: '¿Imprimir Formulario 024?',
                    text: "El consentimiento se guardó correctamente. ¿Desea imprimir el documento físico firmado?",
                    icon: 'question',
                    showCancelButton: true,
                    confirmButtonColor: '#4f46e5',
                    cancelButtonColor: '#64748b',
                    confirmButtonText: '<i class="fas fa-print"></i> Sí, Imprimir',
                    cancelButtonText: 'Cerrar'
                }).then((result) => {
                    if (result.isConfirmed) {
                        // ✅ Ahora pasamos datosParaImprimir que ya tiene médico + hash + ID
                        window.imprimirMSP024(datosParaImprimir, idPaciente);
                    }
                });
            });
 
            if (window.tratamientosModule?.init) window.tratamientosModule.init(idPaciente);
            if (window.odontogramaModule?.init)  window.odontogramaModule.init(idPaciente);
 
        } else {
            Swal.fire('Error', resPost.message || 'No se pudo guardar la información', 'error');
        }
    } catch (error) {
        console.error("Error en post:", error);
        Swal.fire('Error de Red', 'No se pudo conectar con el servidor', 'error');
    }
}

};

// --- CATÁLOGO DE PRESTACIONES ---
window.renderCatalogoLateral = async function() {
    const contenedor = document.getElementById('listaCatalogo');
    if (!contenedor) return;

    try {
        const servicios = await window.api.get('/tratamientos/catalogo');
        window.router.catalogoPrestaciones = Array.isArray(servicios) ? servicios : [];

        if (window.router.catalogoPrestaciones.length === 0) {
            contenedor.innerHTML = '<p style="text-align:center; color:#94a3b8; font-size:0.8rem; margin-top:20px;">Catálogo vacío.</p>';
            return;
        }

        // v4.9.0 (de AMETRA Advanced): buscador + aviso de servicios sin tarifa ($0)
        let filtros = document.getElementById('cat-filtros');
        if (!filtros) {
            contenedor.insertAdjacentHTML('beforebegin', `<div id="cat-filtros" style="display:grid; gap:6px; margin:0 15px 10px; box-sizing:border-box;">
                <input id="cat-filtro-texto" type="search" placeholder="Buscar servicio…" style="width:100%; padding:8px 10px; border:1px solid #e2e8f0; border-radius:8px; font-size:0.8rem; box-sizing:border-box;">
                <div id="cat-filtro-info" style="font-size:0.7rem; color:#94a3b8;"></div></div>`);
            document.getElementById('cat-filtro-texto').oninput = () => window.pintarCatalogoLateral();
        }
        window.pintarCatalogoLateral();
    } catch (error) {
        console.error("Error al renderizar catálogo lateral", error);
    }
};

window.pintarCatalogoLateral = function() {
    const contenedor = document.getElementById('listaCatalogo');
    if (!contenedor) return;
    {
        const norm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        const txt = norm((document.getElementById('cat-filtro-texto') || {}).value);
        const visibles = (window.router.catalogoPrestaciones || [])
            .filter(s => !txt || norm(s.Nombre_Prestacion).includes(txt))
            .sort((a, b) => String(a.Nombre_Prestacion || '').localeCompare(String(b.Nombre_Prestacion || ''), 'es'));
        const sinTarifa = visibles.filter(s => !(Number(s.Precio_Base) > 0)).length;
        const info = document.getElementById('cat-filtro-info');
        if (info) info.innerHTML = `${visibles.length} servicio(s)${sinTarifa ? ` · <span style="color:#b45309">${sinTarifa} sin tarifa</span>` : ''}`;
        if (!visibles.length) { contenedor.innerHTML = '<p style="text-align:center; color:#94a3b8; font-size:0.8rem; margin-top:20px;">Sin servicios con ese nombre.</p>'; return; }

        contenedor.innerHTML = visibles.map(s => `
            <div class="catalogo-card" style="display:flex; justify-content:space-between; align-items:center; background:white; padding:10px; margin-bottom:8px; border-radius:8px; border:1px solid #e2e8f0;">
                <div>
                    <div style="font-weight: bold; color: #1e293b; font-size: 0.85rem;">${s.Nombre_Prestacion}</div>
                    ${Number(s.Precio_Base) > 0 ? `<div style="color: #10b981; font-weight: 800; font-size: 0.8rem;">$${parseFloat(s.Precio_Base).toFixed(2)}</div>` : '<div style="color:#b45309; font-weight:700; font-size:0.75rem;">$0.00 · sin tarifa</div>'}
                </div>
                <div style="display:flex; gap:4px;">
                    <button onclick="window.editarPrestacion(${s.ID_Prestacion})" title="Editar nombre o precio" style="background: none; border: none; color: #cbd5e1; cursor: pointer; transition: color 0.2s;" onmouseover="this.style.color='#4f46e5'" onmouseout="this.style.color='#cbd5e1'">
                        <i class="fas fa-pen"></i>
                    </button>
                    <button onclick="window.borrarPrestacion(${s.ID_Prestacion})" title="Eliminar" style="background: none; border: none; color: #cbd5e1; cursor: pointer; transition: color 0.2s;" onmouseover="this.style.color='#ef4444'" onmouseout="this.style.color='#cbd5e1'">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                </div>
            </div>
        `).join('');
    }
};

window.modalGestionarCatalogo = async function() {
    const { value: formValues } = await Swal.fire({
        title: 'Nuevo Servicio Médico',
        html: `
            <div style="text-align:left;">
                <label style="font-size:0.8rem; font-weight:bold;">Nombre de la Prestación:</label>
                <input id="cat-nombre" class="swal2-input" placeholder="Ej: Resina Simple" style="width:100%; margin: 5px 0 15px 0;">
                <label style="font-size:0.8rem; font-weight:bold;">Precio Base $:</label>
                <input id="cat-precio" type="number" class="swal2-input" placeholder="0.00" style="width:100%; margin: 5px 0 0 0;">
            </div>
        `,
        confirmButtonText: 'Registrar',
        confirmButtonColor: '#4f46e5',
        showCancelButton: true,
        preConfirm: () => {
            const nombre = document.getElementById('cat-nombre').value;
            const precio = document.getElementById('cat-precio').value;
            if (!nombre || !precio) return Swal.showValidationMessage('Todos los campos son obligatorios');
            return { nombre, precio: parseFloat(precio) };
        }
    });

    if (formValues) {
        window.api.post('/tratamientos/catalogo/nuevo', formValues).then(res => {
            if (res.status === 'Success') {
                Swal.fire({ icon: 'success', title: 'Agregado', timer: 1000, showConfirmButton: false });
                window.renderCatalogoLateral();
            }
        });
    }
};

// Editar un servicio del catálogo (usa el endpoint /catalogo/guardar que ya existía).
// Solo cambia el catálogo: los tratamientos ya asignados conservan su precio original.
window.editarPrestacion = async function(id) {
    const s = (window.router.catalogoPrestaciones || []).find(p => p.ID_Prestacion === id);
    if (!s) return;
    const esc = (v) => String(v ?? '').replace(/"/g, '&quot;');
    const { value: formValues } = await Swal.fire({
        title: 'Editar Servicio Médico',
        html: `
            <div style="text-align:left;">
                <label style="font-size:0.8rem; font-weight:bold;">Nombre de la Prestación:</label>
                <input id="cat-nombre" class="swal2-input" value="${esc(s.Nombre_Prestacion)}" style="width:100%; margin: 5px 0 15px 0;">
                <label style="font-size:0.8rem; font-weight:bold;">Precio Base $:</label>
                <input id="cat-precio" type="number" step="0.01" min="0" class="swal2-input" value="${parseFloat(s.Precio_Base).toFixed(2)}" style="width:100%; margin: 5px 0 0 0;">
                <p style="font-size:0.72rem; color:#64748b; margin:12px 0 0;">Los tratamientos ya asignados a pacientes conservan su precio original.</p>
            </div>
        `,
        confirmButtonText: 'Guardar cambios',
        confirmButtonColor: '#4f46e5',
        showCancelButton: true,
        cancelButtonText: 'Cancelar',
        preConfirm: () => {
            const nombre = document.getElementById('cat-nombre').value.trim();
            const precio = parseFloat(document.getElementById('cat-precio').value);
            if (!nombre || isNaN(precio) || precio < 0) return Swal.showValidationMessage('Ingrese un nombre y un precio válido');
            return { nombre, precio };
        }
    });
    if (!formValues) return;

    const res = await window.api.post('/tratamientos/catalogo/guardar', {
        id_prestacion: s.ID_Prestacion,
        nombre: formValues.nombre,
        categoria: s.Categoria || 'General',
        precio_base: formValues.precio,
        activo: 1
    });
    if (res.status === 'Success') {
        Swal.fire({ icon: 'success', title: 'Servicio actualizado', timer: 1000, showConfirmButton: false });
        window.renderCatalogoLateral();
    } else {
        Swal.fire('Error', res.message || 'No se pudo actualizar el servicio.', 'error');
    }
};

window.borrarPrestacion = function(id) {
    Swal.fire({
        title: '¿Eliminar del catálogo?',
        text: "Esto no afectará tratamientos ya asignados.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'Sí, eliminar'
    }).then((result) => {
        if (result.isConfirmed) {
            window.api.delete(`/tratamientos/catalogo/${id}`).then(() => {
                window.renderCatalogoLateral();
            });
        }
    });
};
// ==========================================
// FUNCIÓN: BORRAR TRATAMIENTO ASIGNADO
// ==========================================
// v4.9.0 (de AMETRA Advanced): el plan ya no se borra; se ANULA con motivo (queda en el historial)
window.borrarTratamientoAsignado = function(id) {
    Swal.fire({
        title: '¿Anular este procedimiento?',
        html: 'Queda en el historial del paciente como <b>ANULADO</b>, con su motivo, quién lo anuló y cuándo. Si tenía seguro o cuotas, se retiran.',
        icon: 'question',
        input: 'text',
        inputPlaceholder: 'Motivo (ej. el paciente desistió, error de registro…)',
        inputValidator: v => (!v || v.trim().length < 5) ? 'Indique el motivo (mínimo 5 caracteres)' : null,
        showCancelButton: true,
        confirmButtonColor: '#ef4444', // Rojo para anulación
        cancelButtonColor: '#6b7280',  // Gris neutro
        confirmButtonText: 'Sí, anular',
        cancelButtonText: 'Cancelar',
        reverseButtons: true // Pone el botón de cancelar a la izquierda
    }).then((result) => {
        if (result.isConfirmed) {

            // 1. Llamada al API con manejo de errores robusto
            window.api.post(`/tratamientos/${id}/anular`, { motivo: result.value.trim() })
                .then(res => {
                    if (res && res.status === 'Error') throw new Error(res.message);
                    Swal.fire({
                        icon: 'success',
                        title: 'Anulado',
                        text: 'El procedimiento quedó anulado con su motivo.',
                        timer: 1500,
                        showConfirmButton: false
                    });

                    // 2. Refrescar la tabla automáticamente
                    if (window.tratamientosModule && typeof window.tratamientosModule.renderTablaTratamientos === 'function') {
                        // Usamos el ID del paciente que ya está guardado en el router
                        window.tratamientosModule.renderTablaTratamientos(window.router.currentPatientId);
                    }
                })
                .catch(err => {
                    // AQUÍ CAPTURAMOS LOS BLOQUEOS (403 Forbidden) O ERRORES (500)
                    // console.error ya registra el stack en el log
                    console.error("❌ Error en el proceso de borrado:", err);

                    Swal.fire({
                        icon: 'warning', // Icono de advertencia para reglas de negocio
                        title: 'Operación denegada',
                        text: err.message || 'No se pudo eliminar el tratamiento por restricciones del sistema.',
                        confirmButtonColor: '#3b82f6', // Azul para confirmación de lectura
                        confirmButtonText: 'Entendido'
                    });
                });
        }
    });
};

// =======================================================================
// FORMULARIO MSP-024 — CONSENTIMIENTO INFORMADO
// Versión final corregida — 3 bugs resueltos:
//   1. Ruta: usa getHistoriaClinicaCompleta (no /pacientes/:id/historia)
//   2. Logo: construye URL absoluta correcta con /uploads/logos/
//   3. Sección C/D/E: lee aceptado/revocatoria en minúsculas (como los manda preConfirm)
// =======================================================================

// =======================================================================
// ODONTOGRAMA SVG PARA EL MSP-024
// Mismo dibujo que el odontograma del expediente (historia.js → imprimir historia),
// más un recuadro naranja en las piezas incluidas en este plan de tratamiento.
// =======================================================================
window.generarOdontogramaMSP024 = function(hallazgos, edad, piezasPlan) {
    const COLORES = {
        caries: '#ef4444', fractura: '#ef4444', resina: '#3b82f6',
        carilla_resina: '#bae6fd', carilla_porcelana: '#e0f2fe',
        corona: '#f59e0b', protesis_fija: '#10b981', protesis_removible: '#065f46',
        endodoncia: '#a855f7', sellante: '#22d3ee', raiz: '#7c2d12',
        extraer: '#000000', ausente: '#e2e8f0', periodontitis: '#fee2e2',
        ortodoncia: '#6366f1', supernumerario: '#10b981'
    };
    const plan = new Set((piezasPlan || []).map(String));

    const hallazgosMap = {};
    (hallazgos || []).forEach(h => {
        const n = String(h.Numero_Diente);
        if (!hallazgosMap[n]) hallazgosMap[n] = [];
        hallazgosMap[n].push(h);
    });

    function svgPieza(num) {
        const lista = hallazgosMap[String(num)] || [];
        const w = 52, h = 62;
        const esInferior = (num >= 31 && num <= 48) || (num >= 71 && num <= 85);

        const getColor = (cara) => {
            const hF = lista.find(x => (x.Cara_Diente || '').toLowerCase() === cara.toLowerCase() || (x.Cara_Diente || '').toLowerCase() === 'general');
            if (!hF) return 'transparent';
            const clave = (hF.Estado || '').toLowerCase().replace(/ /g, '_');
            return COLORES[clave] || 'transparent';
        };

        const esAusente = lista.some(x => x.Estado === 'Ausente'),
              esOrtodoncia = lista.some(x => x.Estado === 'Ortodoncia'),
              esPeriodont = lista.some(x => x.Estado === 'Periodontitis'),
              esSupernum = lista.some(x => x.Estado === 'Supernumerario');

        const cSup = esAusente ? '#e2e8f0' : getColor('Superior'),
              cInf = esAusente ? '#e2e8f0' : getColor('Inferior'),
              cIzq = esAusente ? '#e2e8f0' : getColor('Izquierda'),
              cDer = esAusente ? '#e2e8f0' : getColor('Derecha'),
              cCen = esAusente ? '#e2e8f0' : getColor('Centro');

        const raizH = lista.find(x => (x.Cara_Diente || '') === 'Raiz'),
              cRaiz = raizH ? (COLORES[(raizH.Estado || '').toLowerCase().replace(/ /g, '_')] || '#94a3b8') : '#94a3b8';

        const sanadoStroke = (cara) => {
            const hF = lista.find(x => (x.Cara_Diente || '').toLowerCase() === cara.toLowerCase());
            return (hF && hF.Tipo_Registro === 'Evolucion') ? 'stroke:#2563eb;stroke-width:3;' : '';
        };

        const transformTexto = esInferior ? `transform="scale(1,-1) translate(0, -10)"` : '';
        const transformS = esInferior ? `transform="scale(1,-1) translate(0, -22)"` : '';
        const enPlan = plan.has(String(num));

        return `
        <g class="pieza-${num}">
          <rect x="0" y="8" width="${w}" height="${h - 8}" rx="4" fill="${esPeriodont ? '#fee2e2' : '#ffffff'}" stroke="${esPeriodont ? '#ef4444' : esOrtodoncia ? '#6366f1' : '#cbd5e1'}" stroke-width="${esOrtodoncia || esPeriodont ? 1.5 : 0.5}"/>
          <text x="${w/2}" y="7" text-anchor="middle" font-size="7" font-weight="800" fill="${enPlan ? '#ea580c' : (num > 50 ? '#4f46e5' : '#475569')}" ${transformTexto}>${num}</text>
          <rect x="10" y="10" width="${w - 20}" height="7" rx="3" fill="${cRaiz}" stroke="#94a3b8" stroke-width="0.5"/>
          <polygon points="4,19 ${w-4},19 ${w-4-8},27 12,27" fill="${cSup}" stroke="#94a3b8" stroke-width="0.8" style="${sanadoStroke('Superior')}"/>
          <polygon points="${w-4},19 ${w-4},${h-4} ${w-4-8},${h-12} ${w-4-8},27" fill="${cDer}" stroke="#94a3b8" stroke-width="0.8" style="${sanadoStroke('Derecha')}"/>
          <polygon points="${w-4},${h-4} 4,${h-4} 12,${h-12} ${w-4-8},${h-12}" fill="${cInf}" stroke="#94a3b8" stroke-width="0.8" style="${sanadoStroke('Inferior')}"/>
          <polygon points="4,19 4,${h-4} 12,${h-12} 12,27" fill="${cIzq}" stroke="#94a3b8" stroke-width="0.8" style="${sanadoStroke('Izquierda')}"/>
          <polygon points="12,27 ${w-4-8},27 ${w-4-8},${h-12} 12,${h-12}" fill="${cCen}" stroke="#94a3b8" stroke-width="0.8" style="${sanadoStroke('Centro')}"/>
          ${esAusente ? `<line x1="6" y1="20" x2="${w-6}" y2="${h-4}" stroke="#94a3b8" stroke-width="1.5"/><line x1="${w-6}" y1="20" x2="6" y2="${h-4}" stroke="#94a3b8" stroke-width="1.5"/>` : ''}
          ${esSupernum ? `
            <g ${transformS}>
                <circle cx="${w-4}" cy="11" r="6" fill="white" stroke="#10b981" stroke-width="1.2"/>
                <text x="${w-4}" y="14" text-anchor="middle" font-size="7" font-weight="900" fill="#10b981">S</text>
            </g>` : ''}
          ${esOrtodoncia ? `<rect x="2" y="19" width="${w-4}" height="3" fill="#6366f1" opacity="0.6"/><rect x="2" y="${h-7}" width="${w-4}" height="3" fill="#6366f1" opacity="0.6"/>` : ''}
          ${marcasPieza(lista)}
          ${enPlan ? `<rect x="-2" y="6" width="${w + 4}" height="${h - 4}" rx="5" fill="none" stroke="#ea580c" stroke-width="2.5"/>` : ''}
        </g>`;
    }

    // Endodoncia (triángulo MSP-033), perno/núcleo e implante — mismas marcas que el odontograma 2D.
    function marcasPieza(lista) {
        const tiene = (est) => lista.some(x => x.Estado === est);
        let g = '';
        if (tiene('Implante')) g += `<rect x="39" y="8" width="22" height="84" rx="5" fill="#cbd5e1" stroke="#475569" stroke-width="3"/><path d="M33 22 H67 M33 34 H67 M33 46 H67 M33 58 H67 M33 70 H67 M35 82 H65" stroke="#475569" stroke-width="4"/>`;
        if (tiene('Perno')) g += `<rect x="45" y="6" width="10" height="66" rx="2" fill="#334155"/><rect x="35" y="36" width="30" height="24" rx="3" fill="#94a3b8" stroke="#1e293b" stroke-width="3"/>`;
        if (tiene('Endodoncia')) g += `<polygon points="50,18 80,74 20,74" fill="none" stroke="#7c3aed" stroke-width="8" stroke-linejoin="round"/>`;
        return g ? `<g transform="translate(4,19) scale(0.44,0.39)">${g}</g>` : '';
    }

    function generarFila(nums, xStart) {
        const SEP = 56;
        return nums.map((n, i) => `<g transform="translate(${xStart + (i * SEP)}, 0)">${svgPieza(n)}</g>`).join('');
    }

    const edadReal = parseInt(edad || 0);
    const t1 = [55,54,53,52,51], t2 = [61,62,63,64,65];
    const t4 = [85,84,83,82,81], t3 = [71,72,73,74,75];
    // Temporales: igual que la historia (≤12 años), o si el plan incluye alguna pieza temporal
    const mostrarTemporales = edadReal <= 12 || [...t1, ...t2, ...t3, ...t4].some(n => plan.has(String(n)));

    const c1 = [18,17,16,15,14,13,12,11], c2 = [21,22,23,24,25,26,27,28];
    const c4 = [48,47,46,45,44,43,42,41], c3 = [31,32,33,34,35,36,37,38];

    const svgW = 16 * 56 + 20;
    const centroX = svgW / 2;

    const svg = `
    <svg viewBox="0 0 ${svgW} 320" xmlns="http://www.w3.org/2000/svg" style="width:100%; max-height:300px; display:block;">
      <line x1="${centroX}" y1="0" x2="${centroX}" y2="320" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="4,4"/>
      <line x1="0" y1="150" x2="${svgW}" y2="150" stroke="#cbd5e1" stroke-width="1"/>
      <g transform="translate(10, 20)">
        ${generarFila(c1, 0)} ${generarFila(c2, 8 * 56)}
      </g>
      ${mostrarTemporales ? `
      <g transform="translate(${10 + (3 * 56)}, 85)">
        ${generarFila(t1, 0)} ${generarFila(t2, 5 * 56)}
      </g>
      <g transform="translate(${10 + (3 * 56)}, 145)">
        <g transform="scale(1,-1) translate(0,-62)">${generarFila(t4, 0)} ${generarFila(t3, 5 * 56)}</g>
      </g>` : ''}
      <g transform="translate(10, 210)">
        <g transform="scale(1,-1) translate(0,-62)">${generarFila(c4, 0)} ${generarFila(c3, 8 * 56)}</g>
      </g>
    </svg>`;

    const leyenda = [
        [COLORES.caries, 'Caries'], [COLORES.resina, 'Resina'], [COLORES.endodoncia, 'Endodoncia'],
        [COLORES.corona, 'Corona'], [COLORES.protesis_fija, 'Prótesis Fija'],
        [COLORES.protesis_removible, 'Prótesis Removible'], [COLORES.sellante, 'Sellante'],
        [COLORES.raiz, 'Raíz Residual'], [COLORES.extraer, 'Para Extraer'], [COLORES.ausente, 'Ausente'],
        ['#334155', 'Perno / núcleo'], ['#cbd5e1', 'Implante']
    ].map(([c, l]) => `
        <span style="display:inline-flex;align-items:center;gap:3px;margin:0 6px 2px 0;">
            <span style="width:10px;height:10px;background:${c};border:1px solid #cbd5e1;border-radius:2px;display:inline-block;"></span>
            <span style="font-size:8px;color:#374151;">${l}</span>
        </span>`).join('');

    const notaPlan = plan.size
        ? `<span style="display:inline-flex;align-items:center;gap:3px;margin:0 6px 2px 0;">
               <span style="width:10px;height:10px;border:2px solid #ea580c;border-radius:2px;display:inline-block;"></span>
               <span style="font-size:8px;color:#ea580c;font-weight:700;">Piezas de este tratamiento: ${[...plan].join(', ')}</span>
           </span>`
        : '';

    return `${svg}<div style="text-align:left;margin-top:4px;">${notaPlan}${leyenda}</div>`;
};

window.imprimirMSP024 = async function(datosLote, idPaciente) {
    let info = { perfil: {}, historiaMedica: {} };

    // 1. OBTENEMOS LA DATA COMPLETA DEL PACIENTE Y CLÍNICA
    // CORRECCIÓN: usamos getHistoriaClinicaCompleta que ya existe en window.api
    // (la ruta /pacientes/:id/historia daba 404 porque Express resuelve /:id primero)
    try {
        const response = await window.api.getHistoriaClinicaCompleta(idPaciente);
        if (response && response.perfil) info = response;
    } catch(e) {
        console.error("Error al recuperar datos para el formulario MSP-024:", e);
    }

    const p   = info.perfil        || {};
    const hm  = info.historiaMedica || {};
    const cs  = datosLote.consentimiento || {};   // ← Campos de MSP_024_Consentimiento_Informado
    const t0  = (datosLote.tratamientos && datosLote.tratamientos[0]) || {};

    // ── FECHA Y HORA ──────────────────────────────────────────────────────
    // Usamos Fecha_Firma de la BD si existe; si no, la fecha actual
    const fechaFirmaRaw = cs.Fecha_Firma || cs.fecha_firma || null;
    const dtFirma       = fechaFirmaRaw ? new Date(fechaFirmaRaw) : new Date();
    const fechaDoc      = dtFirma.toLocaleDateString('es-EC',  { day: '2-digit', month: '2-digit', year: 'numeric' });
    const horaDoc       = dtFirma.toLocaleTimeString('es-EC',  { hour: '2-digit', minute: '2-digit' });
    const fechaImpresion= new Date().toLocaleDateString('es-EC',{ day: '2-digit', month: '2-digit', year: 'numeric' });

    // ── NOMBRES Y APELLIDOS ───────────────────────────────────────────────
    const apellidosArr  = (p.Apellidos || '').trim().split(' ');
    const primerApellido  = apellidosArr[0] || '';
    const segundoApellido = apellidosArr.length > 1 ? apellidosArr.slice(1).join(' ') : '';
    const nombresArr    = (p.Nombres || '').trim().split(' ');
    const primerNombre    = nombresArr[0] || '';
    const segundoNombre   = nombresArr.length > 1 ? nombresArr.slice(1).join(' ') : '';

    // ── CONDICIÓN EDAD ────────────────────────────────────────────────────
    const calcEdad = (fn) => {
        if (!fn) return p.Edad || '';
        const hoy = new Date(), nac = new Date(fn);
        let a = hoy.getFullYear() - nac.getFullYear();
        const m = hoy.getMonth() - nac.getMonth();
        if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) a--;
        return a;
    };
    const calcCondicion = (fn) => {
        const a = calcEdad(fn);
        if (!a && a !== 0) return '';
        if (a < 1)   return 'Lactante';
        if (a < 12)  return 'Niño/a';
        if (a < 18)  return 'Adolescente';
        if (a < 65)  return 'Adulto';
        return 'Adulto mayor';
    };
    const edadTexto     = p.Edad ? `${p.Edad} años` : (calcEdad(p.Fecha_Nacimiento) + ' años');
    const condicionTexto= calcCondicion(p.Fecha_Nacimiento);

    // ── PROCEDIMIENTO / DIAGNÓSTICO / MÉDICO ─────────────────────────────
    const diagnostico   = t0.CIE_Texto    || t0.cie_texto    || 'Ver planificación adjunta';
    const cie10         = t0.CIE_Cod      || t0.cie_cod      || 'S/N';
    const procedimientos= (datosLote.tratamientos || []).map(t => t.Nombre_Tratamiento || t.nombre).filter(Boolean).join(', ') || '—';
    const profesional   = t0.Nombre_Medico || t0.medico_nombre || 'ODONTÓLOGO RESPONSABLE';
    const codigoMedico  = t0.Codigo_Medico || t0.medico_codigo || 'MSP-XXXX';
    // Especialidad y observaciones (vienen del backend / del lote)
    const especialidadDoc = datosLote.especialidad || cs.Especialidad || 'Odontología General';
    const observacionesDoc = datosLote.observaciones || cs.Observaciones || '';
    const motivoConsultaDoc = datosLote.motivo_consulta || cs.Motivo_Consulta || '';

    // ── LOGO ──────────────────────────────────────────────────────────────
    // CORRECCIÓN: Logo_Ruta viene solo como nombre de archivo (ej: "clinica-123.png")
    // El servidor sirve los logos desde /uploads/logos/
    const serverBase = window.api?.baseURL
        ? window.api.baseURL.split('/api')[0]
        : window.location.origin;
    const logoUrl = p.Logo_Ruta
        ? (p.Logo_Ruta.startsWith('http')
            ? p.Logo_Ruta
            : `${serverBase}/uploads/logos/${p.Logo_Ruta.replace(/^.*[/\\]/, '')}`)
        : '';
    const cli = datosLote.clinica || {};
    // ── ODONTOGRAMA ───────────────────────────────────────────────────────
    // Se dibuja con los hallazgos del paciente (igual que en la historia clínica) y se
    // marcan las piezas de este plan. Si el odontograma no se puede leer, queda la nota.
    let odontogramaVisual = datosLote.odontogramaSVG || '';
    if (!odontogramaVisual) {
        try {
            const odo = await window.api.get(`/odontograma/${idPaciente}`);
            const piezasPlan = [];
            (datosLote.tratamientos || []).forEach(t => {
                const pz = t.numero_diente ?? t.Numero_Diente ?? t.pieza;
                String(pz ?? '').split(/[^0-9]+/).filter(Boolean).forEach(n => piezasPlan.push(n));
            });
            const edadOdo = p.Edad || calcEdad(p.Fecha_Nacimiento);
            odontogramaVisual = window.generarOdontogramaMSP024(odo?.hallazgos || [], edadOdo, piezasPlan);
        } catch (e) {
            console.warn('No se pudo cargar el odontograma para el MSP-024:', e);
        }
    }
    if (!odontogramaVisual) {
        odontogramaVisual = '<br><br><em style="color:#94a3b8">(Gráfico o plano de tratamiento adjunto en el expediente físico)</em><br><br>';
    }

    // ── FIRMA DEL PACIENTE ────────────────────────────────────────────────
    // ── REPRESENTANTE LEGAL (menor / no apto) ─────────────────────────────
    const repData = datosLote.representante || {};
    const repNombre     = repData.nombre || cs.Rep_Nombre || '';
    const repCedula     = repData.cedula || cs.Rep_Cedula || '';
    const repParentesco = repData.parentesco || cs.Rep_Parentesco || '';
    const aplicaRepresentante = !!(
        datosLote.requiere_representante == 1 || datosLote.requiere_representante === true ||
        cs.Rep_Nombre || (repData && repData.nombre)
    );

    // La firma capturada pertenece al representante cuando aplica; si no, al paciente.
    const firmaImgHtml = datosLote.firma
        ? `<img src="${datosLote.firma}" style="max-height:55px;object-fit:contain;">`
        : '<div style="height:55px;"></div>';
    // En la fila del paciente: solo se muestra la firma si NO hay representante.
    const firmaPacienteHtml = aplicaRepresentante ? '<div style="height:55px;"></div>' : firmaImgHtml;

    // ── HASH / IDs (trazabilidad) ──────────────────────────────────────────
    const hashDigital = cs.Hash_Digital || cs.hash_digital || '';
    const idConsent   = cs.ID_Consentimiento || cs.id_consentimiento || '';
    const idPlan      = cs.ID_Plan || cs.id_plan || '';

    // ── LÓGICA DE SECCIÓN ACTIVA (C / D / E) ──────────────────────────────
    // CORRECCIÓN CRÍTICA: preConfirm manda aceptado/revocatoria en MINÚSCULAS
    // { consentimiento: { aceptado: 1, revocatoria: 0 } }
    // La versión anterior buscaba cs.Aceptado (mayúscula) → siempre undefined → siempre sección D
    const esAceptado    = (cs.aceptado == 1 || cs.aceptado === true || cs.aceptado === '1'
                       ||  cs.Aceptado == 1 || cs.Aceptado === true || cs.Aceptado === '1');
    const esRevocatoria = (cs.revocatoria == 1 || cs.revocatoria === true
                       ||  cs.Revocatoria == 1 || cs.Revocatoria === true);

    // =======================================================================
    // GENERADOR DE SECCIÓN C / D / E
    // =======================================================================
    const renderSeccion = () => {
        let letraSeccion, titulo, colorFondo, colorTexto, textoPrincipal;

        if (esRevocatoria) {
            letraSeccion  = 'E';
            titulo        = 'REVOCATORIA DEL CONSENTIMIENTO INFORMADO';
            colorFondo    = '#f59e0b';
            colorTexto    = '#fff';
            textoPrincipal= `"De forma libre y voluntaria, revoco el consentimiento realizado en fecha ${fechaDoc} 
            y manifiesto expresamente mi deseo de no continuar con el procedimiento médico que doy por finalizado 
            en esta fecha. Libero de responsabilidades futuras de cualquier índole al establecimiento de salud y 
            al profesional sanitario que me atiende."`;
        } else if (esAceptado) {
            letraSeccion  = 'C';
            titulo        = 'DECLARACIÓN DE CONSENTIMIENTO INFORMADO';
            colorFondo    = '#16a34a';
            colorTexto    = '#fff';
            textoPrincipal= `He facilitado la información completa que conozco, y me ha sido solicitada, sobre los antecedentes 
            personales, familiares y de mi estado de salud. Soy consciente que de omitir estos datos puede afectarse los 
            resultados del tratamiento. Estoy de acuerdo con el procedimiento que se me ha propuesto; he sido informado de las 
            ventajas e inconvenientes del mismo; se me ha explicado de forma clara en qué consiste, los beneficios y posibles 
            riesgos del procedimiento. He escuchado, leído y comprendido la información recibida y se me ha dado la oportunidad 
            de preguntar sobre el procedimiento. He tomado consciente y libremente la decisión de autorizar el procedimiento 
            adicional, si es considerado necesario según el juicio del profesional de la salud, para mi beneficio. También 
            conozco que puedo retirar mi consentimiento cuando lo estime oportuno.`;
        } else {
            letraSeccion  = 'D';
            titulo        = 'NEGATIVA DEL CONSENTIMIENTO INFORMADO';
            colorFondo    = '#dc2626';
            colorTexto    = '#fff';
            textoPrincipal= `Una vez que he entendido claramente el procedimiento propuesto, así como las consecuencias posibles 
            si no se realiza la intervención, no autorizo y me niego a que se me realice el procedimiento propuesto y desvinculo 
            de responsabilidades futuras de cualquier índole al establecimiento de salud y al profesional sanitario que me atiende, 
            por no realizar la intervención sugerida.`;
        }

        // Bloque de representante legal:
        //  - Si APLICA (menor/no apto): se muestra RELLENO con datos + firma, en cualquier sección.
        //  - Si NO aplica pero es D/E: bloque genérico vacío (como el original).
        let bloqueTestigo = '';
        if (aplicaRepresentante) {
            bloqueTestigo = `
            <tr>
                <td colspan="3" class="bg-header" style="text-align:center; padding:5px 8px;">
                    Firma el representante legal (paciente menor de edad o no apto para firmar por sí mismo):
                </td>
            </tr>
            <tr class="text-center" style="vertical-align:bottom;">
                <td style="height:70px; padding-bottom:8px;">
                    <span class="val">${repNombre || ''}</span>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Nombre del representante legal</span>
                </td>
                <td style="padding-bottom:8px;">
                    <span class="val">${repCedula || ''}</span>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Cédula de ciudadanía</span>
                </td>
                <td style="padding-bottom:8px;">
                    ${firmaImgHtml}
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Firma del representante legal</span>
                </td>
            </tr>
            <tr>
                <td class="bg-header" width="20%">Parentesco</td>
                <td colspan="2" class="val">${repParentesco || '—'}</td>
            </tr>`;
        } else if (letraSeccion !== 'C') {
            bloqueTestigo = `
            <tr>
                <td colspan="3" class="bg-header" style="text-align:center; padding:5px 8px;">
                    Si el paciente no está en capacidad para firmar el consentimiento informado:
                </td>
            </tr>
            <tr class="text-center" style="vertical-align:bottom;">
                <td style="height:60px; padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Nombre del representante legal</span>
                </td>
                <td style="padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Cédula de ciudadanía</span>
                </td>
                <td style="padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Firma del representante legal</span>
                </td>
            </tr>
            <tr>
                <td class="bg-header" width="20%">Parentesco</td>
                <td colspan="2"></td>
            </tr>`;
        }

        // Bloque extra de testigo cuando el paciente se niega a firmar (solo sección D)
        const bloqueTestigoNegativa = (letraSeccion === 'D') ? `
            <tr>
                <td colspan="3" class="bg-header" style="text-align:center; padding:5px 8px;">
                    Si el paciente no acepta el procedimiento sugerido y se niega a firmar este acápite:
                </td>
            </tr>
            <tr class="text-center" style="vertical-align:bottom;">
                <td style="height:60px; padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Nombre completo del testigo</span>
                </td>
                <td style="padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Cédula de ciudadanía</span>
                </td>
                <td style="padding-bottom:8px;">
                    <div style="height:45px;"></div>
                    <hr style="margin:4px 15px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Firma del testigo</span>
                </td>
            </tr>` : '';

        return `
        <table>
            <tr>
                <td colspan="4" class="bg-title"
                    style="background-color:${colorFondo} !important; color:${colorTexto} !important;
                           -webkit-print-color-adjust:exact; print-color-adjust:exact;">
                    ${letraSeccion}. ${titulo}
                </td>
            </tr>
            <tr>
                <td class="bg-header" width="15%">FECHA:</td>
                <td class="val" width="35%">${fechaDoc}</td>
                <td class="bg-header" width="15%">HORA:</td>
                <td class="val" width="35%">${horaDoc}</td>
            </tr>
            <tr>
                <td colspan="4" style="text-align:justify; padding:12px; font-size:11px; line-height:1.6;">
                    ${textoPrincipal}
                </td>
            </tr>
        </table>

        <!-- FIRMAS -->
        <table>
            <tr class="text-center" style="vertical-align:bottom;">
                <td width="33%" style="height:70px; padding-bottom:10px;">
                    <span class="val">${p.Nombres || ''} ${p.Apellidos || ''}</span><br>
                    <hr style="margin:5px 20px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Nombre completo del paciente</span>
                </td>
                <td width="33%" style="padding-bottom:10px;">
                    <span class="val">${p.DNI || ''}</span><br>
                    <hr style="margin:5px 20px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Cédula de ciudadanía</span>
                </td>
                <td width="34%" style="padding-bottom:10px;">
                    ${firmaPacienteHtml}
                    <hr style="margin:5px 20px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Firma del paciente o huella, según el caso</span>
                </td>
            </tr>
            <tr class="text-center" style="vertical-align:bottom;">
                <td colspan="2" style="height:70px; padding-bottom:10px;">
                    <span class="val">${profesional}</span><br>
                    <hr style="margin:5px 20px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Nombre del profesional que realiza el procedimiento</span>
                </td>
                <td style="padding-bottom:10px;">
                    <div style="height:45px; display:flex; align-items:flex-end; justify-content:center;">
                        <span class="val">${codigoMedico}</span>
                    </div>
                    <hr style="margin:5px 20px; border:0; border-top:1px solid #94a3b8;">
                    <span style="font-size:9px; color:#475569;">Firma, sello y código del profesional</span>
                </td>
            </tr>
            ${bloqueTestigo}
            ${bloqueTestigoNegativa}
        </table>`;
    };

    // =======================================================================
    // VENTANA DE IMPRESIÓN
    // =======================================================================
    const ventana = window.open('', '_blank', 'width=970,height=1050');

    ventana.document.write(`
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <title>MSP-024 — ${p.Nombres || ''} ${p.Apellidos || ''}</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap');

        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
            font-family: 'Inter', Arial, sans-serif;
            font-size: 11px;
            color: #0f172a;
            padding: 18px 28px;
            line-height: 1.4;
            background: #fff;
        }

        /* ── TABLAS ── */
        table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 10px;
        }
        th, td {
            border: 1px solid #cbd5e1;
            padding: 5px 7px;
            vertical-align: middle;
        }

        /* ── CLASES REUTILIZABLES ── */
        .bg-title {
            background-color: #2563eb;
            color: #fff;
            font-weight: 700;
            font-size: 11.5px;
            text-transform: uppercase;
            letter-spacing: 0.3px;
            padding: 7px 10px;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        .bg-header {
            background-color: #f1f5f9;
            font-weight: 600;
            color: #334155;
            font-size: 10px;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        .val     { font-weight: 600; color: #0f172a; }
        .tc      { text-align: center; }

        /* ── CABECERA ── */
        .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
            padding-bottom: 12px;
            border-bottom: 2px solid #e2e8f0;
        }
        .header-logo { max-width: 150px; max-height: 65px; object-fit: contain; }
        .header-center { text-align: center; flex: 1; }
        .header-center h2 { font-size: 15px; font-weight: 800; color: #1e293b; }
        .header-center p  { font-size: 10.5px; color: #475569; margin-top: 2px; }
        .header-right { text-align: right; font-size: 12px; font-weight: 700; color: #1e3a5f; white-space: nowrap; }
        .header-right small { display: block; font-size: 9.5px; color: #64748b; font-weight: 400; }

        /* ── ODONTOGRAMA ── */
        .box-grafico {
            padding: 8px;
            text-align: center;
            background: #f8fafc;
            border: 1px dashed #cbd5e1;
            border-radius: 6px;
            min-height: 110px;
            display: flex;
            align-items: center;
            justify-content: center;
        }

        /* ── IMPRESIÓN ── */
        @media print {
            body { padding: 0 10px; }
            .bg-title  { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .bg-header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
    </style>
</head>
<body>

    <!-- ══ ENCABEZADO ═════════════════════════════════════════════════════ -->
    <div class="header">
        <div style="width:22%;">
            ${logoUrl
                ? `<img src="${logoUrl}" class="header-logo" alt="Logo clínica">`
                : `<div style="font-style:italic;color:#94a3b8;font-size:10px;">Sin logo</div>`}
        </div>
        <div class="header-center">
            <h2>${cli.nombre || 'CLÍNICA ODONTOLÓGICA'}</h2>
<p>RUC: ${cli.ruc || '—'} &nbsp;|&nbsp; Tel: ${cli.telefono || '—'}</p>
<p>${cli.direccion || ''} ${cli.ciudad ? '— ' + cli.ciudad : ''}</p>
        </div>
        <div class="header-right">
            FORMULARIO MSP-024
            <small>Consentimiento informado<br>SNS-MSP / HCU-form.024/2016</small>
        </div>
    </div>

    <!-- ══ A. DATOS DEL ESTABLECIMIENTO Y USUARIO ═════════════════════════ -->
    <table>
        <tr><td colspan="4" class="bg-title">A. Datos del establecimiento y usuario</td></tr>
        <tr class="bg-header tc">
            <td width="20%">Institución del sistema</td>
            <td width="30%">Establecimiento de salud</td>
            <td width="25%">N° historia clínica única</td>
            <td width="25%">N° de archivo</td>
        </tr>
        <tr class="tc val">
            <td>PRIVADO</td>
            <td>${cli.nombre || '—'}</td>
            <td>${p.Historial_Clinico_General || (p.ID_Paciente ? 'HC-' + String(p.ID_Paciente).padStart(6, '0') : '—')}</td>
            <td>${p.ID_Paciente || '—'}</td>
        </tr>
    </table>

    <table>
        <tr class="bg-header tc">
            <td width="16%">Primer apellido</td>
            <td width="16%">Segundo apellido</td>
            <td width="16%">Primer nombre</td>
            <td width="16%">Segundo nombre</td>
            <td width="12%">Sexo</td>
            <td width="12%">Edad</td>
            <td width="12%">Condición</td>
        </tr>
        <tr class="tc val">
            <td>${primerApellido}</td>
            <td>${segundoApellido}</td>
            <td>${primerNombre}</td>
            <td>${segundoNombre}</td>
            <td>${p.Genero || '—'}</td>
            <td>${edadTexto}</td>
            <td>${condicionTexto}</td>
        </tr>
    </table>

    <!-- ══ B. CONSENTIMIENTO INFORMADO ════════════════════════════════════ -->
    <table>
        <tr><td colspan="4" class="bg-title">B. Consentimiento informado para:</td></tr>

        <tr>
            <td class="bg-header" width="22%">Servicio / Especialidad:</td>
            <td class="val" width="28%">${(especialidadDoc || 'ODONTOLOGÍA').toUpperCase()}</td>
            <td class="bg-header" width="18%">Tipo de atención:</td>
            <td class="val" width="32%">
                AMBULATORIO &nbsp;<strong>(X)</strong>&nbsp;&nbsp;&nbsp; HOSPITALIZACIÓN &nbsp;(&nbsp;)
            </td>
        </tr>

        <tr>
            <td class="bg-header">Motivo de la consulta:</td>
            <td colspan="3" class="val">${motivoConsultaDoc && motivoConsultaDoc.trim() !== '' ? motivoConsultaDoc : '—'}</td>
        </tr>

        <tr>
            <td class="bg-header">Diagnóstico:</td>
            <td colspan="2" class="val">${diagnostico}</td>
            <td class="val">
                <span class="bg-header" style="padding:2px 5px; border-radius:3px;">CIE-10:</span>
                &nbsp;${cie10}
            </td>
        </tr>

        <tr>
            <td class="bg-header">Nombre del procedimiento recomendado:</td>
            <td colspan="3" class="val">${procedimientos}</td>
        </tr>

        <tr>
            <td class="bg-header">Observaciones:</td>
            <td colspan="3" class="val">${observacionesDoc && observacionesDoc.trim() !== '' ? observacionesDoc : '—'}</td>
        </tr>

        <tr>
            <td class="bg-header">En qué consiste:</td>
            <td colspan="3">
                Intervención clínica y/o quirúrgica destinada a restaurar la funcionalidad, salud y estética
                bucodental del paciente según el plan de tratamiento establecido.
            </td>
        </tr>

        <tr>
            <td class="bg-header">Cómo se realiza:</td>
            <td colspan="3">
                Bajo protocolos odontológicos estandarizados, con instrumental esterilizado, y aplicando
                anestesia local en caso de ser requerido por la naturaleza del procedimiento.
            </td>
        </tr>

        <!-- ODONTOGRAMA -->
        <tr>
            <td colspan="4" class="bg-header">
                Gráfico de la intervención (Odontograma renderizado al momento de la planificación):
            </td>
        </tr>
        <tr>
            <td colspan="4">
                <div class="box-grafico">${odontogramaVisual}</div>
            </td>
        </tr>

        <tr>
            <td class="bg-header">Duración estimada de la intervención:</td>
            <td colspan="3">Variable según la complejidad del procedimiento planificado (Aprox. 30 a 90 min).</td>
        </tr>

        <tr>
            <td class="bg-header">Beneficios del procedimiento:</td>
            <td colspan="3">
                Restauración de la salud bucal, alivio del dolor, prevención de infecciones mayores
                y mejora de la función masticatoria y estética.
            </td>
        </tr>

        <tr>
            <td class="bg-header">Riesgos frecuentes (poco graves):</td>
            <td colspan="3">
                Sensibilidad post-operatoria, inflamación local leve, molestias gingivales o dolor
                a la masticación en las primeras 48 a 72 horas.
            </td>
        </tr>

        <tr>
            <td class="bg-header">Riesgos poco frecuentes (graves):</td>
            <td colspan="3">
                Alergias severas a los anestésicos o materiales dentales, hemorragias prolongadas,
                parestesia temporal o daño a estructuras adyacentes.
            </td>
        </tr>

        <!-- RIESGOS ESPECÍFICOS DEL PACIENTE — mapeados desde historiaMedica -->
        <tr>
            <td class="bg-header" style="color:#b91c1c;">
                Riesgos específicos relacionados con el paciente<br>
                <span style="font-weight:400;">(edad, estado de salud, creencias, valores, etc.):</span>
            </td>
            <td colspan="3" class="val">
                • Enfermedades sistémicas: ${hm.Enfermedades_Sistemicas || 'Ninguna reportada'}<br>
                • Alergias confirmadas: ${hm.Alergias || 'Ninguna reportada'}<br>
                • Medicación actual: ${hm.Medicamentos || 'Ninguna reportada'}
            </td>
        </tr>

        <tr>
            <td class="bg-header">Alternativas al procedimiento:</td>
            <td colspan="3">
                Tratamiento conservador, observación clínica periódica o derivación a especialista
                según el criterio del profesional tratante.
            </td>
        </tr>

        <tr>
            <td class="bg-header">Descripción del manejo posterior al procedimiento:</td>
            <td colspan="3">
                Seguir estrictamente la receta médica, dieta blanda si se indica, correcta higiene oral
                y asistir a las citas de control programadas.
            </td>
        </tr>

        <tr>
            <td class="bg-header">Consecuencias posibles si no se realiza el procedimiento:</td>
            <td colspan="3">
                Progresión de la enfermedad dental, dolor crónico, pérdida dental definitiva o
                compromiso sistémico derivado del foco infeccioso bucal no tratado.
            </td>
        </tr>
    </table>

    <!-- ══ C / D / E — SECCIÓN DINÁMICA SEGÚN BD ══════════════════════════ -->
    ${renderSeccion()}

    <!-- ══ PIE DE PÁGINA CON TRAZABILIDAD ════════════════════════════════ -->
    <p style="font-size:8.5px; margin-top:14px; text-align:right; color:#64748b; border-top:1px solid #e2e8f0; padding-top:6px;">
        ID Consentimiento: <strong>${idConsent || '—'}</strong>
        &nbsp;|&nbsp; ID Plan: <strong>${idPlan || '—'}</strong>
        &nbsp;|&nbsp; Documento generado por <strong>Ametra os</strong>
        &nbsp;|&nbsp; Impreso el ${fechaImpresion}
        ${hashDigital ? `<br><span style="font-size:8px; color:#94a3b8;">Hash: ${hashDigital}</span>` : ''}
    </p>

</body>
</html>`);

    ventana.document.close();
    setTimeout(() => ventana.print(), 600);
}
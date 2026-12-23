// Horario de atención de cada sede (módulo Sucursales → Clinica_Horarios) para el bot de
// WhatsApp: decide si la sede está abierta y qué turnos se pueden ofrecer cada día.
const { sql } = require('../config/db');

const DURACION_TURNO = 30; // minutos

// Respaldo para los días que la sede no ha configurado: lo que el bot usaba antes de forma fija.
const TURNOS_SIN_CONFIGURAR = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30", "17:00"];
const ATENCION_SIN_CONFIGURAR = {
    1: ['09:00', '17:30'], 2: ['09:00', '17:30'], 3: ['09:00', '17:30'], 4: ['09:00', '17:30'], 5: ['09:00', '17:30'],
    6: ['09:00', '15:30'], 7: null // domingo cerrado
};
// Almuerzo: Sucursales no lo pide, así que se conserva el corte que el bot siempre tuvo.
const TURNOS_ALMUERZO = ['12:30', '13:00', '13:30'];

const aMinutos = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const aHora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Fecha cuyos getHours()/getDate() dan la hora de Ecuador, sea cual sea la zona del servidor.
function ahoraEcuador() {
    return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Guayaquil' }));
}

// Clinica_Horarios usa 1=Lunes … 7=Domingo; JS usa 0=Domingo.
const diaSemana = (fecha) => fecha.getDay() || 7;

async function obtenerHorarioSede(pool, id_clinica) {
    const filas = await pool.request()
        .input('cli', sql.Int, id_clinica)
        .query('SELECT Dia_Semana, Hora_Apertura, Hora_Cierre, Cerrado FROM Clinica_Horarios WHERE ID_Clinica = @cli');
    const porDia = {};
    filas.recordset.forEach(f => { porDia[f.Dia_Semana] = f; });
    return porDia;
}

// { cerrado } | { desde, hasta } en minutos | null si ese día no está configurado
function rangoDelDia(horario, dia) {
    const f = horario[dia];
    if (!f) return null;
    if (f.Cerrado) return { cerrado: true };
    if (!f.Hora_Apertura || !f.Hora_Cierre) return null;
    const desde = aMinutos(f.Hora_Apertura);
    let hasta = aMinutos(f.Hora_Cierre);
    if (hasta <= desde) hasta = 24 * 60; // cierra a medianoche o después: cuenta hasta el fin del día
    return { desde, hasta };
}

function turnosDelDia(horario, dia) {
    const r = rangoDelDia(horario, dia);
    if (!r) return TURNOS_SIN_CONFIGURAR;
    if (r.cerrado) return [];
    const turnos = [];
    // El turno debe terminar antes de medianoche: Citas guarda inicio y fin en el mismo día.
    for (let t = r.desde; t + DURACION_TURNO <= Math.min(r.hasta, 24 * 60 - 1); t += DURACION_TURNO) {
        const hora = aHora(t);
        if (!TURNOS_ALMUERZO.includes(hora)) turnos.push(hora);
    }
    return turnos;
}

function estaFueraDeHorario(horario, fecha = ahoraEcuador()) {
    const dia = diaSemana(fecha);
    const minutos = fecha.getHours() * 60 + fecha.getMinutes();
    const r = rangoDelDia(horario, dia);
    if (r) return r.cerrado ? true : !(minutos >= r.desde && minutos <= r.hasta);
    const def = ATENCION_SIN_CONFIGURAR[dia];
    return !def || !(minutos >= aMinutos(def[0]) && minutos <= aMinutos(def[1]));
}

// Casilla "Atención nocturna del bot" de la sede. SELECT * a propósito: si la columna todavía
// no existe, se toma como apagada en vez de fallar.
async function tieneAtencionNocturna(pool, id_clinica) {
    const res = await pool.request()
        .input('cli', sql.Int, id_clinica)
        .query('SELECT * FROM Clinicas WHERE ID_Clinica = @cli');
    return !!res.recordset[0]?.Bot_Atencion_Nocturna;
}

// Sedes cuya hora de recordatorio (módulo Sucursales) es la indicada, 'HH:MM'.
const HORA_RECORDATORIO_DEF = '09:00';
async function sedesConRecordatorioA(pool, hhmm) {
    const res = await pool.request().query('SELECT * FROM Clinicas'); // SELECT *: ver tieneAtencionNocturna
    return res.recordset.filter(c => (c.Bot_Hora_Recordatorio || HORA_RECORDATORIO_DEF) === hhmm).map(c => c.ID_Clinica);
}

module.exports = { sedesConRecordatorioA, ahoraEcuador, diaSemana, obtenerHorarioSede, turnosDelDia, estaFueraDeHorario, tieneAtencionNocturna };

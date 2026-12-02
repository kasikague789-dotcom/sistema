const ESTUDIANTE_ACTUAL_ID = window.USUARIO.id; // usuario con sesión iniciada

async function cargarMiAsistencia() {
    try {
        console.log("Intentando conectar con la API de asistencia...");
        
        const response = await fetch(`/api/asistencia/estudiante/${ESTUDIANTE_ACTUAL_ID}`);
        
        if (!response.ok) {
            throw new Error(`Error HTTP: ${response.status} - Verifica que la ruta exista en el backend`);
        }

        const data = await response.json();
        console.log("Datos recibidos del servidor:", data);
        
        if (data.error) throw new Error(data.error);

        document.getElementById('stat-presentes').innerText = data.stats.presentes;
        document.getElementById('stat-tardes').innerText = data.stats.tardes;
        document.getElementById('stat-ausentes').innerText = data.stats.ausentes;
        document.getElementById('stat-justificados').innerText = data.stats.justificados;

        const tbody = document.getElementById('tabla-body');
        if (!data.historial || data.historial.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" style="text-align:center; padding:40px; color:var(--text-muted);">
                        Aún no tienes registros de asistencia en el sistema.
                    </td>
                </tr>`;
            return;
        }

        let html = '';
        const textosEstado = { presente: 'Presente', ausente: 'Ausente', tarde: 'Tarde', justificada: 'Justificada', justificado: 'Justificado' };

        data.historial.forEach(reg => {
            const [fa, fm, fd] = String(reg.fecha).split('-').map(Number);
            const fechaObj = new Date(fa, fm - 1, fd);
            const fechaFormat = fechaObj.toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
            
            const estado = (reg.estado || 'sin-marcar').toLowerCase();
            const badge = `<span class="badge-estado ${estado}">${textosEstado[estado] || estado.charAt(0).toUpperCase() + estado.slice(1)}</span>`;

            html += `
                <tr>
                    <td style="text-transform: capitalize;"><strong>${fechaFormat}</strong></td>
                    <td>${reg.materia ? escapeHTML(reg.materia) : '<em>General</em>'}</td>
                    <td>${reg.hora_entrada ? String(reg.hora_entrada).substring(0, 5) : '--:--'}</td>
                    <td>${badge}</td>
                    <td class="celda-texto" style="color:var(--text-secondary); font-size:13px;">${reg.observaciones ? escapeHTML(reg.observaciones) : '<em>Sin observaciones</em>'}</td>
                </tr>
            `;
        });
        
        tbody.innerHTML = html;
        miAsistencia = data;
        ['btn-mi-excel', 'btn-mi-pdf'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = false; });

    } catch (err) {
        console.error('Error cargando asistencia:', err);
        document.getElementById('tabla-body').innerHTML = `
            <tr>
                <td colspan="4" style="text-align:center; color:#fc8181; padding:20px;">
                    Error de conexión: ${err.message}
                </td>
            </tr>`;
    }
}

function toggleDarkMode() {
    document.body.classList.toggle('dark-mode');
    localStorage.setItem('darkMode', document.body.classList.contains('dark-mode'));
}


// ---------- Descargar mi historial (PDF / Excel) ----------
let miAsistencia = null;
const TXT_ESTADO = { presente: 'Presente', ausente: 'Ausente', tarde: 'Tarde', justificada: 'Justificada', justificado: 'Justificada' };

async function datosEstudiante() {
    try {
        const r = await fetch(`/api/estudiante/dashboard/${ESTUDIANTE_ACTUAL_ID}`);
        const d = await r.json();
        return { ...(d.estudiante || {}), minimo: d.porcentajeMinimo };
    } catch { return {}; }
}

async function descargarMiAsistencia(formato, boton) {
    if (!miAsistencia) return;
    const E = window.Exportar;
    const texto = boton.innerHTML;
    boton.disabled = true; boton.textContent = 'Preparando…';
    try {
        const est = await datosEstudiante();
        const nombre = `${est.nombre || (window.USUARIO && window.USUARIO.nombre) || ''} ${est.apellido || (window.USUARIO && window.USUARIO.apellido) || ''}`.trim();
        const s = miAsistencia.stats;
        const registros = s.presentes + s.tardes + s.ausentes + s.justificados;
        const pct = registros ? Math.round(((s.presentes + s.tardes + s.justificados) / registros) * 1000) / 10 : null;
        const pctTxt = pct === null ? '—' : `${String(pct).replace('.', ',')}%`;
        const filas = miAsistencia.historial.map(r => [String(r.fecha).split('-').reverse().join('/'), r.materia || 'General',
            r.hora_entrada ? String(r.hora_entrada).slice(0, 5) : '', TXT_ESTADO[r.estado] || r.estado, r.observaciones || '']);
        const datosLinea = [`Estudiante: ${nombre}${est.cedula ? ' · C.I. ' + est.cedula : ''}`, `Sección: ${est.curso || '—'}`];
        const resumen = `Presentes ${s.presentes} · Tarde ${s.tardes} · Ausencias ${s.ausentes} · Justificadas ${s.justificados} · Asistencia ${pctTxt}${est.minimo ? ` (mínimo ${est.minimo}%)` : ''}`;
        const base = E.nombreArchivo(`Mi_asistencia_${nombre}_${new Date().toISOString().slice(0, 10)}`);

        if (formato === 'excel') {
            E.descargar(E.excel([{
                nombre: 'Mi asistencia',
                titulo: ['U.E. Instituto Elena de Bueno — Historial de asistencia', `${datosLinea.join(' · ')} · ${resumen}`],
                columnas: [{ titulo: 'Fecha', ancho: 12 }, { titulo: 'Materia', ancho: 24 }, { titulo: 'Hora', ancho: 8 }, { titulo: 'Estado', ancho: 13 }, { titulo: 'Observaciones', ancho: 50 }],
                filas
            }]), base + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else {
            const doc = new E.Pdf();
            let escudo = null;
            try { escudo = new Uint8Array(await (await fetch('/css/escudo_pdf.jpg')).arrayBuffer()); } catch { /* sin escudo */ }
            doc.pie = `Historial de asistencia · ${nombre} · Generado el ${new Date().toLocaleString('es-VE')}`;
            E.encabezado(doc, { escudo, titulo: 'Historial de asistencia', lineas: datosLinea });
            doc.parrafo(resumen, { tam: 10, negrita: true });
            doc.y += 8;
            const ancho = doc.ancho - doc.margen * 2;
            const COLOR = { Ausente: [253, 236, 236], Tarde: [255, 244, 229] };
            doc.tabla({
                columnas: [{ titulo: 'Fecha', ancho: 70 }, { titulo: 'Materia', ancho: 140 }, { titulo: 'Hora', ancho: 50, alinear: 'centro' },
                    { titulo: 'Estado', ancho: 80 }, { titulo: 'Observaciones', ancho: ancho - 340 }],
                filas,
                filaColor: (i) => COLOR[filas[i][3]] || null
            });
            E.descargar(doc.terminar(), base + '.pdf', 'application/pdf');
        }
    } catch (err) {
        console.error('Error al descargar la asistencia:', err);
        (window.avisar || alert)('No se pudo preparar el archivo. Intente de nuevo.', { tipo: 'error', titulo: 'No se pudo descargar' });
    } finally {
        boton.disabled = false; boton.innerHTML = texto;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (localStorage.getItem('darkMode') === 'true') {
        document.body.classList.add('dark-mode');
    }
    const bx = document.getElementById('btn-mi-excel'), bp = document.getElementById('btn-mi-pdf');
    if (bx) bx.addEventListener('click', () => descargarMiAsistencia('excel', bx));
    if (bp) bp.addEventListener('click', () => descargarMiAsistencia('pdf', bp));
    cargarMiAsistencia();
});
function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>'"]/g, tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag));
}

const PROFESOR_ACTUAL_ID = window.USUARIO.id; 

document.addEventListener('DOMContentLoaded', async () => {
    actualizarReloj();
    setInterval(actualizarReloj, 60000);

    if (localStorage.getItem('darkMode') === 'true') {
        document.body.classList.add('dark-mode');
    }

    const ahora = new Date();
    const selectMes = document.getElementById('filtro-mes');
    const selectAnio = document.getElementById('filtro-anio');

    if(selectMes) selectMes.value = ahora.getMonth() + 1;
    if(selectAnio) selectAnio.value = ahora.getFullYear();

    await cargarSeccionesDropdown();
    await cargarSubmenuSecciones();
    
    // Validamos si hay una sección seleccionada para cargar el reporte inicial
    const selectSeccion = document.getElementById('filtro-seccion');
    if(selectSeccion && selectSeccion.value) {
        await generarReporte();
    }

    // CONEXIÓN DEL BOTÓN DE EXCEL
    const btnExcel = document.getElementById('btnExportarExcel');
    if (btnExcel) {
        btnExcel.addEventListener('click', exportarAExcel);
    }
});

function actualizarReloj() {
    const ahora = new Date();
    const elClock = document.getElementById('live-clock');
    if (elClock) elClock.innerText = ahora.toLocaleString('es-ES', { 
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute:'2-digit' 
    });
}

async function cargarSubmenuSecciones() {
    try {
        const response = await fetch(`/api/profesores/mis-secciones/${PROFESOR_ACTUAL_ID}`);
        const result = await response.json();
        const ul = document.getElementById('submenu-secciones');
        if(!ul) return;
        ul.innerHTML = '';
        
        // Forzar apertura del menú
        ul.classList.add('open');
        
        (result.datos || []).forEach(s => {
            ul.innerHTML += `<li><a href="secciones.html#${window.anclaClase(s.curso_id, s.materia)}">${escapeHTML(s.materia)} - ${escapeHTML(s.curso_nombre)} ${escapeHTML(s.seccion + (s.turno ? ' · ' + s.turno : ''))}</a></li>`;
        });
    } catch (e) { console.error("Error submenu:", e); }
}

async function cargarSeccionesDropdown() {
    try {
        const response = await fetch(`/api/profesores/mis-secciones/${PROFESOR_ACTUAL_ID}`);
        const result = await response.json();
        const secciones = result.datos || [];
        
        const selectSeccion = document.getElementById('filtro-seccion');
        if(!selectSeccion) return;
        
        selectSeccion.innerHTML = '';
        
        secciones.forEach(s => {
            selectSeccion.innerHTML += `<option value="${s.curso_id}" data-materia="${escapeHTML(s.materia)}">${escapeHTML(s.materia)} - ${escapeHTML(s.curso_nombre)} ${escapeHTML(s.seccion + (s.turno ? ' · ' + s.turno : ''))}</option>`;
        });
        // Si se llegó con ?curso_id=..&materia=.., se preselecciona esa clase
        const params = new URLSearchParams(window.location.search);
        const op = Array.from(selectSeccion.options).find(o => o.value === params.get('curso_id') && (!params.get('materia') || o.dataset.materia === params.get('materia')));
        if (op) selectSeccion.value = op.value, op.selected = true;

        selectSeccion.addEventListener('change', generarReporte);
        document.getElementById('filtro-mes').addEventListener('change', generarReporte);
        document.getElementById('filtro-anio').addEventListener('change', generarReporte);
    } catch (e) { console.error("Error dropdown:", e); }
}

async function generarReporte() {
    const selectSeccion = document.getElementById('filtro-seccion');
    const cursoId = selectSeccion.value;
    const opcion = selectSeccion.options[selectSeccion.selectedIndex];
    const materia = opcion ? (opcion.dataset.materia || '') : '';
    const mes = document.getElementById('filtro-mes').value;
    const anio = document.getElementById('filtro-anio').value;

    if(!cursoId) return;

    // Mostramos mensaje de carga
    const tbody = document.getElementById('cuerpo-tabla-reporte');
    if(tbody) tbody.innerHTML = `<tr><td colspan="37" style="text-align:center; padding:30px;">Cargando datos...</td></tr>`;

    try {
        const response = await fetch(`/api/profesores/reporte/${cursoId}?mes=${mes}&anio=${anio}&materia=${encodeURIComponent(materia)}`);
        const result = await response.json();
        
        if (result.estado === 'exitoso') {
            renderizarTablaReporte(result.estudiantes || [], result.asistencias || [], parseInt(mes), parseInt(anio), result.dias_clase || [], result.porcentaje_minimo || 85, result.no_dadas || []);
        } else {
            console.error("Error del servidor:", result.mensaje);
        }
    } catch (err) {
        console.error("Error al generar reporte:", err);
    }
}

function renderizarTablaReporte(estudiantes, asistencias, mes, anio, diasClase, minimo, noDadas) {
    // Días en que la clase no se dio (profesor ausente, etc.): salen como ND y no cuentan como falta
    const motivoNoDada = {};
    (noDadas || []).forEach(n => { motivoNoDada[n.dia] = n.motivo; });
    const tbody = document.getElementById('cuerpo-tabla-reporte');
    const theadTr = document.getElementById('cabecera-dias-reporte');
    if(!tbody || !theadTr) return;

    const diasEnMes = new Date(anio, mes, 0).getDate();

    let diasHTML = '<th>Estudiante</th><th>Cédula</th>';
    for (let d = 1; d <= 31; d++) {
        diasHTML += `<th style="${d > diasEnMes ? 'opacity:0.3;' : ''}">${d}</th>`;
    }
    diasHTML += '<th>P</th><th>A</th><th>T</th><th>J</th><th>%</th>';
    theadTr.innerHTML = diasHTML;

    // Mapear asistencias para búsqueda rápida: mapa[usuario_id][dia] = estado
    const mapaAsistencias = {};
    asistencias.forEach(a => {
        if(!mapaAsistencias[a.usuario_id]) mapaAsistencias[a.usuario_id] = {};
        mapaAsistencias[a.usuario_id][a.dia] = a.estado;
    });

    tbody.innerHTML = '';
    let totalPresentesGlobal = 0;
    let totalAusentesGlobal = 0;
    let totalAsistidosGlobal = 0;
    let totalRegistrosGlobal = 0;

    if(estudiantes.length === 0) {
        tbody.innerHTML = `<tr><td colspan="37" style="text-align:center; padding:30px;">No hay estudiantes inscritos en esta sección.</td></tr>`;
        actualizarKPIs(0, 0, 0, 0);
        return;
    }

    let filasHTML = '';
    estudiantes.forEach(est => {
        let presentes = 0, ausentes = 0, tardanzas = 0, justificados = 0;
        let celdasDias = '';

        for (let d = 1; d <= 31; d++) {
            if (d > diasEnMes) {
                celdasDias += `<td style="background:var(--bg-table-hover, #f7fafc); opacity:0.3;">-</td>`;
                continue;
            }

            const estado = mapaAsistencias[est.id] ? mapaAsistencias[est.id][d] : null;
            let icono = '-';
            let color = 'var(--text-secondary)';

            if (estado === 'presente') { icono = 'P'; presentes++; totalPresentesGlobal++; color = '#34C759'; }
            else if (estado === 'ausente') { icono = 'A'; ausentes++; totalAusentesGlobal++; color = '#FF3B30'; }
            else if (estado === 'tarde') { icono = 'T'; tardanzas++; color = '#FF9500'; }
            else if (estado === 'justificado' || estado === 'justificada') { icono = 'J'; justificados++; color = '#007AFF'; }

            if (!estado && motivoNoDada[d]) {
                celdasDias += `<td title="Día ${d}: clase no dada (${escapeHTML(motivoNoDada[d])}). No cuenta como falta." style="color:#8E8E93; font-weight:600; font-size:11px;">ND</td>`;
                continue;
            }
            const style = estado ? `color:${color}; font-weight:600;` : '';
            celdasDias += `<td title="Día ${d}: ${estado || 'Sin marcar'}" style="${style}">${icono}</td>`;
        }

        // % = (presente + tarde + justificado) / clases registradas del estudiante.
        const registrados = presentes + ausentes + tardanzas + justificados;
        const valorEst = registrados > 0 ? ((presentes + tardanzas + justificados) / registrados) * 100 : null;
        totalAsistidosGlobal += presentes + tardanzas + justificados;
        totalRegistrosGlobal += registrados;
        const porcentajeEst = valorEst === null ? '—' : valorEst.toFixed(0) + '%';
        const colorPct = valorEst !== null && valorEst < minimo ? 'color:#FF3B30;' : '';

        filasHTML += `
            <tr>
                <td><strong>${escapeHTML(est.nombre + ' ' + est.apellido)}</strong></td>
                <td>${escapeHTML(est.cedula)}</td>
                ${celdasDias}
                <td><strong style="color:#34C759;">${presentes}</strong></td>
                <td><strong style="color:#FF3B30;">${ausentes}</strong></td>
                <td><strong style="color:#FF9500;">${tardanzas}</strong></td>
                <td><strong style="color:#007AFF;">${justificados}</strong></td>
                <td><strong style="${colorPct}" title="Mínimo: ${minimo}%">${porcentajeEst}</strong></td>
            </tr>
        `;
    });
    tbody.innerHTML += filasHTML; // una sola vez (antes una vez por estudiante)

    actualizarKPIs(estudiantes.length, totalPresentesGlobal, totalAusentesGlobal, totalAsistidosGlobal, totalRegistrosGlobal);
}

function actualizarKPIs(totalEst, totalPres, totalAus, totalAsistidos, totalRegistros) {
    const elEst = document.getElementById('kpi-estudiantes');
    const elProm = document.getElementById('kpi-promedio');
    const elPres = document.getElementById('kpi-presentes');
    const elAus = document.getElementById('kpi-ausentes');

    if(elEst) elEst.innerText = totalEst;
    if(elPres) elPres.innerText = totalPres;
    if(elAus) elAus.innerText = totalAus;

    const promedio = totalRegistros > 0 ? ((totalAsistidos / totalRegistros) * 100).toFixed(1) + '%' : '—';
    if(elProm) elProm.innerText = promedio;
}

function escapeHTML(str) { return str ? str.replace(/[&<>'"]/g, tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)) : ''; }

function toggleSubmenu(el) { 
    const submenu = el.nextElementSibling; 
    if (submenu) submenu.classList.toggle('open'); 
}

// ==========================================
// EXPORTACIÓN EXCEL INSTITUCIONAL (generador común del sistema)
// ==========================================
async function exportarAExcel(evento) {
    const boton = evento && evento.currentTarget ? evento.currentTarget : document.getElementById('btnExportarExcel');
    const textoOriginal = boton ? boton.innerHTML : '';
    if (boton) {
        boton.disabled = true;
        boton.innerHTML = "<i class='bx bx-loader-alt bx-spin'></i> Preparando…";
    }

    try {
        const E = window.Exportar;
        if (!E || typeof E.excel !== 'function') {
            throw new Error('No se pudo cargar el generador de Excel. Recargue la página e intente de nuevo.');
        }

        const selectSeccion = document.getElementById('filtro-seccion');
        const selectMes = document.getElementById('filtro-mes');
        const selectAnio = document.getElementById('filtro-anio');
        if (!selectSeccion || !selectSeccion.value) {
            throw new Error('Seleccione una sección antes de exportar.');
        }

        const nombreSeccion = selectSeccion.options[selectSeccion.selectedIndex]?.textContent?.trim() || 'Sección';
        const mesTexto = selectMes?.options[selectMes.selectedIndex]?.textContent?.trim() || 'Mes';
        const anio = selectAnio?.value || new Date().getFullYear();
        const tabla = document.querySelector('.tabla-reporte-mensual');
        const ths = tabla ? Array.from(tabla.querySelectorAll('thead th')) : [];
        const cuerpo = document.getElementById('cuerpo-tabla-reporte');
        const trs = cuerpo ? Array.from(cuerpo.querySelectorAll('tr')) : [];

        const primerMensaje = trs[0]?.innerText?.trim() || '';
        if (!ths.length || !trs.length || /No hay estudiantes|Cargando datos|Cargando\.\.\./i.test(primerMensaje)) {
            throw new Error('No hay datos cargados para exportar en este momento.');
        }

        const columnas = ths.map((th, i) => ({
            titulo: th.innerText.trim(),
            ancho: i === 0 ? 32 : i === 1 ? 14 : (i <= 32 ? 5 : 10)
        }));
        const filas = trs
            .filter(tr => tr.querySelectorAll('td').length > 0)
            .map(tr => Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim()));

        if (!filas.length || filas.every(f => f.length === 1 && /No hay estudiantes|Cargando/i.test(f[0]))) {
            throw new Error('No hay estudiantes para incluir en el Excel.');
        }

        const estilosEstado = { P: 6, A: 7, T: 8, J: 9, ND: 10 };
        const hojas = [{
            nombre: 'Reporte mensual',
            titulo: [
                'U.E. Instituto Elena de Bueno — Reporte mensual de asistencia',
                `${nombreSeccion} · ${mesTexto} ${anio} · ${filas.length} estudiante(s)`
            ],
            columnas,
            filas,
            estiloCelda: ({ columna, valor, indiceFila }) => columna >= 2
                ? (estilosEstado[String(valor).trim().toUpperCase()] || (indiceFila % 2 ? 12 : 11)) : null
        }];

        const nombreArchivo = E.nombreArchivo(`Reporte_Asistencia_${nombreSeccion}_${mesTexto}_${anio}`) || `Reporte_Asistencia_${anio}`;
        E.descargar(
            E.excel(hojas),
            `${nombreArchivo}.xlsx`,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    } catch (error) {
        console.error('Error al generar el Excel del profesor:', error);
        if (window.avisar) window.avisar(error.message || 'No se pudo generar el Excel.', { tipo: 'error', titulo: 'Error al exportar' });
        else alert(error.message || 'No se pudo generar el Excel.');
    } finally {
        if (boton) {
            boton.disabled = false;
            boton.innerHTML = textoOriginal;
        }
    }
}

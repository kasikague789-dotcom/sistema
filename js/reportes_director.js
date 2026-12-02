// Director > Reportes: asistencia por sección y por estudiante en un rango de fechas, con PDF y Excel.
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bonita = (f) => String(f).split('-').reverse().join('/');
    const pctTxt = (p) => (p === null || p === undefined ? '—' : `${String(p).replace('.', ',')}%`);
    const miles = (n) => Number(n || 0).toLocaleString('es-VE');
    let anioEscolar = null;
    let datos = null;
    let escudoCache;

    async function escudo() {
        if (escudoCache !== undefined) return escudoCache;
        try { escudoCache = new Uint8Array(await (await fetch('/css/escudo_pdf.jpg')).arrayBuffer()); } catch { escudoCache = null; }
        return escudoCache;
    }

    function ponerRango(tipo) {
        const hoy = new Date();
        let d = new Date(hoy), h = new Date(hoy);
        if (tipo === 'periodo') {
            d = new Date(anioEscolar || hoy.getFullYear(), 8, 1); // 1 de septiembre
            if (d > hoy) d = new Date(d.getFullYear() - 1, 8, 1); // tras el cierre y antes de septiembre: el periodo que terminó
        }
        if (tipo === 'mes') d = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
        if (tipo === 'mes-anterior') { d = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1); h = new Date(hoy.getFullYear(), hoy.getMonth(), 0); }
        if (tipo === 'semana') { const dow = (hoy.getDay() + 6) % 7; d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - dow); }
        $('rep-desde').value = iso(d);
        $('rep-hasta').value = iso(h);
    }

    async function iniciar() {
        try {
            const [rc, rs] = await Promise.all([fetch('/api/configuracion'), fetch('/api/secciones')]);
            const c = await rc.json(); anioEscolar = Number(c.anio_escolar_actual) || null;
            const s = await rs.json();
            const activas = (s.datos || []).filter(x => x.activo == 1);
            $('rep-seccion').innerHTML = '<option value="">Todas las secciones</option>' + activas.map(x =>
                `<option value="${x.id}">${esc(x.nombre)} ${esc(x.seccion)}${x.turno ? ' · ' + esc(x.turno) : ''}</option>`).join('');
        } catch { /* se puede seguir con las fechas */ }
        ponerRango('periodo');
        cargar();
    }

    async function cargar() {
        const cont = $('resultado-rep');
        ['btn-pdf', 'btn-excel'].forEach(b => { $(b).disabled = true; });
        cont.innerHTML = '<div class="panel-rep"><p class="vacio-rep">Armando el reporte…</p></div>';
        const q = new URLSearchParams({ desde: $('rep-desde').value, hasta: $('rep-hasta').value });
        if ($('rep-seccion').value) q.set('curso_id', $('rep-seccion').value);
        try {
            const r = await fetch('/api/reportes/asistencia?' + q);
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje || 'No se pudo armar el reporte.');
            datos = d;
            pintar(d);
            ['btn-pdf', 'btn-excel'].forEach(b => { $(b).disabled = false; });
        } catch (err) {
            cont.innerHTML = `<div class="panel-rep"><p class="vacio-rep">${esc(err.message)}</p></div>`;
        }
    }

    function pintar(d) {
        const t = d.total;
        const tarjetas = [
            [miles(t.estudiantes), 'Estudiantes'], [pctTxt(t.porcentaje), 'Asistencia promedio'], [miles(t.presentes), 'Presentes'],
            [miles(t.tardes), 'Tarde'], [miles(t.ausentes), 'Ausencias'], [miles(t.justificadas), 'Justificadas'],
            [miles(t.bajo_minimo), `Bajo el mínimo (${d.minimo}%)`]
        ].map(([n, txt]) => `<div class="tarjeta-rep"><div class="n">${n}</div><div class="t">${esc(txt)}</div></div>`).join('');

        const filasSec = d.secciones.map(s => `<tr>
            <td>${esc(s.seccion)}</td><td class="num">${miles(s.estudiantes)}</td><td class="num">${miles(s.registros)}</td>
            <td class="num">${miles(s.presentes)}</td><td class="num">${miles(s.tardes)}</td><td class="num">${miles(s.ausentes)}</td>
            <td class="num">${miles(s.justificadas)}</td><td class="num ${s.porcentaje !== null && s.porcentaje < d.minimo ? 'bajo' : ''}">${pctTxt(s.porcentaje)}</td>
            <td class="num ${s.bajo_minimo ? 'bajo' : ''}">${miles(s.bajo_minimo)}</td></tr>`).join('');

        const tituloEst = d.solo_bajo_minimo ? `Estudiantes por debajo del ${d.minimo}%` : `Estudiantes de ${esc(d.seccion)}`;
        const notaEst = d.solo_bajo_minimo
            ? `Con "Todas las secciones" solo se listan los estudiantes por debajo del mínimo. Elija una sección para ver a todos sus estudiantes.${d.recortado ? ` Se muestran los primeros ${miles(d.maximo)}.` : ''}`
            : 'Ordenados por apellido. En rojo, los que están por debajo del mínimo. Cada estudiante sale con la sección donde se registró su asistencia (los egresados también aparecen).';
        const filasEst = d.estudiantes.map((e, i) => `<tr>
            <td class="num">${i + 1}</td><td>${esc(e.cedula)}</td><td>${esc(e.apellido)}, ${esc(e.nombre)}${e.condicion ? ` <small style="color:var(--text-secondary)">(${esc(e.condicion)})</small>` : ''}</td>${d.solo_bajo_minimo ? `<td>${esc(e.seccion)}</td>` : ''}
            <td class="num">${e.presentes}</td><td class="num">${e.tardes}</td><td class="num">${e.ausentes}</td><td class="num">${e.justificadas}</td>
            <td class="num ${e.bajo_minimo ? 'bajo' : ''}">${pctTxt(e.porcentaje)}</td></tr>`).join('');

        $('resultado-rep').innerHTML = `
            <div class="panel-rep">
                <h2 class="tit-rep">Del ${bonita(d.desde)} al ${bonita(d.hasta)} · ${d.seccion ? esc(d.seccion) : 'Todas las secciones'}</h2>
                <p class="nota-rep">% de asistencia = (presentes + tarde + justificadas) ÷ clases registradas. Mínimo configurado: ${d.minimo}%.</p>
                <div class="tarjetas-rep">${tarjetas}</div>
            </div>
            <div class="panel-rep" style="overflow-x:auto;">
                <h2 class="tit-rep">Por sección</h2>
                <table class="tabla-rep"><thead><tr><th>Sección</th><th class="num">Estudiantes</th><th class="num">Registros</th><th class="num">Presentes</th>
                    <th class="num">Tarde</th><th class="num">Ausentes</th><th class="num">Justif.</th><th class="num">% Asist.</th><th class="num">Bajo mín.</th></tr></thead>
                    <tbody>${filasSec || '<tr><td colspan="9" class="vacio-rep">No hay secciones.</td></tr>'}</tbody></table>
            </div>
            <div class="panel-rep" style="overflow-x:auto;">
                <h2 class="tit-rep">${tituloEst}</h2>
                <p class="nota-rep">${notaEst}</p>
                <table class="tabla-rep"><thead><tr><th class="num">N°</th><th>Cédula</th><th>Estudiante</th>${d.solo_bajo_minimo ? '<th>Sección</th>' : ''}
                    <th class="num">Pres.</th><th class="num">Tarde</th><th class="num">Aus.</th><th class="num">Just.</th><th class="num">% Asist.</th></tr></thead>
                    <tbody>${filasEst || `<tr><td colspan="9" class="vacio-rep">${d.solo_bajo_minimo ? 'Ningún estudiante está por debajo del mínimo.' : 'Esta sección no tiene estudiantes.'}</td></tr>`}</tbody></table>
            </div>`;
    }

    const nombreBase = () => window.Exportar.nombreArchivo(`Reporte_asistencia_${datos.seccion || 'todas'}_${datos.desde}_a_${datos.hasta}`);

    async function exportarPdf() {
        const E = window.Exportar, d = datos;
        const doc = new E.Pdf({ horizontal: true });
        const sub = `${d.seccion || 'Todas las secciones'} · Del ${bonita(d.desde)} al ${bonita(d.hasta)} · Periodo ${d.periodo}`;
        doc.pie = `Reporte de asistencia · ${sub} · Generado el ${new Date().toLocaleString('es-VE')}`;
        E.encabezado(doc, { escudo: await escudo(), titulo: 'Reporte de asistencia', lineas: [sub, `Mínimo de asistencia: ${d.minimo}%`] });
        const t = d.total;
        doc.parrafo(`Estudiantes: ${miles(t.estudiantes)}. Asistencia promedio: ${pctTxt(t.porcentaje)}. Presentes ${miles(t.presentes)} · Tarde ${miles(t.tardes)} · Ausencias ${miles(t.ausentes)} · Justificadas ${miles(t.justificadas)}. Por debajo del mínimo: ${miles(t.bajo_minimo)}.`, { tam: 10 });
        doc.y += 8;
        doc.texto('Por sección', doc.margen, doc.y, { tam: 12, negrita: true, color: [20, 48, 107] }); doc.y += 16;
        const ancho = doc.ancho - doc.margen * 2;
        doc.tabla({
            columnas: [{ titulo: 'Sección', ancho: ancho - 8 * 70 }, ...['Estudiantes', 'Registros', 'Presentes', 'Tarde', 'Ausentes', 'Justif.', '% Asist.', 'Bajo mín.'].map(x => ({ titulo: x, ancho: 70, alinear: 'der' }))],
            filas: d.secciones.map(s => [s.seccion, miles(s.estudiantes), miles(s.registros), miles(s.presentes), miles(s.tardes), miles(s.ausentes), miles(s.justificadas), pctTxt(s.porcentaje), miles(s.bajo_minimo)]),
            filaColor: (i) => (d.secciones[i].porcentaje !== null && d.secciones[i].porcentaje < d.minimo ? [253, 236, 236] : null)
        });
        doc.y += 16;
        doc.espacio(60);
        doc.texto(d.solo_bajo_minimo ? `Estudiantes por debajo del ${d.minimo}%` : `Estudiantes de ${d.seccion}`, doc.margen, doc.y, { tam: 12, negrita: true, color: [20, 48, 107] }); doc.y += 16;
        if (!d.estudiantes.length) {
            doc.parrafo(d.solo_bajo_minimo ? 'Ningún estudiante está por debajo del mínimo.' : 'Esta sección no tiene estudiantes.');
        } else {
            const cols = [{ titulo: 'N°', ancho: 30, alinear: 'centro' }, { titulo: 'Cédula', ancho: 72 }];
            const resto = ancho - 30 - 72 - 5 * 62 - (d.solo_bajo_minimo ? 150 : 0);
            cols.push({ titulo: 'Estudiante', ancho: resto });
            if (d.solo_bajo_minimo) cols.push({ titulo: 'Sección', ancho: 150 });
            ['Presentes', 'Tarde', 'Ausentes', 'Justif.', '% Asist.'].forEach(x => cols.push({ titulo: x, ancho: 62, alinear: 'der' }));
            doc.tabla({
                columnas: cols,
                filas: d.estudiantes.map((e, i) => [i + 1, e.cedula, `${e.apellido}, ${e.nombre}${e.condicion ? ` (${e.condicion})` : ''}`, ...(d.solo_bajo_minimo ? [e.seccion] : []), e.presentes, e.tardes, e.ausentes, e.justificadas, pctTxt(e.porcentaje)]),
                filaColor: (i) => (d.estudiantes[i].bajo_minimo ? [253, 236, 236] : null)
            });
        }
        E.descargar(doc.terminar(), nombreBase() + '.pdf', 'application/pdf');
    }

    function exportarExcel() {
        const d = datos;
        const titulo = ['U.E. Instituto Elena de Bueno — Reporte de asistencia', `${d.seccion || 'Todas las secciones'} · Del ${bonita(d.desde)} al ${bonita(d.hasta)} · Mínimo ${d.minimo}%`];
        const num = (p) => (p === null ? '' : p);
        const hojas = [{
            nombre: 'Por sección', titulo,
            columnas: [{ titulo: 'Sección', ancho: 22 }, { titulo: 'Nivel', ancho: 11 }, { titulo: 'Estudiantes', ancho: 12 }, { titulo: 'Registros', ancho: 11 },
                { titulo: 'Presentes', ancho: 11 }, { titulo: 'Tarde', ancho: 9 }, { titulo: 'Ausentes', ancho: 10 }, { titulo: 'Justificadas', ancho: 12 },
                { titulo: '% Asistencia', ancho: 13 }, { titulo: 'Bajo el mínimo', ancho: 15 }],
            filas: d.secciones.map(s => [s.seccion, s.nivel || '', s.estudiantes, s.registros, s.presentes, s.tardes, s.ausentes, s.justificadas, num(s.porcentaje), s.bajo_minimo])
        }, {
            nombre: d.solo_bajo_minimo ? 'Bajo el mínimo' : 'Estudiantes', titulo,
            columnas: [{ titulo: 'N°', ancho: 6 }, { titulo: 'Cédula', ancho: 12 }, { titulo: 'Apellidos', ancho: 22 }, { titulo: 'Nombres', ancho: 22 }, { titulo: 'Sección', ancho: 20 },
                { titulo: 'Presentes', ancho: 11 }, { titulo: 'Tarde', ancho: 9 }, { titulo: 'Ausentes', ancho: 10 }, { titulo: 'Justificadas', ancho: 12 },
                { titulo: 'Registros', ancho: 11 }, { titulo: '% Asistencia', ancho: 13 }, { titulo: 'Bajo el mínimo', ancho: 15 }, { titulo: 'Condición', ancho: 12 }],
            filas: d.estudiantes.map((e, i) => [i + 1, e.cedula, e.apellido, e.nombre, e.seccion, e.presentes, e.tardes, e.ausentes, e.justificadas, e.registros, num(e.porcentaje), e.bajo_minimo ? 'Sí' : 'No', e.condicion || 'Activo'])
        }];
        window.Exportar.descargar(window.Exportar.excel(hojas), nombreBase() + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('form-rep').addEventListener('submit', (e) => { e.preventDefault(); cargar(); });
        document.querySelectorAll('.atajos button').forEach(b => b.addEventListener('click', () => { ponerRango(b.dataset.rango); cargar(); }));
        $('btn-pdf').addEventListener('click', async (e) => { const b = e.currentTarget; b.disabled = true; try { await exportarPdf(); } finally { b.disabled = false; } });
        $('btn-excel').addEventListener('click', exportarExcel);
        iniciar();
    });
})();

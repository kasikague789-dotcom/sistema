// Director > Egresados: lista, respaldo en Excel y limpieza del historial de egresados antiguos.
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
    const miles = (n) => Number(n || 0).toLocaleString('es-VE');
    const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-VE') : '—');
    const ymd = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('/') : '');
    const periodo = (a) => `${a}-${Number(a) + 1}`;
    const TXT_ESTADO = { presente: 'Presente', ausente: 'Ausente', tarde: 'Tarde', justificada: 'Justificada', justificado: 'Justificada' };
    let datos = null;
    let respaldoListo = false;

    async function cargar() {
        try {
            const r = await fetch('/api/egresados');
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje || 'No se pudo cargar.');
            datos = d;
            pintar(d);
        } catch (err) {
            $('lista-eg').innerHTML = `<p class="vacio-eg">${esc(err.message)}</p>`;
        }
    }

    function pintar(d) {
        $('txt-anios').textContent = d.anios_conservar;
        const total = d.egresados.length;
        const limpios = d.egresados.filter(e => e.datos_limpiados).length;
        $('tarjetas-eg').innerHTML = [
            [miles(total), 'Egresados en total'],
            [miles(total - limpios - d.limpiables.estudiantes), 'Con historial guardado'],
            [miles(d.limpiables.estudiantes), 'Listos para limpiar'],
            [miles(limpios), 'Ya limpiados (solo resumen)']
        ].map(([n, t]) => `<div class="tarjeta-eg"><div class="n">${n}</div><div class="t">${esc(t)}</div></div>`).join('');

        const l = d.limpiables;
        $('panel-limpiar').hidden = !l.estudiantes;
        respaldoListo = false;
        $('btn-limpiar').disabled = true;
        if (l.estudiantes) {
            $('txt-limpiar').innerHTML = `Hay <strong>${miles(l.estudiantes)}</strong> egresado(s) de hace más de ${d.anios_conservar} año(s). Se borrarán
                <strong>${miles(l.asistencias)}</strong> registros de asistencia y <strong>${miles(l.justificaciones)}</strong> justificación(es) con sus constancias,
                además de sus carnets y fotos. Queda guardado su nombre, cédula, fecha de egreso, sus secciones y el resumen por año. <strong>Esto no se puede deshacer.</strong>`;
        }

        if (!total) {
            $('lista-eg').innerHTML = '<p class="vacio-eg">Todavía no hay egresados. Aparecen aquí cuando se cierra un periodo y un estudiante egresa.</p>';
            return;
        }
        // Agrupados por año de egreso
        const grupos = new Map();
        for (const e of d.egresados) {
            const k = e.egreso_fecha ? new Date(e.egreso_fecha).getFullYear() : '—';
            if (!grupos.has(k)) grupos.set(k, []);
            grupos.get(k).push(e);
        }
        let n = 0;
        const filas = [];
        for (const [anio, lista] of grupos) {
            filas.push(`<tr class="grupo-eg"><td colspan="7">Egresaron en ${esc(anio)} · ${miles(lista.length)} estudiante(s)</td></tr>`);
            for (const e of lista) {
                const estado = e.datos_limpiados
                    ? `<span class="etq limpio">Limpiado el ${fecha(e.datos_limpiados)}</span> <button type="button" class="ver-resumen" data-id="${e.id}">Ver resumen</button>`
                    : e.limpiable ? '<span class="etq listo">Listo para limpiar</span>'
                        : `<span class="etq guardado">Guardado hasta ${fecha(e.limpiable_desde)}</span>`;
                filas.push(`<tr><td class="num">${++n}</td><td>${esc(e.cedula)}</td><td>${esc(e.apellido)}, ${esc(e.nombre)}</td>
                    <td class="egreso">${esc(e.egreso_texto || 'Egresado')}<br><small style="color:var(--text-secondary)">${fecha(e.egreso_fecha)}</small></td>
                    <td class="num">${e.datos_limpiados ? '—' : miles(e.asistencias)}</td><td class="num">${e.datos_limpiados ? '—' : miles(e.justificaciones)}</td><td>${estado}</td></tr>`);
            }
        }
        $('lista-eg').innerHTML = `<table class="tabla-eg"><thead><tr><th class="num">N°</th><th>Cédula</th><th>Estudiante</th><th>Egreso</th>
            <th class="num">Asistencias</th><th class="num">Justif.</th><th>Historial</th></tr></thead><tbody>${filas.join('')}</tbody></table>`;
    }

    async function descargarRespaldo(boton) {
        const texto = boton.innerHTML;
        boton.disabled = true; boton.textContent = 'Preparando…';
        try {
            const r = await fetch('/api/egresados/respaldo');
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje || 'No se pudo armar el respaldo.');
            if (!d.estudiantes.length) { avisar('No hay egresados para respaldar.', { tipo: 'aviso' }); return; }
            const E = window.Exportar;
            const quien = new Map(d.estudiantes.map(e => [e.id, e]));
            const ced = (id) => (quien.get(id) || {}).cedula || '';
            const nom = (id) => { const e = quien.get(id) || {}; return `${e.apellido || ''}, ${e.nombre || ''}`; };
            const titulo = ['U.E. Instituto Elena de Bueno — Respaldo de egresados', `${d.estudiantes.length} egresado(s) · Generado el ${new Date().toLocaleString('es-VE')}`];
            const hojas = [{
                nombre: 'Egresados', titulo,
                columnas: [{ titulo: 'Cédula', ancho: 12 }, { titulo: 'Apellidos', ancho: 22 }, { titulo: 'Nombres', ancho: 22 }, { titulo: 'Correo', ancho: 30 },
                    { titulo: 'Teléfono', ancho: 14 }, { titulo: 'Egreso', ancho: 44 }, { titulo: 'Fecha de egreso', ancho: 15 }],
                filas: d.estudiantes.map(e => [e.cedula, e.apellido, e.nombre, e.email || '', e.telefono || '', e.egreso_texto || '', fecha(e.egreso_fecha)])
            }, {
                nombre: 'Resumen por año', titulo,
                columnas: [{ titulo: 'Cédula', ancho: 12 }, { titulo: 'Estudiante', ancho: 32 }, { titulo: 'Periodo', ancho: 11 }, { titulo: 'Sección', ancho: 22 },
                    { titulo: 'Presentes', ancho: 11 }, { titulo: 'Tarde', ancho: 9 }, { titulo: 'Ausentes', ancho: 10 }, { titulo: 'Justificadas', ancho: 12 }, { titulo: 'Justificaciones', ancho: 15 }],
                filas: d.resumen.map(x => [ced(x.usuario_id), nom(x.usuario_id), periodo(x.anio), x.seccion, x.presentes, x.tardes, x.ausentes, x.justificadas, x.justificaciones])
            }, {
                nombre: 'Justificaciones', titulo,
                columnas: [{ titulo: 'Cédula', ancho: 12 }, { titulo: 'Estudiante', ancho: 32 }, { titulo: 'Desde', ancho: 11 }, { titulo: 'Hasta', ancho: 11 }, { titulo: 'Tipo', ancho: 12 },
                    { titulo: 'Materia', ancho: 18 }, { titulo: 'Estado', ancho: 11 }, { titulo: 'Motivo', ancho: 50 }, { titulo: 'Constancia', ancho: 24 }],
                filas: d.justificaciones.map(j => [ced(j.usuario_id), nom(j.usuario_id), ymd(j.fecha_inicio), ymd(j.fecha_fin), j.tipo_justificacion, j.materia || '', j.estado, j.descripcion || '', j.archivo_nombre || ''])
            }];
            if (!d.detalle_omitido) {
                hojas.push({
                    nombre: 'Asistencia día por día', titulo,
                    columnas: [{ titulo: 'Cédula', ancho: 12 }, { titulo: 'Estudiante', ancho: 32 }, { titulo: 'Fecha', ancho: 11 }, { titulo: 'Sección', ancho: 18 },
                        { titulo: 'Materia', ancho: 22 }, { titulo: 'Hora', ancho: 8 }, { titulo: 'Estado', ancho: 12 }, { titulo: 'Observaciones', ancho: 40 }],
                    filas: d.detalle.map(a => [ced(a.usuario_id), nom(a.usuario_id), ymd(a.fecha), a.seccion, a.materia || 'General',
                        a.hora_entrada ? String(a.hora_entrada).slice(0, 5) : '', TXT_ESTADO[a.estado] || a.estado, a.observaciones || ''])
                });
            }
            E.descargar(E.excel(hojas), E.nombreArchivo(`Respaldo_egresados_${new Date().toISOString().slice(0, 10)}`) + '.xlsx',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            respaldoListo = true;
            $('btn-limpiar').disabled = false;
            $('btn-limpiar').title = '';
            if (d.detalle_omitido) {
                avisar(`Son ${miles(d.filas_detalle)} registros de asistencia: demasiados para una hoja de Excel. El respaldo trae el resumen por año y las justificaciones; el detalle día por día quedó en el respaldo automático del servidor (carpeta respaldos_bd) que se hace al limpiar.`,
                    { tipo: 'aviso', titulo: 'Respaldo sin el detalle diario' });
            }
        } catch (err) {
            avisar(err.message || 'Intente de nuevo.', { tipo: 'error', titulo: 'No se pudo descargar el respaldo' });
        } finally {
            boton.disabled = false; boton.innerHTML = texto;
        }
    }

    async function limpiar(e) {
        e.preventDefault();
        if (!respaldoListo) { avisar('Primero descargue el respaldo (paso 1).', { tipo: 'aviso' }); return; }
        if ($('l-palabra').value.trim().toUpperCase() !== 'LIMPIAR') { avisar('Escriba la palabra LIMPIAR para confirmar.', { tipo: 'aviso' }); return; }
        const l = datos.limpiables;
        const ok = await confirmar(`Se borrará el historial detallado de ${miles(l.estudiantes)} egresado(s) (${miles(l.asistencias)} registros de asistencia y ${miles(l.justificaciones)} justificaciones). Queda el resumen por año. No se puede deshacer.`,
            { titulo: '¿Limpiar el historial de estos egresados?', aceptar: 'Sí, limpiar', peligro: true, icono: 'bx-trash' });
        if (!ok) return;
        const boton = $('btn-limpiar');
        boton.disabled = true;
        try {
            const r = await fetch('/api/egresados/limpiar', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: $('l-pass').value, clave_seguridad: $('l-clave').value, confirmacion: $('l-palabra').value, cantidad: l.estudiantes })
            });
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje || 'No se pudo limpiar.');
            ['l-pass', 'l-clave', 'l-palabra'].forEach(id => { $(id).value = ''; });
            await avisar(d.mensaje, { tipo: 'ok', titulo: 'Historial limpiado' });
            cargar();
        } catch (err) {
            boton.disabled = false;
            avisar(err.message, { tipo: 'error', titulo: 'No se limpió nada' });
        }
    }

    async function verResumen(id) {
        try {
            const r = await fetch(`/api/egresados/${id}/resumen`);
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje);
            const e = d.estudiante;
            const lineas = d.resumen.length
                ? d.resumen.map(x => {
                    const reg = x.presentes + x.tardes + x.ausentes + x.justificadas;
                    const pct = reg ? `${String(Math.round(((x.presentes + x.tardes + x.justificadas) / reg) * 1000) / 10).replace('.', ',')}%` : '—';
                    return `${periodo(x.anio_escolar)}${x.seccion ? ' · ' + x.seccion : ''}: ${pct} de asistencia (presentes ${x.presentes}, tarde ${x.tardes}, ausencias ${x.ausentes}, justificadas ${x.justificadas}; ${x.justificaciones} justificación(es))`;
                }).join('\n')
                : 'No tenía asistencia registrada.';
            avisar(`${e.egreso_texto || 'Egresado'} · ${fecha(e.egreso_fecha)}\n\n${lineas}`, { titulo: `${e.apellido}, ${e.nombre} · C.I. ${e.cedula}`, icono: 'bx-award' });
        } catch (err) {
            avisar(err.message || 'No se pudo leer el resumen.', { tipo: 'error' });
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('btn-respaldo').addEventListener('click', (e) => descargarRespaldo(e.currentTarget));
        $('form-limpiar').addEventListener('submit', limpiar);
        $('lista-eg').addEventListener('click', (e) => { const b = e.target.closest('.ver-resumen'); if (b) verResumen(b.dataset.id); });
        cargar();
    });
})();

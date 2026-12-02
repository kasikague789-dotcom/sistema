const API_USUARIOS = '/api/usuarios';
const API_SECCIONES = '/api/secciones';
const API_ESTUDIANTE_CURSO = '/api/estudiante-curso';

let listaUsuarios = [];   // usuarios cargados hasta el momento (por bloques)
let listaSecciones = [];
const POR_PAGINA = 100;
let paginaActual = 0;
let totalUsuarios = 0;
let hayMasUsuarios = false;
let pedidoActual = 0;     // descarta respuestas antiguas cuando cambian los filtros
let cargandoMasUsuarios = false;
let observadorUsuarios = null;

// Carga el primer bloque o agrega el siguiente al acercarse al final de la lista.
// El servidor sigue paginando para no descargar miles de usuarios de una sola vez.
async function cargarUsuariosBD(pagina = 1, anexar = false) {
    if (anexar && (cargandoMasUsuarios || !hayMasUsuarios)) return;
    const miPedido = ++pedidoActual;
    if (anexar) {
        cargandoMasUsuarios = true;
        actualizarEstadoCargaUsuarios('Cargando más usuarios…');
    } else {
        paginaActual = 0;
        listaUsuarios = [];
        hayMasUsuarios = false;
        cargandoMasUsuarios = false;
        const tbody = document.getElementById('tabla-usuarios-body');
        if (tbody) tbody.innerHTML = '<tr class="fila-cargando"><td colspan="9">Cargando usuarios…</td></tr>';
        actualizarEstadoCargaUsuarios('Cargando usuarios…');
    }

    const f = (id) => (document.getElementById(id) || {}).value || '';
    const params = new URLSearchParams({ pagina, por_pagina: POR_PAGINA });
    if (f('busqueda').trim()) params.set('buscar', f('busqueda').trim());
    if (f('rol') && f('rol') !== 'todos') params.set('rol', f('rol'));
    if (f('seccion') && f('seccion') !== 'todos') params.set('curso_id', f('seccion'));
    if (f('estado') && f('estado') !== 'todos') params.set('estado', f('estado'));

    try {
        const pedidos = [fetch(`${API_USUARIOS}?${params}`)];
        if (!listaSecciones.length) pedidos.push(fetch(API_SECCIONES));
        const [resUser, resSec] = await Promise.all(pedidos);
        if (!resUser.ok) throw new Error('No se pudo consultar la lista de usuarios.');
        const dataUser = await resUser.json();
        if (miPedido !== pedidoActual) return;
        if (dataUser.estado !== 'exitoso') throw new Error(dataUser.mensaje || 'No se pudo cargar la lista de usuarios.');
        if (resSec) {
            const dataSec = await resSec.json();
            if (dataSec.estado === 'exitoso') { listaSecciones = dataSec.datos || []; llenarSelectSecciones(); }
        }
        if (dataUser.estado === 'exitoso') {
            const bloque = dataUser.datos || [];
            const desde = anexar ? listaUsuarios.length : 0;
            if (anexar) listaUsuarios.push(...bloque);
            else listaUsuarios = bloque;
            paginaActual = Number(dataUser.pagina || pagina);
            totalUsuarios = Number(dataUser.total || 0);
            hayMasUsuarios = paginaActual < Number(dataUser.paginas || 1);
            actualizarEstadisticas(dataUser.stats || {});
            renderTablaUsuarios(bloque, desde, anexar);
            renderPaginacion(dataUser);
        }
    } catch (error) {
        console.error('Error al cargar datos de usuarios:', error);
        if (miPedido === pedidoActual) {
            actualizarEstadoCargaUsuarios('No se pudieron cargar los usuarios. Recargue la página para intentarlo de nuevo.', true);
        }
    } finally {
        if (miPedido === pedidoActual && anexar) cargandoMasUsuarios = false;
    }
}

function cargarSiguienteBloqueUsuarios() {
    if (!hayMasUsuarios || cargandoMasUsuarios) return;
    cargarUsuariosBD(paginaActual + 1, true);
}

function configurarCargaAutomaticaUsuarios() {
    const sentinel = document.getElementById('usuarios-sentinel');
    if (!sentinel) return;
    if ('IntersectionObserver' in window) {
        if (observadorUsuarios) observadorUsuarios.disconnect();
        observadorUsuarios = new IntersectionObserver((entradas) => {
            if (entradas.some(e => e.isIntersecting)) cargarSiguienteBloqueUsuarios();
        }, { root: null, rootMargin: '500px 0px', threshold: 0 });
        observadorUsuarios.observe(sentinel);
    } else {
        // Respaldo para navegadores antiguos.
        window.addEventListener('scroll', () => {
            const cerca = sentinel.getBoundingClientRect().top <= window.innerHeight + 500;
            if (cerca) cargarSiguienteBloqueUsuarios();
        }, { passive: true });
    }
}

function actualizarEstadoCargaUsuarios(texto, error = false) {
    const cont = document.getElementById('paginacion-usuarios');
    if (!cont) return;
    cont.classList.toggle('error', Boolean(error));
    cont.textContent = texto || '';
}

function renderPaginacion(d) {
    const mostrados = listaUsuarios.length;
    const total = Number(d.total || totalUsuarios || 0);
    if (!total) {
        actualizarEstadoCargaUsuarios('No hay usuarios para mostrar.');
        return;
    }
    const texto = hayMasUsuarios
        ? `Mostrando ${mostrados.toLocaleString('es-VE')} de ${total.toLocaleString('es-VE')} usuarios · Desplázate hacia abajo para cargar más.`
        : `${mostrados.toLocaleString('es-VE')} usuario(s) en total.`;
    actualizarEstadoCargaUsuarios(texto);
}

function actualizarEstadisticas(s) {
    const poner = (id, v) => { const el = document.getElementById(id); if (el) el.innerText = (v || 0).toLocaleString('es-VE'); };
    poner('stat-total', s.total);
    poner('stat-directores', s.director);
    poner('stat-profesores', s.profesor);
    poner('stat-estudiantes', s.estudiante);
    poner('stat-activos', s.activos);
    poner('stat-inactivos', s.inactivos);
}

function llenarSelectSecciones() {
    const select = document.getElementById('seccion');
    if (!select) return;

    let options = '<option value="todos">Todas</option>';
    listaSecciones.forEach(s => {
        options += `<option value="${s.id}">${s.nombre} - ${s.seccion}${s.turno ? ' · ' + s.turno : ''}</option>`;
    });
    select.innerHTML = options;
}

function renderTablaUsuarios(usuarios, desde = 0, anexar = false) {
    const tbody = document.getElementById('tabla-usuarios-body');
    if (!tbody) return;

    if (usuarios.length === 0) {
        if (!anexar) tbody.innerHTML = `<tr class="fila-vacia"><td colspan="9">No se encontraron usuarios registrados.</td></tr>`;
        return;
    }

    let html = '';
    usuarios.forEach((u, idx) => {
        const estadoBadge = (u.activo == 1 || u.activo === true)
            ? '<span class="badge-activo">Activo</span>'
            : '<span class="badge-inactivo">Inactivo</span>';

        let seccionTexto;
        if (u.rol === 'estudiante') {
            seccionTexto = u.curso_nombre
                ? `${escapeHTML(u.curso_nombre)} - ${escapeHTML(u.seccion + (u.turno ? ' · ' + u.turno : ''))}`
                : '<span style="color:var(--text-muted);">Sin asignar</span>';
        } else if (u.rol === 'profesor') {
            const cantidad = Number(u.profesor_secciones_count || 0);
            const secciones = String(u.profesor_secciones || '');
            const pendientes = String(u.profesor_pendientes || '');
            const detalle = [
                secciones ? `Con horario: ${secciones}` : '',
                pendientes ? `Pendiente de horario: ${pendientes}` : ''
            ].filter(Boolean).join('\n');
            const etiqueta = cantidad > 1 ? `Múltiples (${cantidad})`
                : cantidad === 1 ? secciones
                : pendientes ? 'Pendiente de horario' : 'Sin asignar';
            seccionTexto = `<span${detalle ? ` title="${escapeHTML(detalle)}"` : ''}>${escapeHTML(etiqueta)}</span>`;
        } else {
            seccionTexto = '<span style="color:var(--text-muted);">—</span>';
        }

        html += `
            <tr>
                <td data-label="#">${desde + idx + 1}</td>
                <td data-label="Nombre"><strong>${escapeHTML(u.nombre)} ${escapeHTML(u.apellido)}</strong>${u.tiene_cuenta ? '' : ' <small style="color:var(--text-muted);">(sin cuenta)</small>'}</td>
                <td data-label="Cédula">V-${escapeHTML(u.cedula)}</td>
                <td data-label="Email">${escapeHTML(u.email) || 'N/A'}</td>
                <td data-label="Rol"><span class="badge-rol ${u.rol}">${escapeHTML(u.rol)}</span></td>
                <td data-label="Sección">${seccionTexto}</td>
                <td data-label="Faltas">${u.rol === 'estudiante' ? (u.faltas || 0) : '—'}</td>
                <td data-label="Estado">${estadoBadge}</td>
                <td data-label="Acciones">
                    <div class="acciones-usuario">
                        <button type="button" onclick="editarUsuario(${u.id})" class="btn-sm btn-primary" title="Editar usuario">Editar</button>
                        <button type="button" onclick="eliminarUsuario(${u.id})" class="btn-sm btn-danger" title="Eliminar usuario">Eliminar</button>
                    </div>
                </td>
            </tr>
        `;
    });

    if (anexar) tbody.insertAdjacentHTML('beforeend', html);
    else tbody.innerHTML = html;
}

// Los filtros se aplican en el servidor; el buscador espera a que se deje de escribir
let esperaFiltro = null;
function aplicarFiltros() {
    clearTimeout(esperaFiltro);
    esperaFiltro = setTimeout(() => cargarUsuariosBD(1), 300);
}

function limpiarFiltros() {
    document.getElementById('form-filtros').reset();
    cargarUsuariosBD(1);
}

function editarUsuario(id) {
    window.location.href = `usuario_form.html?id=${id}`;
}

async function eliminarUsuario(id) {
    const u = listaUsuarios.find(x => x.id === id);
    const nombre = u ? `${u.nombre} ${u.apellido}`.trim() || `cédula ${u.cedula}` : 'este usuario';
    if (!(await confirmar('Si tiene historial de asistencia o justificaciones, solo se desactivará para no perder sus registros.', { titulo: `¿Eliminar a ${nombre}?`, aceptar: 'Eliminar usuario', peligro: true, icono: 'bx-user-x' }))) return;
    try {
        const res = await fetch(`${API_USUARIOS}/${id}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        avisar(data.mensaje || (res.ok ? 'Usuario eliminado.' : 'Intente de nuevo en un momento.'), res.ok
            ? { tipo: 'ok', titulo: data.desactivado ? 'Usuario desactivado' : 'Usuario eliminado' }
            : { tipo: 'error', titulo: 'No se pudo eliminar' });
        if (res.ok) cargarUsuariosBD();
    } catch (err) {
        console.error('Error al eliminar usuario:', err);
        avisar('Revise que el servidor esté encendido e intente de nuevo.', { tipo: 'error', titulo: 'Sin conexión con el servidor' });
    }
}

// ---------- Exportar la lista (con los filtros que estén puestos) ----------
const MAX_PDF_USUARIOS = 3000; // más que eso en PDF serían cientos de páginas: mejor Excel
async function exportarUsuarios(formato, boton) {
    const f = (id) => (document.getElementById(id) || {}).value || '';
    const params = new URLSearchParams();
    if (f('busqueda').trim()) params.set('buscar', f('busqueda').trim());
    if (f('rol') && f('rol') !== 'todos') params.set('rol', f('rol'));
    if (f('seccion') && f('seccion') !== 'todos') params.set('curso_id', f('seccion'));
    if (f('estado') && f('estado') !== 'todos') params.set('estado', f('estado'));
    const texto = boton ? boton.innerHTML : '';
    if (boton) { boton.disabled = true; boton.textContent = 'Preparando…'; }
    try {
        const r = await fetch(`${API_USUARIOS}/exportar?${params}`);
        const d = await r.json();
        if (!r.ok) throw new Error(d.mensaje || 'No se pudo exportar.');
        const lista = d.datos || [];
        if (!lista.length) { avisar('No hay usuarios con esos filtros.', { tipo: 'aviso', titulo: 'Nada para exportar' }); return; }
        if (formato === 'pdf' && lista.length > MAX_PDF_USUARIOS) {
            avisar(`Son ${lista.length.toLocaleString('es-VE')} usuarios: en PDF serían cientos de páginas. Use Excel, o filtre por sección o rol.`, { tipo: 'aviso', titulo: 'Demasiados para PDF' });
            return;
        }
        // Descripción de los filtros para el título
        const sel = (id) => { const s = document.getElementById(id); return s && s.value !== 'todos' ? s.options[s.selectedIndex].text : ''; };
        const filtros = [sel('rol') && `Rol: ${sel('rol')}`, sel('seccion') && `Sección: ${sel('seccion')}`, sel('estado') && `Estado: ${sel('estado')}`,
            f('busqueda').trim() && `Búsqueda: "${f('busqueda').trim()}"`].filter(Boolean).join(' · ') || 'Todos los usuarios';
        const seccionTxt = (u) => {
            if (u.rol === 'profesor') {
                const partes = [];
                if (u.profesor_secciones) partes.push(`Con horario: ${u.profesor_secciones}`);
                if (u.profesor_pendientes) partes.push(`Pendiente: ${u.profesor_pendientes}`);
                return partes.join(' · ');
            }
            return u.curso_nombre ? `${u.curso_nombre} ${u.seccion}${u.turno ? ' · ' + u.turno : ''}` : '';
        };
        const rolTxt = { director: 'Director', profesor: 'Profesor', estudiante: 'Estudiante' };
        const E = window.Exportar;
        const base = E.nombreArchivo(`Usuarios_${filtros === 'Todos los usuarios' ? 'todos' : filtros}_${new Date().toISOString().slice(0, 10)}`).slice(0, 120);

        if (formato === 'excel') {
            E.descargar(E.excel([{
                nombre: 'Usuarios',
                titulo: ['U.E. Instituto Elena de Bueno — Lista de usuarios', `${filtros} · ${lista.length} usuario(s) · ${new Date().toLocaleDateString('es-VE')}`],
                columnas: [{ titulo: 'N°', ancho: 6 }, { titulo: 'Cédula', ancho: 12 }, { titulo: 'Apellidos', ancho: 22 }, { titulo: 'Nombres', ancho: 22 },
                    { titulo: 'Rol', ancho: 12 }, { titulo: 'Sección', ancho: 20 }, { titulo: 'Nivel', ancho: 11 }, { titulo: 'Correo', ancho: 30 },
                    { titulo: 'Teléfono', ancho: 14 }, { titulo: 'Estado', ancho: 10 }, { titulo: 'Tiene cuenta', ancho: 13 }, { titulo: 'Faltas del periodo', ancho: 17 }],
                filas: lista.map((u, i) => [i + 1, u.cedula, u.apellido, u.nombre, rolTxt[u.rol] || u.rol, seccionTxt(u), u.nivel || '', u.email || '',
                    u.telefono || '', u.activo == 1 ? 'Activo' : 'Inactivo', u.tiene_cuenta ? 'Sí' : 'No', u.rol === 'estudiante' ? Number(u.faltas || 0) : ''])
            }]), base + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else {
            const doc = new E.Pdf({ horizontal: true });
            let escudo = null;
            try { escudo = new Uint8Array(await (await fetch('/css/escudo_pdf.jpg')).arrayBuffer()); } catch { /* sin escudo */ }
            doc.pie = `Lista de usuarios · ${filtros} · Generado el ${new Date().toLocaleString('es-VE')}`;
            E.encabezado(doc, { escudo, titulo: 'Lista de usuarios', lineas: [filtros, `${lista.length} usuario(s)`] });
            const ancho = doc.ancho - doc.margen * 2;
            doc.tabla({
                columnas: [{ titulo: 'N°', ancho: 30, alinear: 'centro' }, { titulo: 'Cédula', ancho: 70 }, { titulo: 'Apellidos y nombres', ancho: ancho - 30 - 70 - 70 - 130 - 170 - 60 - 50 },
                    { titulo: 'Rol', ancho: 70 }, { titulo: 'Sección', ancho: 130 }, { titulo: 'Correo', ancho: 170 }, { titulo: 'Estado', ancho: 60 }, { titulo: 'Faltas', ancho: 50, alinear: 'der' }],
                filas: lista.map((u, i) => [i + 1, u.cedula, `${u.apellido}, ${u.nombre}`, rolTxt[u.rol] || u.rol, seccionTxt(u), u.email || '',
                    u.activo == 1 ? 'Activo' : 'Inactivo', u.rol === 'estudiante' ? Number(u.faltas || 0) : '']),
                filaColor: (i) => (lista[i].activo == 1 ? null : [242, 243, 245])
            });
            E.descargar(doc.terminar(), base + '.pdf', 'application/pdf');
        }
    } catch (err) {
        console.error('Error al exportar usuarios:', err);
        avisar(err.message || 'Intente de nuevo.', { tipo: 'error', titulo: 'No se pudo exportar' });
    } finally {
        if (boton) { boton.disabled = false; boton.innerHTML = texto; }
    }
}

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>'"]/g, tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag));
}

document.addEventListener('DOMContentLoaded', function() {
    // Mensaje que manda el formulario al volver (?msg=...)
    const msg = new URLSearchParams(window.location.search).get('msg');
    if (msg) {
        const cont = document.querySelector('.content');
        if (cont) {
            const aviso = document.createElement('div');
            aviso.className = 'alert alert-success';
            aviso.textContent = msg;
            cont.insertBefore(aviso, cont.children[1] || null);
            setTimeout(() => aviso.remove(), 5000);
        }
        history.replaceState(null, '', 'usuarios.html');
    }

    // Reloj en vivo
    const elClock = document.getElementById('live-clock');
    if (elClock) {
        const ahora = new Date();
        elClock.innerText = `${String(ahora.getDate()).padStart(2, '0')}/${String(ahora.getMonth() + 1).padStart(2, '0')}/${ahora.getFullYear()} ${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
    }

    configurarCargaAutomaticaUsuarios();
    cargarUsuariosBD(1);
});
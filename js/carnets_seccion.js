// Director > Carnets QR: carnets de una sección para imprimir o pasar a quienes diseñan el carnet
(function () {
    let datosSeccion = null;
    let observador = null;
    let cargaActual = 0;
    const pausa = () => new Promise(r => setTimeout(r, 0)); // deja respirar al navegador entre bloques

    // Dibuja el QR de una tarjeta y pide su foto (una sola vez). Devuelve la promesa de la foto.
    // Un solo <canvas> fuera de la página para dibujar todos los QR; cada tarjeta muestra una <img>.
    // (Miles de <canvas> en la página hacían que cada repintado fuera más lento: imprimir no terminaba.)
    const lienzo = document.createElement('canvas');
    const VACIO = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
    function prepararTarjeta(i) {
        const c = datosSeccion && datosSeccion.datos[i];
        const im = $(`qr-${i}`);
        if (!c || !im || im.dataset.dibujado === '1') return null;
        im.dataset.dibujado = '1';
        window.CarnetQR.dibujarQR(lienzo, c.qr_texto, 256);
        im.src = lienzo.toDataURL('image/png');
        if (!c.tiene_foto) return null;
        const img = document.createElement('img');
        img.alt = '';
        return window.CarnetQR.cargarFoto(c.estudiante.id, img)
            .then(ok => { const f = $(`foto-${c.estudiante.id}`); if (ok && f) { f.innerHTML = ''; f.appendChild(img); } })
            .catch(() => {});
    }

    // Para imprimir: dibuja los QR que falten por bloques, mostrando el avance en el botón
    async function prepararTodas(boton) {
        const total = datosSeccion.datos.length;
        const texto = boton.innerHTML;
        const fotos = [];
        try {
            for (let i = 0; i < total; i++) {
                const p = prepararTarjeta(i);
                if (p) fotos.push(p);
                if (i % 50 === 49) {
                    boton.textContent = `Preparando QR ${(i + 1).toLocaleString('es-VE')} de ${total.toLocaleString('es-VE')}…`;
                    await pausa();
                }
            }
            boton.textContent = 'Cargando fotos…';
            await Promise.all(fotos);
        } finally {
            boton.innerHTML = texto;
        }
    }
    const $ = (id) => document.getElementById(id);
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));

    async function cargarSecciones() {
        const sel = $('sel-seccion');
        try {
            const r = await fetch('/api/secciones');
            const d = await r.json();
            const activas = (d.datos || []).filter(s => s.activo == 1);
            sel.innerHTML = '<option value="">Elija una sección…</option>' + activas.map(s =>
                `<option value="${s.id}">${esc(s.nombre)} ${esc(s.seccion)}${s.turno ? ' · ' + esc(s.turno) : ''}</option>`).join('');
            const pedida = new URLSearchParams(location.search).get('seccion');
            if (pedida && activas.some(s => String(s.id) === pedida)) { sel.value = pedida; cargarSeccion(pedida); }
        } catch {
            sel.innerHTML = '<option value="">No se pudieron cargar las secciones</option>';
        }
    }

    async function cargarSeccion(id) {
        const grid = $('grid-carnets');
        const miCarga = ++cargaActual;
        ['btn-imprimir', 'btn-zip', 'btn-excel'].forEach(b => { $(b).disabled = true; });
        if (!id) { grid.innerHTML = '<p class="vacio-carnets">Elija una sección para ver sus carnets.</p>'; return; }
        grid.innerHTML = '<p class="vacio-carnets">Cargando carnets…</p>';
        try {
            const r = await fetch(`/api/carnets/seccion/${id}`);
            const d = await r.json();
            if (!r.ok) throw new Error(d.mensaje);
            if (miCarga !== cargaActual) return; // se eligió otra sección mientras cargaba
            datosSeccion = d;
            if (observador) observador.disconnect();
            if (!d.datos.length) { grid.innerHTML = '<p class="vacio-carnets">Esta sección no tiene estudiantes activos. Asígnelos en "Asignar Estudiante".</p>'; return; }
            grid.innerHTML = d.datos.map((c, i) => `
                <article class="tarjeta-carnet">
                    <div class="foto" id="foto-${c.estudiante.id}"><i class='bx bx-user' aria-hidden="true"></i></div>
                    <div style="min-width:0;">
                        <h3>${esc(c.estudiante.apellido)}, ${esc(c.estudiante.nombre)}</h3>
                        <p>C.I. ${esc(c.estudiante.cedula)}</p>
                        <p>${esc(d.curso.nombre)} ${esc(d.curso.seccion)}${d.curso.turno ? ' · ' + esc(d.curso.turno) : ''} · ${esc(c.periodo)}</p>
                        <code>${esc(c.codigo)}</code><br>
                        <a href="usuario_form.html?id=${c.estudiante.id}">Editar foto o carnet</a>
                    </div>
                    <img class="qr" id="qr-${i}" data-i="${i}" data-dibujado="0" src="${VACIO}" alt="Código QR de ${esc(c.estudiante.nombre)} ${esc(c.estudiante.apellido)}">
                </article>`).join('');
            // Cada QR (y su foto) se dibuja cuando la tarjeta se acerca a la pantalla.
            // Antes se dibujaban todos de una vez: con 4.000 estudiantes la página quedaba congelada ~24 s.
            observador = new IntersectionObserver((entradas) => {
                for (const e of entradas) {
                    if (!e.isIntersecting) continue;
                    observador.unobserve(e.target);
                    prepararTarjeta(Number(e.target.dataset.i));
                }
            }, { rootMargin: '800px 0px' });
            grid.querySelectorAll('img.qr[data-i]').forEach(im => observador.observe(im));
            ['btn-imprimir', 'btn-zip', 'btn-excel'].forEach(b => { $(b).disabled = false; });
        } catch (err) {
            grid.innerHTML = `<p class="vacio-carnets">${esc(err.message || 'No se pudieron cargar los carnets.')}</p>`;
        }
    }

    const baseNombre = () => window.Exportar.nombreArchivo(`Carnets_${datosSeccion.curso.nombre}_${datosSeccion.curso.seccion}${datosSeccion.curso.turno ? '_' + datosSeccion.curso.turno : ''}_${datosSeccion.periodo}`);

    async function descargarZip(boton) {
        const archivos = [];
        const total = datosSeccion.datos.length;
        for (const [i, c] of datosSeccion.datos.entries()) {
            if (i % 25 === 0) {
                if (boton) boton.textContent = `Preparando QR ${(i + 1).toLocaleString('es-VE')} de ${total.toLocaleString('es-VE')}…`;
                await pausa();
            }
            const blob = await window.CarnetQR.qrPNG(c.qr_texto, 720);
            archivos.push({
                nombre: window.Exportar.nombreArchivo(`${c.estudiante.apellido}_${c.estudiante.nombre}_${c.estudiante.cedula}`) + '.png',
                datos: new Uint8Array(await blob.arrayBuffer())
            });
        }
        window.Exportar.descargar(window.Exportar.zip(archivos), baseNombre() + '_QR.zip', 'application/zip');
    }

    function descargarExcel() {
        const d = datosSeccion;
        window.Exportar.descargar(window.Exportar.excel([{
            nombre: 'Carnets',
            titulo: ['U.E. Instituto Elena de Bueno — Datos para carnets', `${d.curso.nombre} ${d.curso.seccion}${d.curso.turno ? ' · ' + d.curso.turno : ''} · Periodo ${d.periodo}`],
            columnas: [
                { titulo: 'N°', ancho: 5 }, { titulo: 'Apellidos', ancho: 22 }, { titulo: 'Nombres', ancho: 22 }, { titulo: 'Cédula', ancho: 12 },
                { titulo: 'Sección', ancho: 14 }, { titulo: 'Turno', ancho: 9 }, { titulo: 'Periodo', ancho: 11 }, { titulo: 'Código', ancho: 22 },
                { titulo: 'Archivo QR (.zip)', ancho: 36 }, { titulo: 'Texto del QR', ancho: 60 }
            ],
            filas: d.datos.map((c, i) => [i + 1, c.estudiante.apellido, c.estudiante.nombre, c.estudiante.cedula, `${d.curso.nombre} ${d.curso.seccion}`,
                d.curso.turno || '', c.periodo, c.codigo,
                window.Exportar.nombreArchivo(`${c.estudiante.apellido}_${c.estudiante.nombre}_${c.estudiante.cedula}`) + '.png', c.qr_texto])
        }]), baseNombre() + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }

    document.addEventListener('DOMContentLoaded', () => {
        cargarSecciones();
        $('sel-seccion').addEventListener('change', (e) => cargarSeccion(e.target.value));
        $('btn-imprimir').addEventListener('click', async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try { await prepararTodas(b); window.print(); } finally { b.disabled = false; }
        });
        $('btn-zip').addEventListener('click', async (e) => {
            const b = e.currentTarget; const texto = b.innerHTML; b.disabled = true;
            try { await descargarZip(b); } finally { b.disabled = false; b.innerHTML = texto; }
        });
        $('btn-excel').addEventListener('click', descargarExcel);
    });
})();

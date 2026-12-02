(function () {
    'use strict';
    let carnetActual = null;
    const $ = (id) => document.getElementById(id);

    async function cargarMiQR() {
        try {
            const respuesta = await fetch('/api/carnets/mio', { headers: { 'Accept': 'application/json' } });
            const resultado = await respuesta.json().catch(() => ({}));
            if (!respuesta.ok || resultado.estado !== 'exitoso' || !resultado.datos) {
                throw new Error(resultado.mensaje || 'No se pudo consultar el carnet.');
            }
            carnetActual = resultado.datos;
            window.CarnetQR.dibujarQR($('mi-qr-canvas'), carnetActual.qr_texto || carnetActual.codigo, 420);
            $('mi-qr-codigo').textContent = carnetActual.codigo;
            $('mi-qr-nombre').textContent = `${carnetActual.estudiante.nombre} ${carnetActual.estudiante.apellido}`;
            $('mi-qr-nombre-print').textContent = `${carnetActual.estudiante.nombre} ${carnetActual.estudiante.apellido}`;
            const curso = carnetActual.curso;
            const textoCurso = curso
                ? `${curso.nombre} ${curso.seccion ? `· Sección ${curso.seccion}` : ''}${curso.turno ? ` · ${curso.turno}` : ''}`
                : 'Todavía no tienes una sección asignada.';
            $('mi-qr-curso').textContent = textoCurso;
            $('mi-qr-curso-print').textContent = textoCurso;
            $('mi-qr-periodo').textContent = `Periodo académico: ${carnetActual.periodo}`;
            $('btn-descargar-qr').disabled = false;
            $('btn-imprimir-qr').disabled = false;
            $('mi-qr-error').textContent = '';
        } catch (error) {
            $('mi-qr-nombre').textContent = 'No se pudo cargar tu código QR';
            $('mi-qr-error').textContent = error.message || 'Comprueba tu conexión e intenta recargar la página.';
            $('mi-qr-codigo').textContent = '';
        }
    }

    function nombreArchivo() {
        const e = carnetActual && carnetActual.estudiante;
        const base = e ? `${e.apellido}_${e.nombre}_${e.cedula}` : 'carnet_estudiante';
        return `QR_${base}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
    }

    async function descargarQR() {
        if (!carnetActual) return;
        try {
            const blob = await window.CarnetQR.qrPNG(carnetActual.qr_texto || carnetActual.codigo, 900);
            const url = URL.createObjectURL(blob);
            const enlace = document.createElement('a');
            enlace.href = url;
            enlace.download = `${nombreArchivo()}.png`;
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            $('mi-qr-error').textContent = 'No se pudo generar la imagen. Recarga la página e intenta de nuevo.';
        }
    }

    function imprimirQR() {
        if (!carnetActual) return;
        // Se usa la vista imprimible de esta misma página para no abrir ventanas emergentes.
        window.print();
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('btn-descargar-qr').addEventListener('click', descargarQR);
        $('btn-imprimir-qr').addEventListener('click', imprimirQR);
        if (!window.CarnetQR || typeof window.CarnetQR.dibujarQR !== 'function') {
            $('mi-qr-error').textContent = 'No se pudo iniciar el generador QR. Recarga la página.';
            return;
        }
        cargarMiQR();
    });
})();

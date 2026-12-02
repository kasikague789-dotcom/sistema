// Director > Egresados: estudiantes que egresaron en un cierre de periodo.
// Su cuenta queda inactiva y su historial se conserva. Pasados N años (Configuración >
// "Guardar el historial de los egresados") el director puede LIMPIAR su historial detallado:
//   - Se borran: asistencia día por día, justificaciones y sus constancias, escaneos del carnet,
//     carnets, foto y notificaciones.
//   - Se conserva: nombre, cédula, correo, fecha y tipo de egreso, sus secciones de cada año
//     y un resumen por año escolar (presentes, tarde, ausencias, justificadas) en resumen_egresados.
// Nunca se hace solo: pide respaldo (Excel), contraseña, clave de seguridad y escribir LIMPIAR.
//   GET  /api/egresados              lista y cuántos se pueden limpiar
//   GET  /api/egresados/respaldo     datos de los que se van a limpiar (para el Excel de respaldo)
//   GET  /api/egresados/:id/resumen  lo que quedó guardado de un egresado ya limpiado
//   POST /api/egresados/limpiar
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { leerConfig } = require('../lib/util');
const { verificarIdentidad } = require('../lib/identidad');
const { respaldarJSON } = require('../lib/migraciones');

const ANIO_ESCOLAR = (col) => `IF(MONTH(${col}) >= 9, YEAR(${col}), YEAR(${col}) - 1)`; // el año escolar empieza en septiembre
const MAX_DETALLE = 200000; // filas de asistencia día por día en el Excel de respaldo (más que eso no abre bien)
const BLOQUE = 1000;
const CARPETA_ARCHIVOS = path.resolve(__dirname, '..', 'uploads', 'justificaciones');

const SUMAS = `SUM(a.estado = 'presente') AS presentes, SUM(a.estado = 'tarde') AS tardes,
    SUM(a.estado = 'ausente') AS ausentes, SUM(a.estado IN ('justificada', 'justificado')) AS justificadas`;

// Egresados cuyo historial ya se puede limpiar (y que todavía no se limpió)
async function idsLimpiables(conn, anios) {
    const [f] = await conn.query(`
        SELECT id FROM usuarios
        WHERE rol = 'estudiante' AND activo = 0 AND egreso_fecha IS NOT NULL AND datos_limpiados IS NULL
          AND egreso_fecha <= DATE_SUB(NOW(), INTERVAL ? YEAR)
        ORDER BY id`, [anios]);
    return f.map(r => r.id);
}

async function enBloques(lista, fn) {
    for (let i = 0; i < lista.length; i += BLOQUE) await fn(lista.slice(i, i + BLOQUE));
}

// Resumen por estudiante, año escolar y sección (lo que se conserva al limpiar)
async function armarResumen(conn, ids) {
    const filas = [];
    await enBloques(ids, async (b) => {
        const [asis] = await conn.query(`
            SELECT a.usuario_id, ${ANIO_ESCOLAR('a.fecha')} AS anio, a.curso_id,
                   COALESCE(CONCAT(c.nombre, ' ', c.seccion, IF(c.turno IS NULL OR c.turno = '', '', CONCAT(' · ', c.turno))), '') AS seccion, ${SUMAS}
            FROM asistencia a LEFT JOIN cursos c ON c.id = a.curso_id
            WHERE a.usuario_id IN (?) GROUP BY a.usuario_id, anio, a.curso_id, seccion`, [b]);
        const [jus] = await conn.query(`
            SELECT usuario_id, ${ANIO_ESCOLAR('fecha_inicio')} AS anio, COUNT(*) AS n
            FROM justificaciones WHERE usuario_id IN (?) GROUP BY usuario_id, anio`, [b]);
        const porAnio = new Map(jus.map(j => [`${j.usuario_id}|${j.anio}`, Number(j.n)]));
        for (const a of asis) {
            const k = `${a.usuario_id}|${a.anio}`;
            filas.push({ usuario_id: a.usuario_id, anio: Number(a.anio), seccion: a.seccion, presentes: Number(a.presentes || 0), tardes: Number(a.tardes || 0),
                ausentes: Number(a.ausentes || 0), justificadas: Number(a.justificadas || 0), justificaciones: porAnio.get(k) || 0 });
            porAnio.delete(k); // las justificaciones del año se cuentan una sola vez
        }
        for (const [k, n] of porAnio) { // años con justificaciones pero sin asistencia
            const [usuario_id, anio] = k.split('|').map(Number);
            filas.push({ usuario_id, anio, seccion: '', presentes: 0, tardes: 0, ausentes: 0, justificadas: 0, justificaciones: n });
        }
    });
    return filas;
}

router.get('/', async (req, res) => {
    try {
        const config = await leerConfig(db);
        const anios = config.anios_conservar_egresados;
        const [egresados] = await db.query(`
            SELECT u.id, u.cedula, u.nombre, u.apellido, u.email, u.egreso_fecha, u.egreso_texto, u.datos_limpiados,
                   COALESCE(a.n, 0) AS asistencias, COALESCE(j.n, 0) AS justificaciones,
                   DATE_ADD(u.egreso_fecha, INTERVAL ? YEAR) AS limpiable_desde,
                   (u.datos_limpiados IS NULL AND u.egreso_fecha <= DATE_SUB(NOW(), INTERVAL ? YEAR)) AS limpiable
            FROM usuarios u
            LEFT JOIN (SELECT a.usuario_id, COUNT(*) AS n FROM asistencia a JOIN usuarios x ON x.id = a.usuario_id AND x.egreso_fecha IS NOT NULL GROUP BY a.usuario_id) a ON a.usuario_id = u.id
            LEFT JOIN (SELECT j.usuario_id, COUNT(*) AS n FROM justificaciones j JOIN usuarios x ON x.id = j.usuario_id AND x.egreso_fecha IS NOT NULL GROUP BY j.usuario_id) j ON j.usuario_id = u.id
            WHERE u.rol = 'estudiante' AND u.activo = 0 AND u.egreso_fecha IS NOT NULL
            ORDER BY u.egreso_fecha DESC, u.apellido, u.nombre`, [anios, anios]);
        const limpiables = egresados.filter(e => Number(e.limpiable) === 1);
        res.json({
            estado: 'exitoso', anios_conservar: anios, tecnico_medio: config.tecnico_medio_activo,
            egresados: egresados.map(e => ({ ...e, asistencias: Number(e.asistencias), justificaciones: Number(e.justificaciones), limpiable: Number(e.limpiable) === 1 })),
            limpiables: { estudiantes: limpiables.length, asistencias: limpiables.reduce((t, e) => t + Number(e.asistencias), 0), justificaciones: limpiables.reduce((t, e) => t + Number(e.justificaciones), 0) }
        });
    } catch (err) {
        console.error('Error al listar egresados:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo leer la lista de egresados.' });
    }
});

router.get('/respaldo', async (req, res) => {
    try {
        const anios = (await leerConfig(db)).anios_conservar_egresados;
        const ids = await idsLimpiables(db, anios);
        if (!ids.length) return res.json({ estado: 'exitoso', estudiantes: [], resumen: [], justificaciones: [], detalle: [], detalle_omitido: false });
        const estudiantes = [], justificaciones = [], detalle = [];
        let filasDetalle = 0;
        await enBloques(ids, async (b) => {
            const [[k]] = await db.query('SELECT COUNT(*) AS n FROM asistencia WHERE usuario_id IN (?)', [b]);
            filasDetalle += Number(k.n);
        });
        const conDetalle = filasDetalle <= MAX_DETALLE;
        await enBloques(ids, async (b) => {
            const [e] = await db.query('SELECT id, cedula, nombre, apellido, email, telefono, egreso_fecha, egreso_texto FROM usuarios WHERE id IN (?) ORDER BY apellido, nombre', [b]);
            estudiantes.push(...e);
            const [j] = await db.query(`SELECT usuario_id, fecha_inicio, fecha_fin, tipo_justificacion, materia, estado, descripcion, archivo_nombre
                FROM justificaciones WHERE usuario_id IN (?) ORDER BY usuario_id, fecha_inicio`, [b]);
            justificaciones.push(...j);
            if (conDetalle) {
                const [d] = await db.query(`
                    SELECT a.usuario_id, a.fecha, COALESCE(CONCAT(c.nombre, ' ', c.seccion), '') AS seccion, a.materia, a.hora_entrada, a.estado, a.observaciones
                    FROM asistencia a LEFT JOIN cursos c ON c.id = a.curso_id WHERE a.usuario_id IN (?) ORDER BY a.usuario_id, a.fecha`, [b]);
                detalle.push(...d);
            }
        });
        const resumen = await armarResumen(db, ids);
        res.json({ estado: 'exitoso', estudiantes, resumen, justificaciones, detalle, detalle_omitido: !conDetalle, filas_detalle: filasDetalle, maximo_detalle: MAX_DETALLE });
    } catch (err) {
        console.error('Error al armar el respaldo de egresados:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo armar el respaldo.' });
    }
});

router.get('/:id/resumen', async (req, res) => {
    try {
        const [[u]] = await db.query("SELECT id, cedula, nombre, apellido, egreso_fecha, egreso_texto, datos_limpiados FROM usuarios WHERE id = ? AND rol = 'estudiante'", [req.params.id]);
        if (!u) return res.status(404).json({ estado: 'error', mensaje: 'Estudiante no encontrado.' });
        const [filas] = await db.query('SELECT anio_escolar, seccion, presentes, tardes, ausentes, justificadas, justificaciones FROM resumen_egresados WHERE usuario_id = ? ORDER BY anio_escolar, seccion', [u.id]);
        res.json({ estado: 'exitoso', estudiante: u, resumen: filas });
    } catch (err) {
        console.error('Error al leer el resumen del egresado:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo leer el resumen.' });
    }
});

router.post('/limpiar', async (req, res) => {
    const { confirmacion, cantidad } = req.body || {};
    if (String(confirmacion || '').trim().toUpperCase() !== 'LIMPIAR') {
        return res.status(400).json({ estado: 'error', mensaje: 'Escriba la palabra LIMPIAR para confirmar.' });
    }
    if (!(await verificarIdentidad(req, res))) return;

    const anios = (await leerConfig(db)).anios_conservar_egresados;
    const conn = await db.getConnection();
    let archivos = [];
    try {
        await conn.beginTransaction();
        const ids = await idsLimpiables(conn, anios);
        if (!ids.length) { await conn.rollback(); return res.status(400).json({ estado: 'error', mensaje: 'No hay egresados para limpiar.' }); }
        // Lo que vio el director en pantalla (y respaldó) debe ser lo mismo que se limpia
        if (cantidad !== undefined && Number(cantidad) !== ids.length) {
            await conn.rollback();
            return res.status(409).json({ estado: 'error', mensaje: 'La lista de egresados cambió. Recargue la página, descargue el respaldo otra vez y vuelva a intentar.' });
        }
        try { await respaldarJSON(db, 'Antes de limpiar egresados'); } catch { /* en la nube el disco puede no guardar: el Excel y la transacción protegen */ }

        const resumen = await armarResumen(conn, ids);
        for (let i = 0; i < resumen.length; i += BLOQUE) {
            await conn.query('INSERT INTO resumen_egresados (usuario_id, anio_escolar, seccion, presentes, tardes, ausentes, justificadas, justificaciones) VALUES ?',
                [resumen.slice(i, i + BLOQUE).map(r => [r.usuario_id, r.anio, String(r.seccion).slice(0, 80), r.presentes, r.tardes, r.ausentes, r.justificadas, r.justificaciones])]);
        }
        const borrados = { asistencias: 0, justificaciones: 0, escaneos: 0 };
        await enBloques(ids, async (b) => {
            const [docs] = await conn.query("SELECT documento_url FROM justificaciones WHERE usuario_id IN (?) AND documento_url IS NOT NULL AND documento_url <> ''", [b]);
            archivos.push(...docs.map(d => d.documento_url));
            borrados.escaneos += (await conn.query('DELETE FROM escaneos WHERE estudiante_id IN (?)', [b]))[0].affectedRows;
            borrados.asistencias += (await conn.query('DELETE FROM asistencia WHERE usuario_id IN (?)', [b]))[0].affectedRows;
            borrados.justificaciones += (await conn.query('DELETE FROM justificaciones WHERE usuario_id IN (?)', [b]))[0].affectedRows;
            await conn.query('DELETE FROM carnets WHERE estudiante_id IN (?)', [b]);
            await conn.query('DELETE FROM fotos_usuario WHERE usuario_id IN (?)', [b]);
            await conn.query('DELETE FROM notificaciones WHERE usuario_id IN (?)', [b]);
            await conn.query('UPDATE usuarios SET datos_limpiados = NOW() WHERE id IN (?)', [b]);
        });
        await conn.commit();

        // Constancias en disco: solo después de confirmar (si algo falla antes, no se pierde nada)
        let archivosBorrados = 0;
        for (const url of archivos) {
            const ruta = path.resolve(__dirname, '..', url);
            if (!ruta.startsWith(CARPETA_ARCHIVOS + path.sep)) continue;
            try { fs.unlinkSync(ruta); archivosBorrados++; } catch { /* ya no estaba */ }
        }
        res.json({
            estado: 'exitoso', estudiantes: ids.length, ...borrados, constancias: archivosBorrados,
            mensaje: `Listo. Se limpió el historial de ${ids.length} egresado(s): ${borrados.asistencias} registros de asistencia y ${borrados.justificaciones} justificación(es). Su resumen por año quedó guardado.`
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        console.error('Error al limpiar egresados:', err);
        res.status(500).json({ estado: 'error', mensaje: `No se hizo ningún cambio. ${err.message || ''}`.trim() });
    } finally {
        conn.release();
    }
});

module.exports = router;

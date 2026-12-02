// Reportes generales del director: asistencia de toda la escuela (o de una sección) en un rango de fechas.
//   GET /api/reportes/asistencia?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&curso_id=ID
// % de asistencia = (presente + tarde + justificada) / registros (igual que en el resto del sistema).
const express = require('express');
const router = express.Router();
const db = require('../db');
const { esFechaValida, hoyLocal, leerConfig } = require('../lib/util');
const { anioEscolarActual, textoPeriodo } = require('../lib/periodo');

const MAX_ESTUDIANTES = 5000; // tope de filas de estudiantes cuando se piden todas las secciones

const pct = (a, r) => (r > 0 ? Math.round((a / r) * 1000) / 10 : null);
const conteos = (f) => {
    const presentes = Number(f.presentes || 0), tardes = Number(f.tardes || 0), ausentes = Number(f.ausentes || 0), justificadas = Number(f.justificadas || 0);
    const registros = presentes + tardes + ausentes + justificadas;
    return { presentes, tardes, ausentes, justificadas, registros, porcentaje: pct(presentes + tardes + justificadas, registros) };
};
const SUMAS = `
    SUM(a.estado = 'presente') AS presentes, SUM(a.estado = 'tarde') AS tardes,
    SUM(a.estado = 'ausente') AS ausentes, SUM(a.estado IN ('justificada', 'justificado')) AS justificadas`;

router.get('/asistencia', async (req, res) => {
    try {
        const anio = await anioEscolarActual(db);
        const hasta = esFechaValida(req.query.hasta) ? req.query.hasta : hoyLocal();
        // Por defecto, el periodo actual. Entre el cierre (julio) y septiembre el periodo nuevo aún no empezó:
        // entonces se muestra el que acaba de terminar.
        let desde = esFechaValida(req.query.desde) ? req.query.desde : `${anio}-09-01`;
        if (!esFechaValida(req.query.desde) && desde > hasta) desde = `${anio - 1}-09-01`;
        if (hasta < desde) return res.status(400).json({ estado: 'error', mensaje: 'La fecha "hasta" no puede ser antes de "desde".' });
        const cursoId = Number(req.query.curso_id) || 0;
        const minimo = (await leerConfig(db)).porcentaje_asistencia_minimo;

        // Cada asistencia guarda la sección donde se registró: el reporte usa ESA sección, no la de hoy.
        // Así un reporte de un periodo pasado sale completo aunque los estudiantes ya hayan pasado
        // de año o egresado (egresados = cuenta inactiva; igual aparecen, marcados).
        // Si el rango toca el periodo actual, también salen los inscritos de hoy que aún no tienen registros.
        const incluyeHoy = hasta >= `${anio}-09-01`;

        // 1) Asistencia por estudiante y sección
        const [porEst] = await db.query(`
            SELECT a.usuario_id, a.curso_id, ${SUMAS} FROM asistencia a JOIN usuarios u ON u.id = a.usuario_id AND u.rol = 'estudiante'
            WHERE a.fecha BETWEEN ? AND ? ${cursoId ? 'AND a.curso_id = ?' : ''} GROUP BY a.usuario_id, a.curso_id`,
            cursoId ? [desde, hasta, cursoId] : [desde, hasta]);
        const pares = new Map(porEst.map(f => [`${f.usuario_id}|${f.curso_id}`, { usuario_id: Number(f.usuario_id), curso_id: Number(f.curso_id), k: conteos(f) }]));
        if (incluyeHoy) {
            const [inscritos] = await db.query(`
                SELECT ec.estudiante_id, ec.curso_id FROM estudiante_curso ec JOIN usuarios u ON u.id = ec.estudiante_id
                WHERE ec.activo = 1 AND u.activo = 1 AND u.rol = 'estudiante' ${cursoId ? 'AND ec.curso_id = ?' : ''}`, cursoId ? [cursoId] : []);
            for (const i of inscritos) {
                const llave = `${i.estudiante_id}|${i.curso_id}`;
                if (!pares.has(llave)) pares.set(llave, { usuario_id: Number(i.estudiante_id), curso_id: Number(i.curso_id), k: conteos({}) });
            }
        }

        // 2) Secciones: las activas (si el rango toca hoy) y todas las que tengan asistencia en esas fechas
        const idsConDatos = [...new Set([...pares.values()].map(p => p.curso_id))];
        const [cursos] = await db.query(`
            SELECT c.id, c.nombre, c.seccion, c.turno, c.nivel FROM cursos c
            WHERE ${cursoId ? 'c.id = ?' : `(${incluyeHoy ? 'c.activo = 1 OR ' : ''}c.id IN (?))`}
            ORDER BY FIELD(c.nivel, 'Primaria', 'Media', 'Téc. Medio'), c.id`, cursoId ? [cursoId] : [idsConDatos.length ? idsConDatos : [0]]);
        if (cursoId && !cursos.length) return res.status(404).json({ estado: 'error', mensaje: 'Sección no encontrada.' });
        const nombreCurso = new Map(cursos.map(c => [c.id, `${c.nombre} ${c.seccion}${c.turno ? ' · ' + c.turno : ''}`]));

        // 3) Datos de las personas (también inactivas / egresadas)
        const idsEst = [...new Set([...pares.values()].map(p => p.usuario_id))];
        const personas = new Map();
        for (let i = 0; i < idsEst.length; i += 5000) {
            const [u] = await db.query('SELECT id, cedula, nombre, apellido, activo, egreso_texto FROM usuarios WHERE id IN (?)', [idsEst.slice(i, i + 5000)]);
            u.forEach(x => personas.set(Number(x.id), x));
        }

        const porSeccion = new Map(); // curso_id → { conteos sumados, estudiantes, bajo }
        let estudiantes = [];
        for (const p of pares.values()) {
            const u = personas.get(p.usuario_id);
            if (!u) continue;
            const bajo = p.k.porcentaje !== null && p.k.porcentaje < minimo;
            const s = porSeccion.get(p.curso_id) || { presentes: 0, tardes: 0, ausentes: 0, justificadas: 0, estudiantes: 0, bajo: 0 };
            s.presentes += p.k.presentes; s.tardes += p.k.tardes; s.ausentes += p.k.ausentes; s.justificadas += p.k.justificadas;
            s.estudiantes++; if (bajo) s.bajo++;
            porSeccion.set(p.curso_id, s);
            estudiantes.push({
                id: u.id, cedula: u.cedula, nombre: u.nombre, apellido: u.apellido, curso_id: p.curso_id, seccion: nombreCurso.get(p.curso_id) || '',
                ...p.k, bajo_minimo: bajo,
                condicion: Number(u.activo) === 1 ? '' : (u.egreso_texto ? 'Egresado' : 'Inactivo')
            });
        }
        estudiantes.sort((a, b) => String(a.apellido).localeCompare(String(b.apellido), 'es') || String(a.nombre).localeCompare(String(b.nombre), 'es'));

        const secciones = cursos.map(c => {
            const s = porSeccion.get(c.id) || {};
            return { curso_id: c.id, seccion: nombreCurso.get(c.id), nivel: c.nivel, estudiantes: s.estudiantes || 0, ...conteos(s), bajo_minimo: s.bajo || 0 };
        });
        const total = conteos(secciones.reduce((t, s) => ({
            presentes: t.presentes + s.presentes, tardes: t.tardes + s.tardes, ausentes: t.ausentes + s.ausentes, justificadas: t.justificadas + s.justificadas
        }), { presentes: 0, tardes: 0, ausentes: 0, justificadas: 0 }));
        total.estudiantes = new Set(estudiantes.map(e => e.id)).size; // uno que cambió de sección cuenta una vez
        total.bajo_minimo = estudiantes.filter(e => e.bajo_minimo).length;

        // Con todas las secciones solo se listan los que están por debajo del mínimo (si no, podrían ser miles)
        let soloBajoMinimo = false, recortado = false;
        if (!cursoId) {
            soloBajoMinimo = true;
            estudiantes = estudiantes.filter(e => e.bajo_minimo).sort((a, b) => a.porcentaje - b.porcentaje);
            if (estudiantes.length > MAX_ESTUDIANTES) { estudiantes = estudiantes.slice(0, MAX_ESTUDIANTES); recortado = true; }
        }

        res.json({
            estado: 'exitoso', desde, hasta, periodo: textoPeriodo(anio), minimo,
            seccion: cursoId ? nombreCurso.get(cursoId) : null,
            total, secciones, estudiantes, solo_bajo_minimo: soloBajoMinimo, recortado, maximo: MAX_ESTUDIANTES
        });
    } catch (err) {
        console.error('Error en el reporte de asistencia:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo armar el reporte.' });
    }
});

module.exports = router;

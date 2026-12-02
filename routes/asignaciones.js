const express = require('express');
const router = express.Router();
const db = require('../db');
const { anioEscolarActual } = require('../lib/periodo');
const { reglaPrimaria, esPrimaria } = require('../lib/primaria');


router.get('/', async (req, res) => {
    try {
        const query = `
            SELECT 
                pc.id,
                pc.profesor_id,
                CONCAT(u.nombre, ' ', u.apellido) AS profesor_nombre,
                pc.curso_id,
                c.nombre AS curso_nombre,
                c.seccion,
                c.turno,
                pc.materia,
                pc.anio_academico,
                u.activo AS profesor_activo,
                c.activo AS curso_activo,
                EXISTS (SELECT 1 FROM horarios_clase h WHERE h.profesor_id = pc.profesor_id AND h.curso_id = pc.curso_id AND h.activo = 1 AND TRIM(COALESCE(h.materia, '')) = TRIM(COALESCE(pc.materia, ''))) AS tiene_horario
            FROM profesor_curso pc
            INNER JOIN usuarios u ON pc.profesor_id = u.id
            INNER JOIN cursos c ON pc.curso_id = c.id
            WHERE pc.activo = 1
            ORDER BY pc.id DESC
        `;
        const [results] = await db.query(query);
        res.json({ estado: 'exitoso', datos: results });
    } catch (err) {
        console.error('Error al consultar profesor_curso:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al consultar la base de datos' });
    }
});


router.post('/', async (req, res) => {
    const { profesor_id, curso_id, anio_academico } = req.body;
    let { materia } = req.body;

    if (!profesor_id || !curso_id) {
        return res.status(400).json({ estado: 'error', mensaje: 'Todos los campos son obligatorios' });
    }

    const anioValido = anio_academico || await anioEscolarActual(db);

    try {
        const [prof] = await db.query("SELECT id FROM usuarios WHERE id = ? AND rol = 'profesor' AND activo = 1", [profesor_id]);
        if (prof.length === 0) {
            return res.status(400).json({ estado: 'error', mensaje: 'La persona seleccionada no es un profesor activo.' });
        }
        const [cur] = await db.query('SELECT id, nombre, seccion, nivel FROM cursos WHERE id = ? AND activo = 1', [curso_id]);
        if (cur.length === 0) {
            return res.status(400).json({ estado: 'error', mensaje: 'La sección no existe o está inactiva.' });
        }
        // Primaria: un solo docente de aula por sección, que da todas las materias
        const datos = { profesor_id, materia };
        const errorPrimaria = await reglaPrimaria(db, cur[0], datos);
        if (errorPrimaria) return res.status(400).json({ estado: 'error', mensaje: errorPrimaria });
        materia = datos.materia;
        if (!materia || !String(materia).trim()) {
            return res.status(400).json({ estado: 'error', mensaje: 'Todos los campos son obligatorios' });
        }

        // Validar si ya existe la asignación exacta
        const checkQuery = `
            SELECT id FROM profesor_curso 
            WHERE profesor_id = ? AND curso_id = ? AND LOWER(materia) = LOWER(?) AND anio_academico = ? AND activo = 1
        `;
        const [exist] = await db.query(checkQuery, [profesor_id, curso_id, materia, anioValido]);

        if (exist.length > 0) {
            return res.status(400).json({
                estado: 'error',
                mensaje: esPrimaria(cur[0]) ? 'Este profesor ya es el docente de aula de esa sección.' : 'Este profesor ya imparte esta materia en la sección seleccionada'
            });
        }

        const insertQuery = `
            INSERT INTO profesor_curso (profesor_id, curso_id, materia, anio_academico, activo)
            VALUES (?, ?, ?, ?, 1)
        `;
        const [result] = await db.query(insertQuery, [profesor_id, curso_id, String(materia).trim(), anioValido]);

        res.json({ estado: 'exitoso', mensaje: 'Profesor asignado correctamente', id: result.insertId });
    } catch (err) {
        console.error('Error al insertar en profesor_curso:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al registrar la asignación' });
    }
});


router.delete('/:id', async (req, res) => {
    const { id } = req.params;
    let conn;
    try {
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [pc] = await conn.query('SELECT profesor_id, curso_id, materia FROM profesor_curso WHERE id = ? FOR UPDATE', [id]);
        if (pc.length === 0) {
            await conn.rollback();
            return res.status(404).json({ estado: 'error', mensaje: 'Asignación no encontrada' });
        }
        // Al quitar la asignación, se desactivan sus bloques en la misma transacción.
        await conn.query(
            `UPDATE horarios_clase SET activo = 0 WHERE profesor_id = ? AND curso_id = ? AND TRIM(COALESCE(materia, '')) = TRIM(COALESCE(?, ''))`,
            [pc[0].profesor_id, pc[0].curso_id, pc[0].materia]
        );
        await conn.query('DELETE FROM profesor_curso WHERE id = ?', [id]);
        await conn.commit();
        res.json({ estado: 'exitoso', mensaje: 'Asignación eliminada. Sus bloques de horario también se quitaron.' });
    } catch (err) {
        if (conn) await conn.rollback().catch(() => {});
        console.error('Error al eliminar asignación:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al eliminar registro de la base de datos' });
    } finally {
        if (conn) conn.release();
    }
});

module.exports = router;
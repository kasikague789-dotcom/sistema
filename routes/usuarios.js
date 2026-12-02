const express = require('express');
const router = express.Router();
const db = require('../db');
const { anioEscolarActual } = require('../lib/periodo');
const bcrypt = require('../lib/bcrypt_hilos');
const { ROLES, normalizarCedula, esEmailValido, buscarGroserias, errorDuplicado } = require('../lib/util');
const { notificar } = require('../lib/notificar');

// Faltas del periodo escolar actual (no se suman las de años anteriores)
const inicioPeriodo = async () => `${await anioEscolarActual(db)}-09-01`;

// En Usuarios, las secciones de un profesor se calculan desde sus horarios reales.
// Las asignaciones sin bloque horario se entregan por separado para no confundirlas
// con clases impartidas ni mostrar un guion cuando sí tiene horario.
const JOIN_SECCIONES_PROFESORES = `
    LEFT JOIN (
        SELECT h.profesor_id,
               COUNT(DISTINCT c.id) AS profesor_secciones_count,
               GROUP_CONCAT(DISTINCT CONCAT(c.nombre, ' - ', c.seccion)
                   ORDER BY c.nombre, c.seccion SEPARATOR ' · ') AS profesor_secciones
        FROM horarios_clase h
        INNER JOIN cursos c ON c.id = h.curso_id AND c.activo = 1
        WHERE h.activo = 1
        GROUP BY h.profesor_id
    ) hp ON hp.profesor_id = u.id
    LEFT JOIN (
        SELECT pc.profesor_id,
               COUNT(*) AS profesor_pendientes_count,
               GROUP_CONCAT(DISTINCT CONCAT(pc.materia, ' · ', c.nombre, ' - ', c.seccion)
                   ORDER BY c.nombre, c.seccion, pc.materia SEPARATOR ' | ') AS profesor_pendientes
        FROM profesor_curso pc
        INNER JOIN usuarios up ON up.id = pc.profesor_id AND up.rol = 'profesor' AND up.activo = 1
        INNER JOIN cursos c ON c.id = pc.curso_id AND c.activo = 1
        WHERE pc.activo = 1 AND NOT EXISTS (
            SELECT 1 FROM horarios_clase h
            WHERE h.profesor_id = pc.profesor_id AND h.curso_id = pc.curso_id AND h.activo = 1
              AND TRIM(COALESCE(h.materia, '')) = TRIM(COALESCE(pc.materia, ''))
        )
        GROUP BY pc.profesor_id
    ) pp ON pp.profesor_id = u.id
`;

const SELECT_USUARIOS = `
    SELECT
        u.id, u.cedula, u.nombre, u.apellido, u.email, u.telefono, u.rol, u.activo,
        (u.password IS NOT NULL) AS tiene_cuenta,
        (SELECT COUNT(*) FROM asistencia a WHERE a.usuario_id = u.id AND a.estado = 'ausente' AND a.fecha >= ?) AS faltas,
        c.id AS curso_id, c.nombre AS curso_nombre, c.seccion, c.turno, c.nivel, ec.anio_academico,
        hp.profesor_secciones, COALESCE(hp.profesor_secciones_count, 0) AS profesor_secciones_count,
        pp.profesor_pendientes, COALESCE(pp.profesor_pendientes_count, 0) AS profesor_pendientes_count
    FROM usuarios u
    LEFT JOIN estudiante_curso ec ON ec.id = (
        SELECT MAX(ec2.id) FROM estudiante_curso ec2 WHERE ec2.estudiante_id = u.id AND ec2.activo = 1
    )
    LEFT JOIN cursos c ON ec.curso_id = c.id
    ${JOIN_SECCIONES_PROFESORES}
`;

// Lista paginada y filtrada en el servidor. Antes mandaba TODOS los usuarios (con 100.000
// estudiantes: 27 MB y 90 s) y el navegador pintaba 100.000 filas.
//   ?pagina=1&por_pagina=100&buscar=texto&rol=estudiante&curso_id=3&estado=activo|inactivo
// Filtros de la pantalla Usuarios (los usa la lista y la exportación)
function filtrosUsuarios(q) {
    const donde = [], params = [];
    const buscar = String(q.buscar || '').trim();
    if (buscar) {
        const like = `%${buscar.replace(/[\\%_]/g, c => '\\' + c)}%`;
        donde.push("(CONCAT(u.nombre, ' ', u.apellido) LIKE ? OR u.cedula LIKE ? OR u.email LIKE ?)");
        params.push(like, like, like);
    }
    if (q.rol && q.rol !== 'todos') { donde.push('u.rol = ?'); params.push(String(q.rol)); }
    if (q.estado === 'activo') donde.push('u.activo = 1');
    if (q.estado === 'inactivo') donde.push('u.activo = 0');
    if (q.curso_id && q.curso_id !== 'todos') {
        donde.push(`(
            EXISTS (SELECT 1 FROM estudiante_curso f WHERE f.estudiante_id = u.id AND f.activo = 1 AND f.curso_id = ?)
            OR (u.rol = 'profesor' AND (
                EXISTS (SELECT 1 FROM profesor_curso pf WHERE pf.profesor_id = u.id AND pf.activo = 1 AND pf.curso_id = ?)
                OR EXISTS (SELECT 1 FROM horarios_clase hf WHERE hf.profesor_id = u.id AND hf.activo = 1 AND hf.curso_id = ?)
            ))
        )`);
        params.push(Number(q.curso_id), Number(q.curso_id), Number(q.curso_id));
    }
    return { where: donde.length ? 'WHERE ' + donde.join(' AND ') : '', params };
}

// Exportar (Excel/PDF): TODOS los que cumplen los filtros, sin paginar.
// Faltas y sección se calculan agrupadas (no una subconsulta por persona) para que sirva con miles.
router.get('/exportar', async (req, res) => {
    try {
        const { where, params } = filtrosUsuarios(req.query || {});
        const [datos] = await db.query(`
            SELECT u.cedula, u.nombre, u.apellido, u.email, u.telefono, u.rol, u.activo,
                   (u.password IS NOT NULL) AS tiene_cuenta,
                   c.nombre AS curso_nombre, c.seccion, c.turno, c.nivel,
                   hp.profesor_secciones, COALESCE(hp.profesor_secciones_count, 0) AS profesor_secciones_count,
                   pp.profesor_pendientes, COALESCE(pp.profesor_pendientes_count, 0) AS profesor_pendientes_count,
                   COALESCE(f.faltas, 0) AS faltas
            FROM usuarios u
            LEFT JOIN (SELECT estudiante_id, MAX(id) AS id FROM estudiante_curso WHERE activo = 1 GROUP BY estudiante_id) ul ON ul.estudiante_id = u.id
            LEFT JOIN estudiante_curso ec ON ec.id = ul.id
            LEFT JOIN cursos c ON c.id = ec.curso_id
            ${JOIN_SECCIONES_PROFESORES}
            LEFT JOIN (SELECT usuario_id, COUNT(*) AS faltas FROM asistencia WHERE estado = 'ausente' AND fecha >= ? GROUP BY usuario_id) f ON f.usuario_id = u.id
            ${where}
            ORDER BY u.rol ASC, c.nombre ASC, c.seccion ASC, u.apellido ASC, u.nombre ASC`, [await inicioPeriodo(), ...params]);
        res.json({ estado: 'exitoso', datos, total: datos.length });
    } catch (err) {
        console.error('Error al exportar usuarios:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo armar la lista para exportar.' });
    }
});

router.get('/', async (req, res) => {
    try {
        const q = req.query || {};
        const porPagina = Math.min(1000, Math.max(1, parseInt(q.por_pagina, 10) || 100));
        const pagina = Math.max(1, parseInt(q.pagina, 10) || 1);
        const { where, params } = filtrosUsuarios(q);

        const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM usuarios u ${where}`, params);
        // 1) Solo los id de la página (rápido, con el índice rol+apellido+nombre)
        const [pag] = await db.query(
            `SELECT u.id FROM usuarios u ${where} ORDER BY u.rol ASC, u.apellido ASC, u.nombre ASC, u.id ASC LIMIT ? OFFSET ?`,
            [...params, porPagina, (pagina - 1) * porPagina]);
        // 2) Datos completos (faltas y sección) solo para esos id
        let datos = [];
        if (pag.length) {
            const ids = pag.map(r => r.id);
            const [filas] = await db.query(`${SELECT_USUARIOS} WHERE u.id IN (?)`, [await inicioPeriodo(), ids]);
            const porId = new Map(filas.map(f => [f.id, f]));
            datos = ids.map(id => porId.get(id)).filter(Boolean);
        }
        // Totales para las tarjetas de arriba (de toda la base, no solo de la página)
        const [grupos] = await db.query('SELECT rol, activo, COUNT(*) AS n FROM usuarios GROUP BY rol, activo');
        const stats = { total: 0, director: 0, profesor: 0, estudiante: 0, activos: 0, inactivos: 0 };
        for (const g of grupos) {
            stats.total += g.n;
            if (g.rol in stats) stats[g.rol] += g.n;
            stats[g.activo == 1 ? 'activos' : 'inactivos'] += g.n;
        }
        res.json({ estado: 'exitoso', datos, total, pagina, por_pagina: porPagina, paginas: Math.max(1, Math.ceil(total / porPagina)), stats });
    } catch (err) {
        console.error('Error al consultar usuarios:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al obtener la lista de usuarios' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const [results] = await db.query(`${SELECT_USUARIOS} WHERE u.id = ?`, [await inicioPeriodo(), req.params.id]);
        if (results.length === 0) return res.status(404).json({ estado: 'error', mensaje: 'Usuario no encontrado' });
        res.json({ estado: 'exitoso', datos: results[0] });
    } catch (err) {
        console.error('Error al consultar usuario:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al obtener el usuario' });
    }
});

async function validarUsuario(body, idActual = 0) {
    const b = body || {};
    const cedula = normalizarCedula(b.cedula);
    const nombre = String(b.nombre || '').trim();
    const apellido = String(b.apellido || '').trim();
    const email = String(b.email || '').trim();
    const telefono = String(b.telefono || '').trim();
    const rol = b.rol;

    if (!b.cedula || !nombre || !apellido || !rol) return { error: 'Faltan campos obligatorios (cédula, nombre, apellido y rol).' };
    if (!cedula) return { error: 'La cédula debe tener solo números (entre 5 y 10 dígitos). Ej: 30123456' };
    if (!ROLES.includes(rol)) return { error: 'El rol no es válido. Use estudiante, profesor o director.' };
    if (email && !esEmailValido(email)) return { error: 'El correo no es válido.' };
    if (telefono && !/^[0-9+\-\s()]{7,15}$/.test(telefono)) return { error: 'El teléfono no es válido.' };

    const malas = await buscarGroserias(db, nombre, apellido);
    if (malas.length > 0) return { error: `El nombre o apellido contiene palabras no permitidas: ${malas.join(', ')}.`, groserias: malas };

    const [dupCedula] = await db.query('SELECT id FROM usuarios WHERE cedula = ? AND id <> ?', [cedula, idActual]);
    if (dupCedula.length > 0) return { error: `La cédula ${cedula} ya está registrada.` };
    if (email) {
        const [dupEmail] = await db.query('SELECT id FROM usuarios WHERE email = ? AND id <> ?', [email, idActual]);
        if (dupEmail.length > 0) return { error: 'Ese correo ya lo usa otra persona.' };
    }
    return { datos: { cedula, nombre, apellido, email: email || null, telefono, rol } };
}

async function asignarSeccion(usuarioId, rol, cursoId, anio) {
    if (rol !== 'estudiante') {
        await db.query('UPDATE estudiante_curso SET activo = 0 WHERE estudiante_id = ? AND activo = 1', [usuarioId]);
        return;
    }
    if (cursoId === undefined) return;
    if (!cursoId) {
        await db.query('UPDATE estudiante_curso SET activo = 0 WHERE estudiante_id = ? AND activo = 1', [usuarioId]);
        return;
    }
    const [actual] = await db.query('SELECT curso_id FROM estudiante_curso WHERE estudiante_id = ? AND activo = 1 ORDER BY id DESC LIMIT 1', [usuarioId]);
    if (actual[0] && String(actual[0].curso_id) === String(cursoId)) return;
    await db.query('UPDATE estudiante_curso SET activo = 0 WHERE estudiante_id = ? AND activo = 1', [usuarioId]);
    await db.query('INSERT INTO estudiante_curso (estudiante_id, curso_id, anio_academico, activo) VALUES (?, ?, ?, 1)',
        [usuarioId, cursoId, anio || await anioEscolarActual(db)]);
}

const MSG_DIRECTOR_UNICO = 'Solo existe un director (super administrador) y ya está creado. Asigne otro rol.';

router.post('/', async (req, res) => {
    try {
        if (req.body && req.body.rol === 'director') {
            return res.status(400).json({ estado: 'error', mensaje: MSG_DIRECTOR_UNICO });
        }
        const v = await validarUsuario(req.body);
        if (v.error) return res.status(400).json({ estado: 'error', mensaje: v.error, groserias: v.groserias });
        const d = v.datos;
        const { activo, curso_id, anio_academico } = req.body;
        const activoVal = (activo === undefined || activo === true || activo == 1) ? 1 : 0;

        const [result] = await db.query(
            'INSERT INTO usuarios (cedula, nombre, apellido, email, telefono, rol, activo, password) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
            [d.cedula, d.nombre, d.apellido, d.email, d.telefono, d.rol, activoVal]
        );
        await asignarSeccion(result.insertId, d.rol, curso_id || null, anio_academico);

        res.json({ estado: 'exitoso', mensaje: 'Usuario registrado. Ya puede crear su cuenta con su cédula en "Regístrese aquí".', id: result.insertId });
    } catch (err) {
        if (errorDuplicado(err)) return res.status(400).json({ estado: 'error', mensaje: 'La cédula o el correo ya existen.' });
        console.error('Error al registrar usuario:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al registrar el usuario en la base de datos' });
    }
});


router.put('/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const [existe] = await db.query('SELECT id, rol FROM usuarios WHERE id = ?', [id]);
        if (existe.length === 0) return res.status(404).json({ estado: 'error', mensaje: 'Usuario no encontrado' });

        if (req.body && req.body.rol === 'director' && existe[0].rol !== 'director') {
            return res.status(400).json({ estado: 'error', mensaje: MSG_DIRECTOR_UNICO });
        }
        if (existe[0].rol === 'director' && req.body && req.body.rol && req.body.rol !== 'director') {
            return res.status(400).json({ estado: 'error', mensaje: 'El director (super administrador) no puede cambiar de rol.' });
        }
        const v = await validarUsuario(req.body, Number(id));
        if (v.error) return res.status(400).json({ estado: 'error', mensaje: v.error, groserias: v.groserias });
        const d = v.datos;
        const { activo, curso_id, anio_academico } = req.body;
        const activoVal = (activo === true || activo == 1) ? 1 : 0;

        if (String(id) === String(req.usuario.id) && (d.rol !== 'director' || activoVal === 0)) {
            return res.status(400).json({ estado: 'error', mensaje: 'No puede quitarse el rol de director ni desactivarse a sí mismo.' });
        }

        await db.query(
            'UPDATE usuarios SET cedula = ?, nombre = ?, apellido = ?, email = ?, telefono = ?, rol = ?, activo = ? WHERE id = ?',
            [d.cedula, d.nombre, d.apellido, d.email, d.telefono, d.rol, activoVal, id]
        );
        await asignarSeccion(id, d.rol, curso_id, anio_academico);

        res.json({ estado: 'exitoso', mensaje: 'Usuario actualizado correctamente' });
    } catch (err) {
        if (errorDuplicado(err)) return res.status(400).json({ estado: 'error', mensaje: 'La cédula o el correo ya existen.' });
        console.error('Error al actualizar usuario:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al actualizar el usuario' });
    }
});


router.put('/:id/clave', async (req, res) => {
    const nueva = String((req.body && req.body.nueva) || '');
    if (nueva.length < 6) {
        return res.status(400).json({ estado: 'error', mensaje: 'La clave temporal debe tener al menos 6 caracteres.' });
    }
    try {
        // Clave puesta por el director: la cuenta queda verificada para poder entrar
        const [r] = await db.query('UPDATE usuarios SET password = ?, verificado = 1, codigo_verificacion = NULL WHERE id = ?', [await bcrypt.hash(nueva, 10), req.params.id]);
        if (r.affectedRows === 0) return res.status(404).json({ estado: 'error', mensaje: 'Usuario no encontrado' });
        await notificar(db, req.params.id, 'Su contraseña fue restablecida',
            'El director le asignó una clave temporal. Cámbiela en "Mi Perfil".', null);
        res.json({ estado: 'exitoso', mensaje: 'Clave temporal guardada. Entréguesela a la persona y pídale que la cambie en "Mi Perfil".' });
    } catch (err) {
        console.error('Error al restablecer clave:', err);
        res.status(500).json({ estado: 'error', mensaje: 'Error al guardar la clave' });
    }
});


// TRANSACCIÓN SEGURA: Evita errores de llaves foráneas al eliminar
router.delete('/:id', async (req, res) => {
    const { id } = req.params;
    if (String(id) === String(req.usuario.id)) {
        return res.status(400).json({ estado: 'error', mensaje: 'No puede eliminar su propia cuenta.' });
    }
    
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [[h]] = await conn.query(`
            SELECT (SELECT COUNT(*) FROM asistencia WHERE usuario_id = ?) +
                   (SELECT COUNT(*) FROM justificaciones WHERE usuario_id = ?) +
                   (SELECT COUNT(*) FROM horarios_clase WHERE profesor_id = ?) +
                   (SELECT COUNT(*) FROM profesor_curso WHERE profesor_id = ?) AS total
        `, [id, id, id, id]);

        if (h.total > 0) {
            const [r] = await conn.query('UPDATE usuarios SET activo = 0 WHERE id = ?', [id]);
            await conn.commit();
            if (r.affectedRows === 0) return res.status(404).json({ estado: 'error', mensaje: 'Usuario no encontrado' });
            return res.json({ estado: 'exitoso', desactivado: true, mensaje: 'El usuario tiene historial, así que se desactivó (no se borró) para no perder sus registros.' });
        }

        // Limpieza manual de tablas relacionadas antes de borrar (por seguridad)
        await conn.query('DELETE FROM estudiante_curso WHERE estudiante_id = ?', [id]);
        await conn.query('DELETE FROM notificaciones WHERE usuario_id = ?', [id]);

        const [r] = await conn.query('DELETE FROM usuarios WHERE id = ?', [id]);
        await conn.commit();

        if (r.affectedRows === 0) return res.status(404).json({ estado: 'error', mensaje: 'Usuario no encontrado' });
        res.json({ estado: 'exitoso', mensaje: 'Usuario eliminado correctamente' });
    } catch (err) {
        await conn.rollback();
        console.error('Error al eliminar usuario:', err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo eliminar el usuario: ' + err.message });
    } finally {
        conn.release();
    }
});

module.exports = router;

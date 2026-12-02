// Prepara la base de datos al arrancar el servidor (no hace falta usar phpMyAdmin).
//  1. Si la base es la versión vieja, guarda un respaldo JSON en /respaldos_bd y
//     aplica migracion_2026_11.sql (una sola vez).
//  2. Crea la tabla de notificaciones si no existe.
//  3. Ordena horarios con datos reales (ver lib/horarios_orden.js).
//  4. Avisa si ningún director puede entrar.
//  5. Versión 2026-12: turno, carnet QR, fotos, escaneos, paso de año (una sola vez).
const fs = require('fs');
const path = require('path');
const { ordenarHorarios } = require('./horarios_orden');
const { anioEscolarActual } = require('./periodo');

const VERSION = '2026-11';
const VERSION_QR = '2026-12';
const VERSION_CLASES = '2026-13';
const VERSION_ASIGNACIONES = '2026-14';

// Versión 2026-13: clases que no se dieron (profesor ausente) y suplencias
const PASOS_2026_13 = [
    `CREATE TABLE IF NOT EXISTS clases_no_dadas (
        id INT AUTO_INCREMENT PRIMARY KEY,
        curso_id INT NOT NULL,
        materia VARCHAR(100) NOT NULL,
        fecha DATE NOT NULL,
        profesor_id INT NULL,
        motivo VARCHAR(255) NOT NULL,
        registrado_por INT NULL,
        fecha_registro TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_no_dada (curso_id, materia, fecha),
        KEY idx_no_dada_fecha (fecha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS suplencias (
        id INT AUTO_INCREMENT PRIMARY KEY,
        curso_id INT NOT NULL,
        materia VARCHAR(100) NOT NULL,
        fecha DATE NOT NULL,
        profesor_titular_id INT NULL,
        profesor_suplente_id INT NOT NULL,
        registrado_por INT NULL,
        fecha_registro TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_suplencia (curso_id, materia, fecha),
        KEY idx_suplencia_prof (profesor_suplente_id, fecha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
];

// Cambios de la versión 2026-12. Cada paso se puede repetir sin daño: si la columna o la
// tabla ya existe (por ejemplo, porque se agregó a mano en la nube), se salta.
const PASOS_2026_12 = [
    // Columnas que ya usa la verificación por correo (si faltan, se crean; los usuarios viejos quedan verificados)
    "ALTER TABLE usuarios ADD COLUMN verificado TINYINT(1) NOT NULL DEFAULT 1",
    "ALTER TABLE usuarios ADD COLUMN codigo_verificacion VARCHAR(10) NULL",
    "ALTER TABLE usuarios ADD COLUMN codigo_expiracion DATETIME NULL",
    "ALTER TABLE usuarios ADD COLUMN email_pendiente VARCHAR(100) NULL",
    // Justificar una sola materia y eventos con hora y sección (ya usados por el sistema)
    "ALTER TABLE justificaciones ADD COLUMN materia VARCHAR(100) NULL",
    "ALTER TABLE calendario_academico ADD COLUMN hora_inicio TIME NULL",
    "ALTER TABLE calendario_academico ADD COLUMN hora_fin TIME NULL",
    "ALTER TABLE calendario_academico ADD COLUMN materia VARCHAR(100) NULL",
    "ALTER TABLE calendario_academico ADD COLUMN curso_id INT NULL",
    // Turno de cada sección (Mañana / Tarde)
    "ALTER TABLE cursos ADD COLUMN turno VARCHAR(10) NULL",
    // Cómo se marcó cada asistencia: 'qr' (carnet escaneado) o 'manual'
    "ALTER TABLE asistencia ADD COLUMN metodo VARCHAR(10) NULL",
    `CREATE TABLE IF NOT EXISTS carnets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        estudiante_id INT NOT NULL,
        codigo VARCHAR(20) NOT NULL,
        anio_academico YEAR NOT NULL,
        activo TINYINT(1) NOT NULL DEFAULT 1,
        creado_por INT NULL,
        fecha_creacion TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        fecha_anulado DATETIME NULL,
        motivo_anulado VARCHAR(100) NULL,
        UNIQUE KEY uq_carnet_codigo (codigo),
        KEY idx_carnet_estudiante (estudiante_id, activo),
        CONSTRAINT fk_carnet_estudiante FOREIGN KEY (estudiante_id) REFERENCES usuarios (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS fotos_usuario (
        usuario_id INT PRIMARY KEY,
        tipo VARCHAR(30) NOT NULL,
        datos MEDIUMBLOB NOT NULL,
        actualizado_por INT NULL,
        fecha_actualizado TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_foto_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS escaneos (
        id INT AUTO_INCREMENT PRIMARY KEY,
        carnet_id INT NULL,
        estudiante_id INT NULL,
        profesor_id INT NOT NULL,
        curso_id INT NOT NULL,
        materia VARCHAR(100) NOT NULL DEFAULT '',
        fecha DATE NOT NULL,
        hora TIME NOT NULL,
        resultado VARCHAR(20) NOT NULL,
        detalle VARCHAR(255) NULL,
        KEY idx_escaneo_estudiante (estudiante_id, fecha),
        KEY idx_escaneo_clase (curso_id, materia, fecha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    `CREATE TABLE IF NOT EXISTS promociones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        anio_origen YEAR NOT NULL,
        anio_destino YEAR NOT NULL,
        director_id INT NULL,
        fecha TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        resumen LONGTEXT NOT NULL,
        pdf MEDIUMBLOB NULL,
        pdf_nombre VARCHAR(120) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    "INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('minutos_tolerancia', '15', 'Minutos después del inicio de la clase para marcar Tarde')",
    "INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('clave_seguridad_director', '', 'Clave de seguridad del director (cifrada). Se pide para pasar de año.')"
];
const SALTAR = ['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_TABLE_EXISTS_ERROR', 'ER_DUP_ENTRY'];

const TABLAS_RESPALDO = ['usuarios', 'cursos', 'estudiante_curso', 'profesor_curso', 'horarios_clase',
    'asistencia', 'justificaciones', 'calendario_academico', 'configuracion_sistema', 'filtro_groserias'];

async function respaldarJSON(db, motivo) {
    const carpeta = path.join(__dirname, '..', 'respaldos_bd');
    fs.mkdirSync(carpeta, { recursive: true });
    const d = new Date();
    const dos = (n) => String(n).padStart(2, '0');
    const sello = `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}_${dos(d.getHours())}${dos(d.getMinutes())}${dos(d.getSeconds())}`;
    // Nunca se sobrescribe un respaldo anterior
    let archivo = path.join(carpeta, `respaldo_${sello}.json`);
    for (let i = 2; fs.existsSync(archivo); i++) archivo = path.join(carpeta, `respaldo_${sello}_${i}.json`);

    // Se escribe por bloques de 20.000 filas: antes se armaba todo en memoria en un solo texto,
    // y con 100.000 estudiantes y 500.000 asistencias pasaba el límite de Node y el respaldo no se guardaba.
    const BLOQUE = 20000;
    const tmp = archivo + '.parcial';
    const fd = fs.openSync(tmp, 'w');
    try {
        fs.writeSync(fd, `{"motivo":${JSON.stringify(motivo)},"fecha":${JSON.stringify(d.toString())},"tablas":{`);
        let primeraTabla = true;
        for (const t of TABLAS_RESPALDO) {
            let conId;
            try {
                const [cols] = await db.query('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [t, 'id']);
                const [existe] = await db.query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [t]);
                if (!existe.length) continue; // tabla que no existe: se omite
                conId = cols.length > 0;
            } catch { continue; }
            fs.writeSync(fd, `${primeraTabla ? '' : ','}${JSON.stringify(t)}:[`);
            primeraTabla = false;
            let primeraFila = true, ultimo = -1;
            for (;;) {
                const [filas] = conId
                    ? await db.query(`SELECT * FROM \`${t}\` WHERE id > ? ORDER BY id LIMIT ${BLOQUE}`, [ultimo])
                    : await db.query(`SELECT * FROM \`${t}\``);
                if (!filas.length) break;
                let trozo = '';
                for (const f of filas) { trozo += (primeraFila ? '' : ',') + JSON.stringify(f); primeraFila = false; }
                fs.writeSync(fd, trozo);
                if (!conId || filas.length < BLOQUE) break;
                ultimo = filas[filas.length - 1].id;
            }
            fs.writeSync(fd, ']');
        }
        fs.writeSync(fd, '}}');
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(tmp, archivo);
    return archivo;
}

function leerSentencias(archivoSql) {
    const texto = fs.readFileSync(archivoSql, 'utf8')
        .split(/\r?\n/)
        .filter(l => !l.trim().startsWith('--'))
        .join('\n');
    return texto.split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean);
}

async function prepararBaseDeDatos(db, { avisos = true } = {}) {
    console.log('Revisando la base de datos...');

    // 1. Migración de asistencia por clase (una vez; se marca en configuracion_sistema)
    const [ver] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'version_bd'");
    if (!ver[0] || ver[0].valor < VERSION) {
        const archivo = await respaldarJSON(db, 'Antes de migracion_2026_11.sql');
        console.log(`  · Respaldo guardado en ${archivo}`);
        const sentencias = leerSentencias(path.join(__dirname, '..', 'migracion_2026_11.sql'));
        for (const sql of sentencias) {
            try {
                await db.query(sql);
            } catch (err) {
                // Si ya se había aplicado a mano en phpMyAdmin, estas partes ya existen: se siguen los demás pasos
                if (['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME'].includes(err.code)) continue;
                throw new Error(`Falló un paso de la migración: ${err.message}\nSQL: ${sql.slice(0, 200)}`);
            }
        }
        await db.query(
            "INSERT INTO configuracion_sistema (clave, valor, descripcion) VALUES ('version_bd', ?, 'Versión de la base de datos (no editar)') ON DUPLICATE KEY UPDATE valor = VALUES(valor)",
            [VERSION]
        );
        console.log(`  · Migración aplicada (${sentencias.length} pasos): asistencia por clase y datos limpios.`);
    }

    // 1b. Versión 2026-12 (turno, carnet QR, fotos, escaneos, paso de año)
    const [ver2] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'version_bd'");
    if (!ver2[0] || ver2[0].valor < VERSION_QR) {
        try {
            const archivo = await respaldarJSON(db, 'Antes de la versión 2026-12');
            console.log(`  · Respaldo guardado en ${archivo}`);
        } catch (e) {
            console.log(`  ! No se pudo guardar el respaldo en disco (${e.message}). Se sigue: todos los pasos solo agregan.`);
        }
        let hechos = 0;
        for (const sql of PASOS_2026_12) {
            try {
                await db.query(sql);
                hechos++;
            } catch (err) {
                if (SALTAR.includes(err.code)) continue;
                throw new Error(`Falló un paso de la versión 2026-12: ${err.message}\nSQL: ${sql.slice(0, 200)}`);
            }
        }
        await db.query(
            "INSERT INTO configuracion_sistema (clave, valor, descripcion) VALUES ('version_bd', ?, 'Versión de la base de datos (no editar)') ON DUPLICATE KEY UPDATE valor = VALUES(valor)",
            [VERSION_QR]
        );
        console.log(`  · Versión 2026-12 aplicada (${hechos} cambios nuevos): turno, carnet QR, fotos y paso de año.`);
    }

    // 1c. Versión 2026-13 (clase no dada y suplencias): solo crea tablas nuevas
    const [ver3] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'version_bd'");
    if (!ver3[0] || ver3[0].valor < VERSION_CLASES) {
        for (const sql of PASOS_2026_13) await db.query(sql);
        await db.query(
            "INSERT INTO configuracion_sistema (clave, valor, descripcion) VALUES ('version_bd', ?, 'Versión de la base de datos (no editar)') ON DUPLICATE KEY UPDATE valor = VALUES(valor)",
            [VERSION_CLASES]
        );
        console.log('  · Versión 2026-13 aplicada: clase no dada y suplencias.');
    }

    // 1d. Versión 2026-14: depura asignaciones docentes del periodo actual que no tienen
    // ningún bloque de horario correspondiente. Se conservan como inactivas (no se borran),
    // y se respalda la tabla antes de modificarlas. Las clases que sí tienen horario no cambian.
    const [ver4] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'version_bd'");
    if (!ver4[0] || ver4[0].valor < VERSION_ASIGNACIONES) {
        try {
            const archivo = await respaldarJSON(db, 'Antes de la versión 2026-14: depuración de asignaciones sin horario');
            console.log(`  · Respaldo guardado en ${archivo}`);
        } catch (e) {
            console.log(`  ! No se pudo guardar el respaldo en disco (${e.message}). Se conserva la depuración como cambio reversible (activo=0).`);
        }
        const anioActual = await anioEscolarActual(db);
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const [depuradas] = await conn.query(`
                UPDATE profesor_curso pc
                SET activo = 0
                WHERE pc.activo = 1 AND pc.anio_academico = ?
                  AND NOT EXISTS (
                    SELECT 1 FROM horarios_clase h
                    WHERE h.profesor_id = pc.profesor_id
                      AND h.curso_id = pc.curso_id
                      AND h.activo = 1
                      AND LOWER(TRIM(COALESCE(h.materia, ''))) = LOWER(TRIM(COALESCE(pc.materia, '')))
                  )
            `, [anioActual]);
            await conn.query(
                "INSERT INTO configuracion_sistema (clave, valor, descripcion) VALUES ('version_bd', ?, 'Versión de la base de datos (no editar)') ON DUPLICATE KEY UPDATE valor = VALUES(valor)",
                [VERSION_ASIGNACIONES]
            );
            await conn.commit();
            console.log(`  · Versión 2026-14 aplicada: ${depuradas.affectedRows} asignación(es) del año ${anioActual} sin horario quedaron inactivas; no se borraron.`);
        } catch (err) {
            await conn.rollback().catch(() => {});
            throw new Error(`Falló la depuración de asignaciones 2026-14: ${err.message}`);
        } finally {
            conn.release();
        }
    }

    // 1e. Índices para escuelas grandes (prueba con 100.000 estudiantes): sin ellos el login por
    //     correo, la lista de usuarios, el panel y el cierre de periodo recorren tablas enteras.
    //     Solo se crean los que falten; no cambian datos.
    const INDICES = [
        ['usuarios', 'idx_usuarios_email', '(email)'],
        ['usuarios', 'idx_usuarios_rol_orden', '(rol, apellido, nombre)'],
        ['usuarios', 'idx_usuarios_rol_activo', '(rol, activo)'],
        ['estudiante_curso', 'idx_ec_estudiante_activo', '(estudiante_id, activo)'],
        ['estudiante_curso', 'idx_ec_curso_activo', '(curso_id, activo)'],
        ['asistencia', 'idx_asistencia_fecha_estado', '(fecha, estado)'],
        ['asistencia', 'idx_asistencia_usuario_estado_fecha', '(usuario_id, estado, fecha)'],
        ['carnets', 'idx_carnet_activo_anio', '(activo, anio_academico)']
    ];
    const [hay] = await db.query('SELECT TABLE_NAME AS t, INDEX_NAME AS i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()');
    const existentes = new Set(hay.map(r => `${r.t}.${r.i}`));
    const nuevos = [];
    for (const [tabla, nombre, cols] of INDICES) {
        if (existentes.has(`${tabla}.${nombre}`)) continue;
        try { await db.query(`ALTER TABLE \`${tabla}\` ADD INDEX ${nombre} ${cols}`); nuevos.push(nombre); }
        catch (err) { console.log(`  ! No se pudo crear el índice ${nombre}: ${err.message}`); }
    }
    if (nuevos.length) console.log(`  · Índices nuevos para escuelas grandes: ${nuevos.join(', ')}.`);
    // Actas de cierre grandes: resumen y PDF en partes comprimidas
    await require('./acta_partes').crearTabla(db);
    // Horario de registro de asistencia (19:00 cierra, 08:00 abre). Si ya existen, no se tocan.
    await db.query("INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('hora_cierre_asistencia', '19:00', 'Desde esta hora los profesores no pueden registrar asistencia')");
    await db.query("INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('hora_apertura_asistencia', '08:00', 'Desde esta hora se vuelve a poder registrar asistencia')");
    await prepararEgresados(db);

    // 2. Notificaciones
    await db.query(`
        CREATE TABLE IF NOT EXISTS notificaciones (
            id INT AUTO_INCREMENT PRIMARY KEY,
            usuario_id INT NOT NULL,
            titulo VARCHAR(150) NOT NULL,
            mensaje VARCHAR(500) DEFAULT NULL,
            enlace VARCHAR(255) DEFAULT NULL,
            leida TINYINT(1) NOT NULL DEFAULT 0,
            fecha TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            KEY idx_notif_usuario (usuario_id, leida),
            CONSTRAINT fk_notif_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
    `);

    // 3. Horarios
    await ordenarHorarios(db, { aplicar: true, log: avisos ? console.log : () => {} });

    // 4. Director único con clave
    if (!avisos) { console.log('Base de datos lista.'); return; }
    const [activos] = await db.query("SELECT id, nombre, apellido, email FROM usuarios WHERE rol = 'director' AND activo = 1");
    if (activos.length > 1) {
        console.log(`  ! Hay ${activos.length} directores activos; el sistema usa UN solo director (super administrador):`);
        activos.forEach(d => console.log(`      #${d.id} ${d.nombre} ${d.apellido} <${d.email || 'sin correo'}>`));
        console.log('    Ejecute: node crear_admin.js --forzar   (deja uno solo)');
    } else if (activos.length === 0) {
        console.log('  ! No hay director. Créelo con: node crear_admin.js');
    }
    const [dirs] = await db.query("SELECT email FROM usuarios WHERE rol = 'director' AND activo = 1 AND password IS NOT NULL AND LENGTH(password) = 60");
    if (dirs.length === 0 && activos.length > 0) {
        console.log('  ! El director no tiene una clave válida. Póngala con: node crear_admin.js');
    }
    console.log('Base de datos lista.');
}

// Egresados y técnico medio (todo se puede repetir sin daño):
//  - usuarios.egreso_fecha / egreso_texto: quién egresó y cuándo (lo pone el cierre de periodo).
//  - usuarios.datos_limpiados: cuándo se borró su historial detallado (Director > Egresados).
//  - resumen_egresados: lo que se conserva después de limpiar (totales por año escolar y sección).
//  - tecnico_medio_activo: si la escuela tiene 6to Año (técnico medio). Si ya hay estudiantes en 6to Año, queda activado.
//  - anios_conservar_egresados: cuántos años se guarda el historial de un egresado antes de poder limpiarlo.
async function prepararEgresados(db) {
    for (const sql of [
        'ALTER TABLE usuarios ADD COLUMN egreso_fecha DATETIME NULL',
        'ALTER TABLE usuarios ADD COLUMN egreso_texto VARCHAR(80) NULL',
        'ALTER TABLE usuarios ADD COLUMN datos_limpiados DATETIME NULL',
        'ALTER TABLE usuarios ADD INDEX idx_usuarios_egreso (egreso_fecha)'
    ]) {
        try { await db.query(sql); } catch (err) { if (!SALTAR.includes(err.code)) throw err; }
    }
    await db.query(`
        CREATE TABLE IF NOT EXISTS resumen_egresados (
            id INT AUTO_INCREMENT PRIMARY KEY,
            usuario_id INT NOT NULL,
            anio_escolar SMALLINT NOT NULL,
            seccion VARCHAR(80) NOT NULL DEFAULT '',
            presentes INT NOT NULL DEFAULT 0,
            tardes INT NOT NULL DEFAULT 0,
            ausentes INT NOT NULL DEFAULT 0,
            justificadas INT NOT NULL DEFAULT 0,
            justificaciones INT NOT NULL DEFAULT 0,
            fecha_limpieza TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            KEY idx_resumen_usuario (usuario_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);

    const [[tec]] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'tecnico_medio_activo'");
    if (!tec) {
        const [[hay6to]] = await db.query(`
            SELECT COUNT(*) AS n FROM estudiante_curso ec JOIN cursos c ON c.id = ec.curso_id
            JOIN usuarios u ON u.id = ec.estudiante_id AND u.activo = 1
            WHERE ec.activo = 1 AND c.activo = 1 AND c.nombre LIKE '6to A%o%'`);
        await db.query("INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('tecnico_medio_activo', ?, 'La escuela tiene 6to Año (técnico medio)')",
            [Number(hay6to.n) > 0 ? 'true' : 'false']);
    }
    await db.query("INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('anios_conservar_egresados', '2', 'Años que se guarda el historial de un egresado antes de poder limpiarlo')");

    // Egresados de cierres hechos antes de esta versión: se marcan con la fecha de su cierre (una sola vez)
    const [[hecho]] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'egresados_marcados'");
    if (hecho) return;
    const ActaPartes = require('./acta_partes');
    const [cierres] = await db.query('SELECT id, fecha, resumen FROM promociones ORDER BY id');
    let marcados = 0;
    for (const c of cierres) {
        let resumen;
        try { resumen = await ActaPartes.leerResumen(db, c); } catch { continue; }
        for (const s of resumen.secciones || []) {
            for (const e of s.estudiantes || []) {
                if (e.decision !== 'egresa') continue;
                const [r] = await db.query('UPDATE usuarios SET egreso_fecha = ?, egreso_texto = ? WHERE id = ? AND activo = 0 AND egreso_fecha IS NULL',
                    [c.fecha, String(e.egreso || `Egresado de ${s.curso && s.curso.nombre}`).slice(0, 80), e.id]);
                marcados += r.affectedRows;
            }
        }
    }
    await db.query("INSERT IGNORE INTO configuracion_sistema (clave, valor, descripcion) VALUES ('egresados_marcados', '1', 'Egresados de cierres anteriores ya marcados (no editar)')");
    if (marcados) console.log(`  · ${marcados} egresado(s) de cierres anteriores marcados con su fecha de egreso.`);
}

module.exports = { prepararBaseDeDatos, respaldarJSON };

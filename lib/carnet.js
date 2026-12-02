// Carnet estudiantil con código QR.
// Cada estudiante conserva UN código QR estable a través de los periodos escolares, guardado en
// la tabla "carnets". El código es aleatorio (no se puede adivinar ni inventar) y es lo único que
// el sistema confía al escanear. El QR contiene solo ese código, sin datos personales ni año escolar.
const crypto = require('crypto');
const { anioEscolarActual, textoPeriodo } = require('./periodo');

// Sin 0/O ni 1/I para que no se confundan al escribirlo a mano
const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const RE_CODIGO = /IEB-?([2-9A-HJ-NP-Z]{4})-?([2-9A-HJ-NP-Z]{4})-?([2-9A-HJ-NP-Z]{4})/;

function nuevoCodigo() {
    let t = '';
    for (let i = 0; i < 12; i++) t += ALFABETO[crypto.randomInt(ALFABETO.length)];
    return `IEB-${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8, 12)}`;
}

// Saca el código de lo que leyó la cámara o el lector (texto completo del QR o código escrito a mano)
function extraerCodigo(texto) {
    const m = String(texto || '').toUpperCase().replace(/\s+/g, '').match(RE_CODIGO);
    return m ? `IEB-${m[1]}-${m[2]}-${m[3]}` : null;
}

function textoQR(d) {
    // El contenido debe ser estable: la sección, el nombre y el periodo pueden cambiar,
    // pero el QR impreso o guardado por el estudiante sigue siendo exactamente el mismo.
    return String(d.codigo || '').trim();
}

// Devuelve el carnet activo del estudiante; conserva el mismo código entre periodos.
async function carnetVigente(db, estudianteId, creadoPor = null) {
    const usaPool = typeof db.getConnection === 'function';
    const conn = usaPool ? await db.getConnection() : db;
    let transaccion = false;

    try {
        // Bloquea la fila del estudiante para evitar que dos solicitudes simultáneas
        // (por ejemplo, el alumno y el director abriendo el carnet a la vez) creen dos códigos.
        if (usaPool) {
            await conn.beginTransaction();
            transaccion = true;
        }
        const [[est]] = await conn.query(
            "SELECT id FROM usuarios WHERE id = ? AND rol = 'estudiante' FOR UPDATE",
            [estudianteId]
        );
        if (!est) throw new Error('Estudiante no encontrado.');
        const anio = await anioEscolarActual(conn);

        const [filas] = await conn.query(
            'SELECT * FROM carnets WHERE estudiante_id = ? AND activo = 1 ORDER BY id DESC FOR UPDATE',
            [estudianteId]
        );

        // Se conserva el código activo más reciente aunque cambie el año académico.
        if (filas.length > 0) {
            const principal = filas[0];
            const duplicados = filas.slice(1).map(f => f.id);
            if (duplicados.length) {
                await conn.query(
                    "UPDATE carnets SET activo = 0, fecha_anulado = NOW(), motivo_anulado = 'Duplicado' WHERE id IN (?)",
                    [duplicados]
                );
            }
            if (Number(principal.anio_academico) !== anio) {
                await conn.query('UPDATE carnets SET anio_academico = ? WHERE id = ?', [anio, principal.id]);
                principal.anio_academico = anio;
            }
            if (transaccion) await conn.commit();
            return principal;
        }

        for (let intento = 0; intento < 5; intento++) {
            const codigo = nuevoCodigo();
            try {
                const [r] = await conn.query(
                    'INSERT INTO carnets (estudiante_id, codigo, anio_academico, activo, creado_por) VALUES (?, ?, ?, 1, ?)',
                    [estudianteId, codigo, anio, creadoPor]
                );
                const [[nuevo]] = await conn.query('SELECT * FROM carnets WHERE id = ?', [r.insertId]);
                if (transaccion) await conn.commit();
                return nuevo;
            } catch (err) {
                if (err.code !== 'ER_DUP_ENTRY') throw err; // colisión del código (casi imposible)
            }
        }
        throw new Error('No se pudo generar un código único');
    } catch (err) {
        if (transaccion) await conn.rollback().catch(() => {});
        throw err;
    } finally {
        if (usaPool) conn.release();
    }
}

async function datosCarnet(db, estudianteId, creadoPor = null) {
    const [[est]] = await db.query(
        "SELECT id, nombre, apellido, cedula, activo FROM usuarios WHERE id = ? AND rol = 'estudiante'",
        [estudianteId]
    );
    if (!est) return null;
    const [[curso]] = await db.query(`
        SELECT c.id, c.nombre, c.seccion, c.turno, c.nivel
        FROM estudiante_curso ec JOIN cursos c ON c.id = ec.curso_id
        WHERE ec.estudiante_id = ? AND ec.activo = 1 ORDER BY ec.id DESC LIMIT 1
    `, [estudianteId]);
    const carnet = await carnetVigente(db, estudianteId, creadoPor);
    const [[foto]] = await db.query('SELECT 1 AS si FROM fotos_usuario WHERE usuario_id = ?', [estudianteId]);
    const d = {
        estudiante: { id: est.id, nombre: est.nombre, apellido: est.apellido, cedula: est.cedula, activo: !!est.activo },
        curso: curso || null,
        periodo: textoPeriodo(carnet.anio_academico),
        anio_academico: Number(carnet.anio_academico),
        codigo: carnet.codigo,
        emitido: carnet.fecha_creacion,
        tiene_foto: !!foto
    };
    d.qr_texto = textoQR(d);
    return d;
}

// Carnets de una sección entera en pocas consultas (antes: ~6 consultas por estudiante,
// con 4.000 estudiantes en una sección tardaba más de 2 minutos).
async function datosCarnetsSeccion(db, curso, estudianteIds, creadoPor = null) {
    if (!estudianteIds.length) return [];
    const usaPool = typeof db.getConnection === 'function';
    const conn = usaPool ? await db.getConnection() : db;
    let transaccion = false;
    try {
        // Bloquea las cuentas mientras se revisan o crean carnets en lote. Así una apertura
        // simultánea del QR personal no puede crear un segundo código para el mismo alumno.
        if (usaPool) {
            await conn.beginTransaction();
            transaccion = true;
        }
        const anio = await anioEscolarActual(conn);
        const BLOQUE = 2000;
        const trozos = [];
        for (let i = 0; i < estudianteIds.length; i += BLOQUE) trozos.push(estudianteIds.slice(i, i + BLOQUE));

        const ests = new Map(), activos = new Map(), conFoto = new Set();
        for (const ids of trozos) {
            const [e] = await conn.query(
                "SELECT id, nombre, apellido, cedula, activo FROM usuarios WHERE id IN (?) AND rol = 'estudiante' FOR UPDATE",
                [ids]
            );
            e.forEach(x => ests.set(x.id, x));
            const [c] = await conn.query(
                'SELECT * FROM carnets WHERE estudiante_id IN (?) AND activo = 1 ORDER BY id DESC FOR UPDATE',
                [ids]
            );
            c.forEach(x => { if (!activos.has(x.estudiante_id)) activos.set(x.estudiante_id, []); activos.get(x.estudiante_id).push(x); });
            const [f] = await conn.query('SELECT usuario_id FROM fotos_usuario WHERE usuario_id IN (?)', [ids]);
            f.forEach(x => conFoto.add(x.usuario_id));
        }

        // Se conserva el carnet activo más reciente, aunque sea de un periodo anterior.
        // Solo se emite uno nuevo cuando el anterior fue anulado expresamente.
        const vigentes = new Map(), duplicados = [], faltan = [], actualizarAnio = [];
        for (const id of estudianteIds) {
            if (!ests.has(id)) continue;
            const filas = activos.get(id) || []; // consulta ordenada por id DESC
            if (filas.length) {
                const principal = filas[0];
                vigentes.set(id, principal);
                if (Number(principal.anio_academico) !== anio) actualizarAnio.push(principal.id);
                filas.slice(1).forEach(f => duplicados.push(f.id));
            } else {
                faltan.push(id);
            }
        }
        for (let i = 0; i < duplicados.length; i += BLOQUE) {
            await conn.query(
                "UPDATE carnets SET activo = 0, fecha_anulado = NOW(), motivo_anulado = 'Duplicado' WHERE id IN (?)",
                [duplicados.slice(i, i + BLOQUE)]
            );
        }
        for (let i = 0; i < actualizarAnio.length; i += BLOQUE) {
            await conn.query('UPDATE carnets SET anio_academico = ? WHERE id IN (?) AND activo = 1', [anio, actualizarAnio.slice(i, i + BLOQUE)]);
        }
        for (const carnet of vigentes.values()) carnet.anio_academico = anio;
        for (let intento = 0; intento < 5 && faltan.length; intento++) {
            for (let i = 0; i < faltan.length; i += BLOQUE) {
                const filas = faltan.slice(i, i + BLOQUE).map(id => [id, nuevoCodigo(), anio, 1, creadoPor]);
                await conn.query('INSERT IGNORE INTO carnets (estudiante_id, codigo, anio_academico, activo, creado_por) VALUES ?', [filas]);
            }
            const [nuevos] = await conn.query('SELECT * FROM carnets WHERE estudiante_id IN (?) AND activo = 1', [faltan]);
            nuevos.sort((a, b) => Number(b.id) - Number(a.id));
            nuevos.forEach(n => { if (!vigentes.has(n.estudiante_id)) vigentes.set(n.estudiante_id, n); });
            faltan.splice(0, faltan.length, ...faltan.filter(id => !vigentes.has(id))); // colisión de código: otra vuelta
        }

        const salida = [];
        for (const id of estudianteIds) {
            const est = ests.get(id), carnet = vigentes.get(id);
            if (!est || !carnet) continue;
            const d = {
                estudiante: { id: est.id, nombre: est.nombre, apellido: est.apellido, cedula: est.cedula, activo: !!est.activo },
                curso: curso || null,
                periodo: textoPeriodo(carnet.anio_academico),
                anio_academico: Number(carnet.anio_academico),
                codigo: carnet.codigo,
                emitido: carnet.fecha_creacion,
                tiene_foto: conFoto.has(id)
            };
            d.qr_texto = textoQR(d);
            salida.push(d);
        }
        if (transaccion) await conn.commit();
        return salida;
    } catch (err) {
        if (transaccion) await conn.rollback().catch(() => {});
        throw err;
    } finally {
        if (usaPool) conn.release();
    }
}

module.exports = { nuevoCodigo, extraerCodigo, textoQR, carnetVigente, datosCarnet, datosCarnetsSeccion };

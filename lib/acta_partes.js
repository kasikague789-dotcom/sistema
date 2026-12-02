// Guarda el resumen y el PDF de un cierre de periodo en partes comprimidas.
// Con 100.000 estudiantes el resumen pesa ~13 MB y el PDF varios MB: no caben en un solo paquete
// de MySQL (max_allowed_packet: 1 MB en XAMPP) y el PDF puede pasar el tope de MEDIUMBLOB (16 MB).
// Antes el cierre hacía todo el trabajo y al final fallaba al guardar el acta (y se deshacía todo).
const zlib = require('zlib');

// 200 KB por parte: mysql2 manda el binario como texto hexadecimal (el doble), y así cada
// INSERT queda en ~400 KB, por debajo del max_allowed_packet de 1 MB que trae XAMPP.
const TAM_PARTE = 200 * 1024;

async function crearTabla(db) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS promociones_partes (
            promocion_id INT NOT NULL,
            tipo VARCHAR(10) NOT NULL,
            n INT NOT NULL,
            datos MEDIUMBLOB NOT NULL,
            PRIMARY KEY (promocion_id, tipo, n),
            CONSTRAINT fk_partes_promocion FOREIGN KEY (promocion_id) REFERENCES promociones (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
}

async function guardar(conn, promocionId, tipo, buffer) {
    const comprimido = zlib.gzipSync(buffer);
    for (let i = 0, n = 0; i < comprimido.length; i += TAM_PARTE, n++) {
        await conn.query('INSERT INTO promociones_partes (promocion_id, tipo, n, datos) VALUES (?, ?, ?, ?)',
            [promocionId, tipo, n, comprimido.subarray(i, i + TAM_PARTE)]);
    }
}

async function leer(db, promocionId, tipo) {
    const [filas] = await db.query('SELECT datos FROM promociones_partes WHERE promocion_id = ? AND tipo = ? ORDER BY n', [promocionId, tipo]);
    if (!filas.length) return null;
    return zlib.gunzipSync(Buffer.concat(filas.map(f => f.datos)));
}

// Resumen completo de un cierre: el nuevo (en partes) o el viejo (en la columna "resumen")
async function leerResumen(db, cierre) {
    const enPartes = await leer(db, cierre.id, 'resumen');
    return JSON.parse(enPartes ? enPartes.toString('utf8') : cierre.resumen);
}

async function leerPdf(db, cierre) {
    return (await leer(db, cierre.id, 'pdf')) || cierre.pdf || null;
}

module.exports = { crearTabla, guardar, leer, leerResumen, leerPdf };

// Primaria (1er a 6to Grado): cada sección tiene UN solo docente de aula que da todas las materias
// durante todo el año. Por eso en primaria la "materia" es siempre "Docente de aula" y no se puede
// asignar un segundo profesor a la misma sección. (En Media y Técnica sigue habiendo un profesor por materia.)
const MATERIA_PRIMARIA = 'Docente de aula';

const esPrimaria = (curso) => !!curso && (
    String(curso.nivel || '').trim().toLowerCase() === 'primaria' || /\bgrado\b/i.test(String(curso.nombre || '')));

// Docente de aula activo de una sección de primaria (o null)
async function docenteDeAula(db, cursoId) {
    const [[d]] = await db.query(`
        SELECT pc.id, pc.profesor_id, pc.materia, CONCAT(u.nombre, ' ', u.apellido) AS nombre
        FROM profesor_curso pc JOIN usuarios u ON u.id = pc.profesor_id
        WHERE pc.curso_id = ? AND pc.activo = 1 ORDER BY pc.id LIMIT 1`, [cursoId]);
    return d || null;
}

// Aplica la regla a un pedido (asignación u horario): fija la materia y revisa que no haya otro docente.
// Devuelve un mensaje de error o null. Cambia datos.materia si la sección es de primaria.
async function reglaPrimaria(db, curso, datos) {
    if (!esPrimaria(curso)) return null;
    datos.materia = MATERIA_PRIMARIA;
    const actual = await docenteDeAula(db, curso.id);
    if (actual && String(actual.profesor_id) !== String(datos.profesor_id)) {
        return `${curso.nombre} ${curso.seccion} es de primaria y ya tiene su docente de aula: ${actual.nombre}. ` +
            'En primaria un solo profesor da todas las materias durante el año. Si va a cambiar de docente, quite primero esa asignación en "Asignar Profesores".';
    }
    return null;
}

module.exports = { MATERIA_PRIMARIA, esPrimaria, docenteDeAula, reglaPrimaria };

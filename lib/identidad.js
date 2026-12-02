// Contraseña de entrada + clave de seguridad del director, para acciones delicadas
// (cierre de periodo, deshacerlo, limpiar egresados). Si algo falla, responde y devuelve false.
const bcrypt = require('./bcrypt_hilos');
const db = require('../db');
const { minutosBloqueo, sumarFallo, limpiarFallos, mensajeBloqueo } = require('./intentos');

async function verificarIdentidad(req, res) {
    const { password, clave_seguridad } = req.body || {};
    const llave = 'promocion:' + req.usuario.id; // los mismos intentos cuentan para todas estas acciones
    const espera = minutosBloqueo(llave);
    if (espera) { res.status(429).json({ estado: 'error', mensaje: mensajeBloqueo(espera) }); return false; }
    try {
        const [[dir]] = await db.query('SELECT nombre, apellido, password FROM usuarios WHERE id = ?', [req.usuario.id]);
        if (!dir || !(await bcrypt.compare(String(password || ''), dir.password || '').catch(() => false))) {
            sumarFallo(llave);
            res.status(403).json({ estado: 'error', mensaje: 'Su contraseña no es correcta.' });
            return false;
        }
        const [[k]] = await db.query("SELECT valor FROM configuracion_sistema WHERE clave = 'clave_seguridad_director'");
        if (!k || !k.valor) { res.status(400).json({ estado: 'error', mensaje: 'Primero configure su clave de seguridad en Configuración.' }); return false; }
        if (!(await bcrypt.compare(String(clave_seguridad || ''), k.valor).catch(() => false))) {
            sumarFallo(llave);
            res.status(403).json({ estado: 'error', mensaje: 'La clave de seguridad no es correcta.' });
            return false;
        }
        limpiarFallos(llave);
        return true;
    } catch (err) {
        console.error(err);
        res.status(500).json({ estado: 'error', mensaje: 'No se pudo verificar la identidad.' });
        return false;
    }
}

module.exports = { verificarIdentidad };

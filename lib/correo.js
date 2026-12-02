// Servicio de correo SMTP. La configuración se administra desde la página
// /diagnostico-correo.html y se guarda en configuracion_sistema (MySQL).
// Las credenciales nunca se envían al navegador ni se leen desde EMAIL_*/SMTP_*.
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const db = require('../db');
const { obtenerClaveInterna } = require('./auth');

let transporte = null;
let firmaConfiguracion = '';
let configuracion = {
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    user: 'c1f782001@smtp-brevo.com',
    pass: '',
    from: 'no-reply@elenadebueno.online'
};

const CLAVES_DB = {
    host: 'correo_smtp_host',
    port: 'correo_smtp_port',
    secure: 'correo_smtp_secure',
    user: 'correo_smtp_user',
    pass: 'correo_smtp_pass_enc',
    from: 'correo_smtp_from'
};

const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function claveCifrado() {
    // Deriva una clave exclusiva para SMTP desde la contraseña de conexión a MySQL.
    // En desarrollo local sin contraseña de BD usa el secreto privado de sesiones.
    // No se añade otra variable de entorno ni se almacena la clave maestra en MySQL.
    const material = process.env.MYSQL_ADDON_PASSWORD || obtenerClaveInterna();
    const maestro = Buffer.from(String(material), 'utf8');
    return Buffer.from(crypto.hkdfSync('sha256', maestro, Buffer.from('instituto-elena-correo-v1'), Buffer.from('smtp-password-aes-256-gcm'), 32));
}

function cifrarClave(valor) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', claveCifrado(), iv);
    const cifrado = Buffer.concat([cipher.update(String(valor), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${cifrado.toString('base64')}`;
}

function descifrarClave(valor) {
    const partes = String(valor || '').split(':');
    if (partes.length !== 5 || partes[0] !== 'enc' || partes[1] !== 'v1') {
        throw new Error('La clave SMTP guardada tiene un formato no reconocido. Vuelva a guardarla desde la página de configuración.');
    }
    const iv = Buffer.from(partes[2], 'base64');
    const tag = Buffer.from(partes[3], 'base64');
    const cifrado = Buffer.from(partes[4], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', claveCifrado(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(cifrado), decipher.final()]).toString('utf8');
}

function cerrarTransporte() {
    if (transporte) {
        try { transporte.close(); } catch (_) { /* no requiere acción */ }
    }
    transporte = null;
    firmaConfiguracion = '';
}

async function cargarConfiguracionCorreo() {
    const claves = Object.values(CLAVES_DB);
    const placeholders = claves.map(() => '?').join(',');
    const [filas] = await db.query(
        `SELECT clave, valor FROM configuracion_sistema WHERE clave IN (${placeholders})`,
        claves
    );
    const guardado = Object.fromEntries(filas.map(f => [f.clave, f.valor]));
    const siguiente = { ...configuracion };
    if (guardado[CLAVES_DB.host]) siguiente.host = guardado[CLAVES_DB.host];
    if (guardado[CLAVES_DB.port]) siguiente.port = Number(guardado[CLAVES_DB.port]);
    if (guardado[CLAVES_DB.secure] != null) siguiente.secure = guardado[CLAVES_DB.secure] === 'true';
    if (guardado[CLAVES_DB.user]) siguiente.user = guardado[CLAVES_DB.user];
    if (guardado[CLAVES_DB.pass]) siguiente.pass = descifrarClave(guardado[CLAVES_DB.pass]);
    if (guardado[CLAVES_DB.from]) siguiente.from = guardado[CLAVES_DB.from];
    configuracion = siguiente;
    cerrarTransporte();
    return obtenerEstadoCorreo();
}

async function guardarConfiguracionCorreo(datos) {
    const d = datos || {};
    const host = String(d.host || '').trim();
    const port = Number(d.port);
    const secure = d.secure === true || d.secure === 'true';
    const user = String(d.user || '').trim();
    const from = String(d.from || '').trim();
    const nuevaClave = String(d.pass || '');
    const pass = nuevaClave || configuracion.pass;

    if (host.toLowerCase() !== 'smtp-relay.brevo.com') throw new Error('Para esta integración, el servidor debe ser smtp-relay.brevo.com.');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('El puerto SMTP debe ser un número entre 1 y 65535.');
    if (!user || user.length > 255) throw new Error('Escriba el usuario SMTP de Brevo.');
    if (!pass || pass.length < 8) throw new Error('Escriba la clave SMTP de Brevo.');
    if (!from || from.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) throw new Error('Escriba una dirección remitente válida y verificada en Brevo.');
    if (port === 465 && !secure) throw new Error('El puerto 465 requiere TLS implícito (seguro activado).');
    if (port === 587 && secure) throw new Error('El puerto 587 utiliza STARTTLS (seguro desactivado).');

    const nuevo = { host, port, secure, user, pass, from };
    const valores = [
        [CLAVES_DB.host, host, 'Servidor SMTP del correo institucional'],
        [CLAVES_DB.port, String(port), 'Puerto SMTP'],
        [CLAVES_DB.secure, secure ? 'true' : 'false', 'TLS implícito SMTP'],
        [CLAVES_DB.user, user, 'Usuario SMTP Brevo'],
        [CLAVES_DB.pass, cifrarClave(pass), 'Clave SMTP cifrada'],
        [CLAVES_DB.from, from, 'Remitente verificado en Brevo']
    ];

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        for (const [clave, valor, descripcion] of valores) {
            await conn.query(
                'INSERT INTO configuracion_sistema (clave, valor, descripcion) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor), descripcion = VALUES(descripcion)',
                [clave, valor, descripcion]
            );
        }
        await conn.commit();
    } catch (err) {
        try { await conn.rollback(); } catch (_) { /* conservar error original */ }
        throw err;
    } finally {
        conn.release();
    }
    configuracion = nuevo;
    cerrarTransporte();
    return obtenerEstadoCorreo();
}

function obtenerConfiguracion() {
    return { ...configuracion };
}

function validarConfiguracion(c) {
    const faltan = [];
    if (!c.host) faltan.push('Servidor SMTP');
    if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) faltan.push('Puerto SMTP');
    if (!c.user) faltan.push('Usuario SMTP');
    if (!c.pass) faltan.push('Clave SMTP');
    if (!c.from) faltan.push('Remitente verificado');
    if (faltan.length) throw new Error(`Configuración SMTP incompleta: ${faltan.join(', ')}. Configure Brevo en la página de diagnóstico del sistema.`);
}

function ocultarIdentificador(valor) {
    const texto = String(valor || '');
    if (!texto) return null;
    if (texto.includes('@')) return ocultarCorreo(texto);
    if (texto.length <= 4) return '*'.repeat(texto.length);
    return texto.slice(0, 2) + '*'.repeat(Math.max(2, texto.length - 4)) + texto.slice(-2);
}

function correoConfigurado() {
    try { validarConfiguracion(obtenerConfiguracion()); return true; }
    catch { return false; }
}

function obtenerConfiguracionFormulario() {
    const c = obtenerConfiguracion();
    return { host: c.host, port: c.port, secure: c.secure, user: c.user, from: c.from, claveGuardada: !!c.pass };
}

function obtenerEstadoCorreo() {
    const c = obtenerConfiguracion();
    const faltan = [];
    if (!c.host) faltan.push('Servidor SMTP');
    if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) faltan.push('Puerto SMTP');
    if (!c.user) faltan.push('Usuario SMTP');
    if (!c.pass) faltan.push('Clave SMTP');
    if (!c.from) faltan.push('Remitente verificado');
    return {
        configurado: faltan.length === 0,
        faltan,
        fuente: 'configuracion_de_la_aplicacion_en_base_de_datos',
        host: c.host || null,
        port: c.port,
        secure: c.secure,
        remitente: ocultarIdentificador(c.from),
        usuarioSMTP: ocultarIdentificador(c.user),
        claveGuardada: !!c.pass,
        claveNuncaExpuesta: true
    };
}

function obtenerTransporte() {
    const c = obtenerConfiguracion();
    validarConfiguracion(c);
    const firma = [c.host, c.port, c.user, c.pass, c.from, c.secure].join('|');
    if (!transporte || firma !== firmaConfiguracion) {
        cerrarTransporte();
        transporte = nodemailer.createTransport({
            host: c.host,
            port: c.port,
            secure: c.secure,
            requireTLS: !c.secure && c.port === 587,
            auth: { user: c.user, pass: c.pass },
            connectionTimeout: 20000,
            greetingTimeout: 20000,
            socketTimeout: 30000,
            tls: { minVersion: 'TLSv1.2' }
        });
        firmaConfiguracion = firma;
    }
    return transporte;
}

function obtenerRemitente() {
    const c = obtenerConfiguracion();
    return `"U.E. Instituto Elena de Bueno" <${c.from}>`;
}

// Muestra el correo a medias: d****o@gmail.com
function ocultarCorreo(email) {
    const [u, d] = String(email || '').split('@');
    if (!d) return '';
    const vis = u.length <= 2 ? u[0] + '*' : u[0] + '*'.repeat(Math.max(1, u.length - 2)) + u[u.length - 1];
    return `${vis}@${d}`;
}

async function enviarMensaje({ destinatario, asunto, html }) {
    if (!destinatario || !String(destinatario).includes('@')) throw new Error('La dirección de destino no es válida.');
    const info = await obtenerTransporte().sendMail({
        from: obtenerRemitente(), to: String(destinatario).trim(), subject: asunto, html
    });
    if (!info.accepted || info.accepted.length === 0) {
        const detalle = (info.rejectedErrors || []).map(e => e.message).filter(Boolean).join('; ');
        throw new Error(detalle || 'El servidor SMTP no aceptó al destinatario.');
    }
    return { messageId: info.messageId, accepted: info.accepted, rejected: info.rejected };
}

async function enviarCorreoPrueba(destinatario) {
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px"><h2>Prueba de correo - Sistema de Asistencia</h2><p>El servidor envió este mensaje mediante la configuración SMTP guardada en el sistema.</p></div>`;
    return enviarMensaje({ destinatario, asunto: 'Prueba SMTP - Sistema de Asistencia', html });
}

async function enviarCodigoVerificacion(destinatario, nombre, codigo) {
    const html = `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc"><h2 style="color:#1a202c;text-align:center">U.E. Instituto Elena de Bueno</h2><p style="color:#718096;text-align:center">Verificación de correo</p><p style="color:#4a5568">Hola <strong>${esc(nombre)}</strong>,</p><p style="color:#4a5568">Tu código de verificación es:</p><div style="background:#fff;border:2px dashed #3182ce;border-radius:8px;padding:20px;text-align:center;margin:20px 0"><strong style="color:#3182ce;letter-spacing:8px;font-size:36px">${esc(codigo)}</strong></div><p style="color:#718096;font-size:13px">Este código vence en 15 minutos. Si no solicitaste este código, ignora este mensaje.</p></div>`;
    return enviarMensaje({ destinatario, asunto: 'Código de verificación - Sistema de Asistencia', html });
}

async function enviarCodigoRecuperacion(destinatario, nombre, codigo, para) {
    const html = `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc"><h2 style="color:#1a202c;text-align:center">U.E. Instituto Elena de Bueno</h2><p style="color:#718096;text-align:center">Recuperación de ${esc(para)}</p><p style="color:#4a5568">Hola <strong>${esc(nombre)}</strong>,</p><p style="color:#4a5568">Tu código para establecer una ${esc(para)} nueva es:</p><div style="background:#fff;border:2px dashed #3182ce;border-radius:8px;padding:20px;text-align:center;margin:20px 0"><strong style="color:#3182ce;letter-spacing:8px;font-size:36px">${esc(codigo)}</strong></div><p style="color:#718096;font-size:13px">Este código vence en 15 minutos. Si no lo solicitaste, ignora este mensaje.</p></div>`;
    return enviarMensaje({ destinatario, asunto: `Código para recuperar su ${para} - Sistema de Asistencia`, html });
}

async function diagnosticarCorreo() {
    await obtenerTransporte().verify();
    const c = obtenerConfiguracion();
    return { host: c.host, port: c.port, secure: c.secure, remitente: ocultarIdentificador(c.from) };
}

module.exports = {
    enviarCodigoRecuperacion,
    enviarCodigoVerificacion,
    ocultarCorreo,
    correoConfigurado,
    obtenerEstadoCorreo,
    obtenerConfiguracionFormulario,
    cargarConfiguracionCorreo,
    guardarConfiguracionCorreo,
    diagnosticarCorreo,
    enviarCorreoPrueba
};

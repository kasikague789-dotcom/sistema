DIAGNÓSTICO DEL ENVÍO DE CORREO
===============================

La configuración SMTP de esta versión NO se lee desde EMAIL_* ni SMTP_* en Clever
Cloud. Se gestiona desde la propia aplicación:

    /diagnostico-correo.html

El director debe iniciar sesión, guardar los datos SMTP de Brevo y pulsar primero
"Probar conexión con Brevo". Después puede pulsar "Enviar correo de prueba" para
mandar un mensaje real al correo guardado en su perfil.

La pantalla muestra si falta configuración, si falla la conexión/TLS/autenticación
SMTP o si el envío real fue rechazado. La clave nunca se devuelve al navegador ni se
escribe en los logs. Los registros de Clever Cloud contienen códigos y errores
sanitizados para ayudar a identificar fallos.

La configuración se guarda en la tabla existente configuracion_sistema, sin migración.
La clave SMTP se cifra en el backend utilizando una clave derivada del secreto estable
de la base de datos (MYSQL_ADDON_PASSWORD). Si se modifica ese secreto, vuelva a
introducir y guardar la clave SMTP desde la página.

Si la página da 502 al probar la conexión, copie el objeto "error" que muestra debajo
de Resultado técnico; no comparta secretos, tokens ni cookies. El estado de la conexión
HTTP de la página es independiente del resultado SMTP.

Los ajustes de MySQL siguen en las variables MYSQL_ADDON_* de Clever Cloud porque la
aplicación necesita conectarse a su base de datos. SESSION_SECRET también debe
mantenerse estable para que las sesiones sigan siendo válidas.

CONFIGURAR BREVO DESDE LA PROPIA APLICACIÓN
============================================

La aplicación ya no lee el usuario ni la clave SMTP de EMAIL_* o SMTP_* en Clever
Cloud. El director los configura en esta página después de iniciar sesión:

    https://TU-DOMINIO/diagnostico-correo.html

Pasos:
1. Inicie sesión como director.
2. Abra /diagnostico-correo.html.
3. En Servidor SMTP escriba: smtp-relay.brevo.com
4. Puerto: 587.
5. Seguridad: STARTTLS (puerto 587).
6. Usuario SMTP: copie el inicio de sesión que muestra Brevo en la sección SMTP.
7. Clave SMTP: utilice una clave SMTP vigente generada en Brevo. No use la contraseña
   de acceso a la cuenta Brevo.
8. Remitente: escriba una dirección que aparezca verificada en Brevo.
9. Pulse Guardar configuración.
10. Pulse Probar conexión con Brevo. Si sale correcto, pulse Enviar correo de prueba.

La configuración se guarda en la tabla existente configuracion_sistema de MySQL.
No se requiere crear tablas ni ejecutar migraciones. La clave SMTP se cifra en el
servidor y nunca se devuelve al navegador. El cifrado deriva su clave del secreto
estable de la conexión de base de datos (MYSQL_ADDON_PASSWORD); en instalaciones
locales utiliza el secreto de sesión. Si se cambia la contraseña maestra de MySQL,
la configuración SMTP deberá guardarse de nuevo desde la página.

No hace falta crear EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASS, EMAIL_FROM ni
variables SMTP_* en Clever Cloud. Las variables MYSQL_ADDON_* siguen siendo necesarias
para que Node.js acceda a MySQL, y SESSION_SECRET debe mantenerse estable para las
sesiones de la aplicación.

SEGURIDAD
---------
- No introduzca la clave SMTP en el HTML, archivos JavaScript del navegador ni GitHub.
- Genere una clave SMTP nueva si la anterior se compartió o quedó expuesta.
- Confirme en Brevo que el remitente esté verificado y que el envío transaccional esté
  habilitado.
- La página de configuración y las operaciones API requieren una sesión de director.
- La prueba de conexión autentica con el servidor SMTP; la prueba de envío manda un
  correo real a la dirección guardada en el perfil del director.

PUERTOS
-------
- Puerto 587: STARTTLS, opción de seguridad desactivada.
- Puerto 465: TLS implícito, opción de seguridad activada.
- Para smtp-relay.brevo.com se recomienda el puerto 587 con STARTTLS.

# Preparar StockMaster para la nube y generar el APK

## Componentes

- **Aplicación Android:** Expo y React Native. Solo conoce la URL pública HTTPS de la API.
- **API de StockMaster:** Node.js con autenticación JWT, permisos por rol y control de versiones.
- **Base de datos:** PostgreSQL. La API inicializa las tablas definidas en `server/migrations/001_initial.sql` al arrancar.

La contraseña de PostgreSQL y el secreto JWT se guardan únicamente en el servidor. No se agregan al APK.

## Configurar PostgreSQL

1. Crea un proyecto PostgreSQL en el proveedor que prefieras. Para Supabase, abre **Connect** y copia la cadena de conexión de PostgreSQL. Si usas el pooler, conserva el usuario, el host y el puerto que muestra el panel.
2. En la cadena de conexión exige SSL (`sslmode=require`) y guarda la cadena como `DATABASE_URL` en el servicio donde ejecutarás la API.
3. Genera `STOCKMASTER_JWT_SECRET` con al menos 32 caracteres aleatorios. Mantén ambas variables privadas.
4. La API crea las tablas al iniciar. También puedes inicializarlas manualmente con `npm run db:migrate` desde la carpeta del proyecto, con `DATABASE_URL` configurada.

La API mantiene un inventario compartido por espacio de trabajo. Cada espacio tiene usuarios, roles y una revisión para detectar guardados simultáneos.

## Publicar la API

Despliega la carpeta raíz de este proyecto en un servicio que mantenga procesos Node.js y permita conexiones HTTPS entrantes y PostgreSQL salientes.

- Instalación: `npm ci`
- Inicio: `npm run server`
- Variables privadas: `DATABASE_URL`, `STOCKMASTER_JWT_SECRET`
- Puerto: el servicio puede asignar `PORT`; localmente se usa `API_PORT` o el puerto 4000.
- Revisión: abre `https://TU-DOMINIO/api/health`; la respuesta debe incluir `"status":"ok"` y `"storage":"postgresql"`.

Guarda la dirección HTTPS pública de la API para el siguiente paso. No uses `localhost` ni la IP privada de tu computadora en el APK final.

## Preparar el APK de prueba

1. Instala Android Studio para el emulador y configura una cuenta de Expo para EAS Build.
2. Configura `EXPO_PUBLIC_API_URL` en el entorno **preview** de EAS con la URL HTTPS de la API.
3. En la terminal de la carpeta del proyecto, inicia sesión en EAS y vincula el proyecto si la herramienta lo solicita.
4. Ejecuta `eas build --platform android --profile preview`.
5. Descarga el APK del enlace que proporciona EAS e instálalo en el emulador o en un teléfono Android.

El perfil `preview` crea un APK instalable para pruebas internas. Para publicar en Google Play se usa un perfil de producción y se entrega un archivo AAB. Consulta [cómo configurar un APK en Expo](https://docs.expo.dev/build-reference/apk/) y [los perfiles de EAS Build](https://docs.expo.dev/eas/json/).

## Invitar empleados y pasar datos locales

1. La primera cuenta creada sin código de invitación queda como administradora y crea el espacio de trabajo.
2. Desde **Configuración → Equipo**, comparte el código con el empleado. Al registrarse con el código, se une al inventario compartido como empleado.
3. El administrador puede renovar el código; los usuarios existentes no pierden el acceso.
4. Si el nuevo espacio está vacío, el administrador puede usar **Importar inventario local** en Configuración desde el dispositivo que contiene los datos guardados. La importación se rechaza si el servidor ya tiene productos, lotes, movimientos o proveedores.

La importación lee el almacenamiento de la instalación actual. Expo Go y el APK instalado tienen almacenamientos separados: si tus datos actuales están en Expo Go, conecta primero Expo Go a la API, importa desde Configuración y después instala el APK. El APK podrá iniciar sesión y leer los datos que ya quedaron en PostgreSQL.

## Funciones y límites

- La aplicación consulta cambios del servidor al abrir las pestañas y cada 20 segundos mientras una pestaña principal está visible. Si dos personas guardan al mismo tiempo, la API rechaza la revisión antigua y actualiza los datos visibles para volver a intentarlo.
- Las notificaciones de stock y vencimiento son locales a cada dispositivo; no son notificaciones push del servidor. Los vencimientos se programan 30 días antes cuando hay permiso y fecha válida.
- GPS y acelerómetro siguen funcionando en el dispositivo. No se usan para sincronizar datos del inventario.
- Los costos y valores del inventario están expresados en soles peruanos (S/ PEN).

Antes de subir el proyecto a GitHub, comprueba que `.env`, `DATABASE_URL`, el secreto JWT, `server/data/` y cualquier archivo de credenciales permanezcan fuera del repositorio.

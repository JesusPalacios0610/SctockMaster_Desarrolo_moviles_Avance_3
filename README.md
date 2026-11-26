# StockMaster Avance 03

Aplicación móvil de inventario para MYPES. Usa Expo SDK 57, React Native y TypeScript. Incluye inventario compartido por equipo con autenticación JWT, roles de administrador y empleado, almacenamiento PostgreSQL opcional, métricas en soles, etiquetas QR y avisos locales.

## Modos de uso

- **Local:** si `EXPO_PUBLIC_API_URL` no está configurada, el inventario se conserva en AsyncStorage en ese dispositivo.
- **Con API:** la app solicita registro o inicio de sesión. Los usuarios con un mismo espacio de trabajo comparten inventario. El servidor puede guardar los datos en PostgreSQL si se configura `DATABASE_URL`; de lo contrario, conserva el modo JSON local para demostración.

En un espacio vacío, el administrador puede importar desde Configuración el inventario guardado localmente en su dispositivo. Expo Go y el APK tienen almacenamientos separados; si tus datos están en Expo Go, conecta e importa allí antes de instalar el APK. La aplicación actualiza el inventario compartido al abrir las pestañas principales y cada 20 segundos mientras una pestaña está visible. La API utiliza revisiones para detectar dos guardados simultáneos y rechaza la versión antigua.

Los reportes Excel y PDF son archivos de consulta; no son copias restaurables. Sin `DATABASE_URL`, la API escribe sus datos en `server/data/stockmaster.json`. El archivo `.env` y los datos del servidor están excluidos de Git.

## Requisitos

- Node.js 22.13 o superior y npm.
- Para cámara, GPS, acelerómetro y notificaciones: Expo Go compatible con SDK 57 en un teléfono o en un emulador Android.
- Para usar el servidor desde un teléfono: computadora y teléfono en la misma red Wi-Fi.

## Ejecutar en modo local

Desde la carpeta que contiene `package.json`:

```bash
npm ci
npx expo start --clear
```

Escanea el código de Metro con Expo Go. Si ya existe un `.env`, comenta o elimina `EXPO_PUBLIC_API_URL` para abrir el modo local.

## Ejecutar con API REST y JWT

1. Copia `.env.example` como `.env`.
2. Cambia `EXPO_PUBLIC_API_URL` por la dirección de la computadora. Para Expo Go usa su IP privada, por ejemplo `http://192.168.1.20:4000`; `localhost` desde el teléfono apunta al propio teléfono.
3. Sustituye `STOCKMASTER_JWT_SECRET` por un secreto aleatorio de al menos 32 caracteres. Deja `DATABASE_URL` vacío para conservar el modo JSON local. En PowerShell puedes generar el secreto con:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

4. En una terminal ejecuta `npm run server`.
5. En otra terminal ejecuta `npx expo start --clear` y abre la app en el teléfono. Registra una cuenta nueva o inicia sesión.

El servidor escucha en el puerto 4000 y conserva el inventario en JSON. Las contraseñas se derivan con scrypt; los tokens JWT duran ocho horas y se validan en cada ruta protegida. La app guarda el token en SecureStore en Android. Para usar PostgreSQL, define `DATABASE_URL`; la API crea las tablas de `server/migrations/001_initial.sql` al arrancar. También puedes ejecutar `npm run db:migrate`.

### Administrador y empleado

- La primera cuenta creada sin código de invitación es **administradora**. Configura el almacén: registra productos y proveedores, define ubicaciones, gestiona compras, conteos y traslados, revisa reportes, invita al equipo y puede importar datos locales.
- Una cuenta creada con el código de invitación se registra como **empleada**. Consulta y escanea productos, revisa alertas y lotes, y registra entradas, salidas y mermas. Cada movimiento queda identificado con el correo de quien lo registró.
- La cuenta empleada no recibe costos, proveedores ni órdenes de compra de la API. La API valida sus movimientos al guardar; ocultar botones en la app no es la única protección.
- Si la app se usa solo en modo local, las funciones se mantienen disponibles para facilitar las pruebas; los roles se aplican al conectarse a la API.

Para la presentación puedes explicar que el administrador configura y supervisa el almacén, mientras el empleado ejecuta las operaciones diarias de stock. Ambos consultan el mismo inventario del equipo.

### Rutas de la API

| Método | Ruta                           | Acceso        | Uso                                                      |
| ------ | ------------------------------ | ------------- | -------------------------------------------------------- |
| GET    | `/api/health`                  | Público       | Estado del servidor                                      |
| POST   | `/api/auth/register`           | Público       | Crear cuenta y emitir JWT                                |
| POST   | `/api/auth/login`              | Público       | Validar credenciales y emitir JWT                        |
| GET    | `/api/auth/me`                 | JWT           | Validar sesión y obtener cuenta                          |
| GET    | `/api/workspace`               | JWT           | Consultar el espacio y, para administrador, sus miembros |
| POST   | `/api/workspace/invite/rotate` | Administrador | Renovar código de invitación                             |
| GET    | `/api/inventory`               | JWT           | Consultar inventario compartido y revisión               |
| PUT    | `/api/inventory`               | JWT           | Guardar inventario según el rol y la revisión            |

Las respuestas de error usan códigos HTTP y un objeto JSON `{ "error": "..." }`. La app muestra el mensaje y conserva el estado visible si el servidor no guarda una operación.

## Funciones nativas

- **Cámara:** lectura de QR y códigos de barras desde el escáner; permite búsqueda manual si no hay permiso o cámara.
- **GPS:** solicita ubicación en primer plano y muestra coordenadas con la mejor precisión disponible. No las guarda; las comparte con Google Maps solo si se pulsa “Ver ubicación en Google Maps”. La precisión depende del dispositivo o de la ubicación simulada en el emulador.
- **Acelerómetro:** muestra valores X/Y/Z mientras la pantalla está abierta y detiene la lectura al salir.
- **Notificaciones locales:** permite crear recordatorios con título, mensaje, fecha y hora; muestra su estado y deja cancelarlos. Para el inventario, eliges un producto y la app propone su mínimo configurado como umbral. Puedes cambiarlo y definir título y mensaje; el aviso se genera cuando el stock disponible queda igual o por debajo del nivel.
- **Vencimientos:** cuando existe permiso, la app programa un aviso local para cada lote con fecha, 30 días antes de su vencimiento. Los avisos quedan programados en cada dispositivo; no dependen de que el usuario mantenga abierta la pantalla.

El permiso se solicita cuando la función se usa y el estado se muestra en pantalla. La tarjeta **Funciones del dispositivo** de Inicio abre las pruebas de GPS, acelerómetro y notificaciones; también están en Configuración → Capacidades del dispositivo. El escáner de cámara tiene su propio acceso. Los recordatorios y avisos de stock son locales al dispositivo. Las reglas de stock detectan cambios cuando StockMaster vuelve a cargar el inventario. Si la app está cerrada, no puede detectar cambios del servidor ni enviar avisos push.

## Módulos de inventario

Se conservan productos, proveedores, entradas, salidas, mermas, conteos, lotes FEFO, ubicaciones QR, traslados, reposición, compras con recepción parcial, reportes Excel/PDF, tema claro/oscuro y modo simplificado. Las etiquetas QR abren productos o ubicaciones; el escaneo no modifica existencias por sí mismo. El panel muestra movimientos mensuales y valor por categoría en soles.

Todos los costos, valores de inventario y totales se expresan en soles peruanos: S/ (PEN). Los reportes presentan valores a costo, sin impuestos ni flete.

## Verificación

```bash
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web --platform android
```

Consulta la [guía para preparar PostgreSQL, la API y el APK](docs/CLOUD_SETUP.md). El perfil `preview` de EAS genera un APK de prueba instalable; no es una publicación en Google Play.

## GitHub y entrega

Conserva el `.git` de tu repositorio. Antes de subir, revisa `git status` y confirma que `.env`, `server/data/` y cualquier token estén excluidos. No publiques el secreto JWT ni información real de inventario. Al crear un ZIP de entrega, excluye `node_modules`, secretos y datos locales.

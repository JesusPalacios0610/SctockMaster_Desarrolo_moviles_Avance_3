# StockMaster Avance 03

Aplicación móvil de inventario para MYPES. Usa Expo SDK 57, React Native y TypeScript. Mantiene la operación de almacén existente y añade autenticación JWT con API REST opcional, además de herramientas para probar ubicación, acelerómetro y notificaciones del dispositivo.

## Modos de uso

- **Local:** si `EXPO_PUBLIC_API_URL` no está configurada, el inventario se conserva en AsyncStorage como en el avance anterior.
- **Con API:** al configurar `EXPO_PUBLIC_API_URL`, la app solicita registro o inicio de sesión. El servidor autentica con JWT y conserva un inventario independiente por cuenta; la app lo carga al iniciar y envía cada operación confirmada.

Los datos del modo local no se copian automáticamente al servidor. El modo conectado no ofrece sincronización en tiempo real ni resolución de conflictos si dos dispositivos editan la misma cuenta simultáneamente.

Los reportes Excel y PDF son archivos de consulta; no son copias restaurables. La API de demostración escribe sus datos en `server/data/stockmaster.json`. El archivo `.env` y los datos del servidor están excluidos de Git.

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
3. Sustituye `STOCKMASTER_JWT_SECRET` por un secreto aleatorio de al menos 32 caracteres. En PowerShell puedes generarlo con:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

4. En una terminal ejecuta `npm run server`.
5. En otra terminal ejecuta `npx expo start --clear` y abre la app en el teléfono. Registra una cuenta nueva o inicia sesión.

El servidor escucha en el puerto 4000 y conserva el inventario en un archivo JSON local. Las contraseñas se derivan con scrypt; los tokens JWT duran ocho horas y se validan en cada ruta protegida. La app guarda el token en SecureStore en iOS y Android. La configuración es para demostración en red local; una publicación real requiere HTTPS, gestión de secretos y almacenamiento administrado.

### Rutas de la API

| Método | Ruta | Acceso | Uso |
|---|---|---|---|
| GET | `/api/health` | Público | Estado del servidor |
| POST | `/api/auth/register` | Público | Crear cuenta y emitir JWT |
| POST | `/api/auth/login` | Público | Validar credenciales y emitir JWT |
| GET | `/api/auth/me` | JWT | Validar sesión y obtener cuenta |
| GET | `/api/inventory` | JWT | Consultar inventario de la cuenta |
| PUT | `/api/inventory` | JWT | Validar y guardar inventario de la cuenta |

Las respuestas de error usan códigos HTTP y un objeto JSON `{ "error": "..." }`. La app muestra el mensaje y conserva el estado visible si el servidor no guarda una operación.

## Funciones nativas

- **Cámara:** lectura de QR y códigos de barras desde el escáner; permite búsqueda manual si no hay permiso o cámara.
- **GPS:** solicita ubicación en primer plano y muestra coordenadas con la mejor precisión disponible. No las guarda; las comparte con Google Maps solo si se pulsa “Ver ubicación en Google Maps”. La precisión depende del dispositivo o de la ubicación simulada en el emulador.
- **Acelerómetro:** muestra valores X/Y/Z mientras la pantalla está abierta y detiene la lectura al salir.
- **Notificaciones locales:** permite crear recordatorios con título, mensaje, fecha y hora; muestra su estado y deja cancelarlos. Para el inventario, eliges un producto y la app propone su mínimo configurado como umbral. Puedes cambiarlo y definir título y mensaje; el aviso se genera cuando el stock disponible queda igual o por debajo del nivel.

El permiso se solicita cuando la función se usa y el estado se muestra en pantalla. La tarjeta **Funciones del dispositivo** de Inicio abre las pruebas de GPS, acelerómetro y notificaciones; también están en Configuración → Capacidades del dispositivo. El escáner de cámara tiene su propio acceso en Inicio. Los recordatorios y reglas de stock se guardan en este dispositivo. El recordatorio por fecha lo agenda Android; la regla de stock detecta cambios mientras StockMaster está activa o vuelve a cargar el inventario. Si la app permanece cerrada, la regla no puede observar cambios externos. Son avisos locales, no push remotas.

## Módulos de inventario

Se conservan productos, proveedores, entradas, salidas, mermas, conteos, lotes FEFO, ubicaciones QR, traslados, reposición, compras con recepción parcial, reportes Excel/PDF, tema claro/oscuro y modo simplificado. El escaneo identifica productos o ubicaciones y no modifica existencias por sí mismo.

Todos los costos, valores de inventario y totales se expresan en soles peruanos: S/ (PEN). Los reportes presentan valores a costo, sin impuestos ni flete.

## Verificación

```bash
npm run typecheck
npm test
npx expo-doctor
npx expo export --platform web --platform android
```

Consulta [la matriz de la rúbrica](docs/MATRIZ_RUBRICA_APF03.md), [la guía de demostración de 3–5 minutos](docs/DEMO_AVANCE_03.md) y [la lista de pruebas y evidencia](docs/VERIFICACION.md). La exportación de Expo comprueba el empaquetado de JavaScript; no genera un APK ni sustituye la prueba en un teléfono.

## GitHub y entrega

Conserva el `.git` de tu repositorio. Antes de subir, revisa `git status` y confirma que `.env`, `server/data/` y cualquier token estén excluidos. No publiques el secreto JWT ni información real de inventario. El ZIP de esta entrega contiene el código fuente; no incluye `node_modules`, secretos ni datos locales.

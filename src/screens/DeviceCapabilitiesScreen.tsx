import React, { useEffect, useRef, useState } from "react";
import { Linking, Platform, Text, View } from "react-native";
import { Accelerometer, AccelerometerMeasurement } from "expo-sensors";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import {
  Button,
  Card,
  ErrorNotice,
  Field,
  Heading,
  Page,
  useUI,
} from "../components/UI";
import { useTheme } from "../theme/Preferences";
import { useInventory } from "../hooks/useInventory";
import { usableStock } from "../domain/inventory";
import {
  DateReminder,
  LocalReminder,
  StockReminder,
  evaluateExpiryReminders,
  evaluateStockReminders,
  loadLocalReminders,
  updateLocalReminders,
} from "../services/localReminders";

const pad = (value: number) => String(value).padStart(2, "0");
function toDateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function toTimeInput(date: Date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function parseLocalDateTime(dateValue: string, timeValue: string) {
  const dateMatch = dateValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = timeValue.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!dateMatch || !timeMatch) return null;
  const [, year, month, day] = dateMatch.map(Number);
  const [, hour, minute] = timeMatch.map(Number);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  )
    return null;
  return date;
}

function reminderId() {
  return `rem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export function DeviceCapabilitiesScreen() {
  const { colors: c } = useTheme();
  const s = useUI();
  const { data } = useInventory();
  const [position, setPosition] = useState<Location.LocationObject | null>(
    null,
  );
  const [motion, setMotion] = useState<AccelerometerMeasurement | null>(null);
  const [sensorOn, setSensorOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reminders, setReminders] = useState<LocalReminder[]>([]);
  const [notificationPermission, setNotificationPermission] = useState<Awaited<
    ReturnType<typeof Notifications.getPermissionsAsync>
  > | null>(null);
  const [working, setWorking] = useState(false);
  const [scheduledIds, setScheduledIds] = useState<Set<string>>(new Set());
  const [presentedIds, setPresentedIds] = useState<Set<string>>(new Set());
  const [reminderTitle, setReminderTitle] = useState("");
  const [reminderMessage, setReminderMessage] = useState("");
  const [stockReminderTitle, setStockReminderTitle] = useState("");
  const [stockReminderMessage, setStockReminderMessage] = useState("");
  const [reminderDate, setReminderDate] = useState(() =>
    toDateInput(new Date(Date.now() + 10 * 60_000)),
  );
  const [reminderTime, setReminderTime] = useState(() =>
    toTimeInput(new Date(Date.now() + 10 * 60_000)),
  );
  const [productSearch, setProductSearch] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [stockThreshold, setStockThreshold] = useState("");
  const subscription = useRef<ReturnType<
    typeof Accelerometer.addListener
  > | null>(null);
  const lowStockCount = data.products.filter(
    (product) => usableStock(data, product.id) <= product.minStock,
  ).length;
  const selectedProduct = data.products.find(
    (product) => product.id === selectedProductId,
  );
  const matchingProducts = data.products
    .filter((product) => {
      const query = productSearch.trim().toLocaleLowerCase();
      return (
        !query ||
        `${product.name} ${product.code}`.toLocaleLowerCase().includes(query)
      );
    })
    .slice(0, 5);
  const dateReminders = reminders.filter(
    (item): item is DateReminder => item.kind === "date",
  );
  const stockReminders = reminders.filter(
    (item): item is StockReminder => item.kind === "stock",
  );

  useEffect(() => () => subscription.current?.remove(), []);

  useEffect(() => {
    let active = true;
    void refreshReminderData().catch(() => undefined);
    const received = Notifications.addNotificationReceivedListener(
      (notification) => {
        const id = notification.request.identifier;
        const dataReminderId = String(
          notification.request.content.data?.reminderId ?? "",
        );
        void updateLocalReminders((items) =>
          items.map((item) => {
            if (item.kind === "date" && item.notificationId === id)
              return { ...item, status: "received" };
            if (item.kind === "stock" && item.id === dataReminderId)
              return {
                ...item,
                lastNotificationReceivedAt: new Date().toISOString(),
              };
            return item;
          }),
        )
          .then((items) => {
            if (active) setReminders(items);
          })
          .catch(() => undefined);
      },
    );
    return () => {
      active = false;
      received.remove();
    };
  }, []);

  async function refreshReminderData() {
    const [permission, saved, scheduled, presented] = await Promise.all([
      Notifications.getPermissionsAsync(),
      loadLocalReminders(),
      Notifications.getAllScheduledNotificationsAsync().catch(() => []),
      Notifications.getPresentedNotificationsAsync().catch(() => []),
    ]);
    setNotificationPermission(permission);
    setReminders(saved);
    setScheduledIds(new Set(scheduled.map((item) => item.identifier)));
    setPresentedIds(new Set(presented.map((item) => item.request.identifier)));
  }

  async function ensureNotificationPermission() {
    const current = await Notifications.getPermissionsAsync();
    const permission = current.granted
      ? current
      : current.canAskAgain
        ? await Notifications.requestPermissionsAsync()
        : current;
    setNotificationPermission(permission);
    if (!permission.granted) {
      throw new Error(
        permission.canAskAgain
          ? "Permite las notificaciones para programar recordatorios."
          : "El permiso está desactivado. Actívalo desde los ajustes de la aplicación.",
      );
    }
    return permission;
  }

  async function manageNotificationPermission() {
    setError(null);
    setNotice(null);
    try {
      const current = await Notifications.getPermissionsAsync();
      if (current.granted) {
        setNotificationPermission(current);
        setNotice("El permiso de notificaciones está activo.");
        await evaluateStockReminders(data);
        await evaluateExpiryReminders(data);
        await refreshReminderData();
      } else if (!current.canAskAgain) {
        await Linking.openSettings();
      } else {
        const permission = await Notifications.requestPermissionsAsync();
        setNotificationPermission(permission);
        setNotice(
          permission.granted
            ? "Permiso concedido."
            : "Permiso de notificaciones no concedido.",
        );
        if (permission.granted) {
          await evaluateStockReminders(data);
          await evaluateExpiryReminders(data);
        }
        await refreshReminderData();
      }
    } catch (e) {
      setError(
        (e as Error).message ||
          "No se pudo consultar el permiso de notificaciones.",
      );
    }
  }

  async function locate() {
    setError(null);
    setNotice(null);
    try {
      const current = await Location.getForegroundPermissionsAsync();
      const permission = current.granted
        ? current
        : await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        if (!permission.canAskAgain && Platform.OS !== "web")
          throw new Error(
            "El permiso está desactivado. Puedes habilitar la ubicación desde los ajustes del dispositivo.",
          );
        throw new Error(
          "Permite el acceso a la ubicación mientras usas la app para obtener las coordenadas.",
        );
      }
      setPosition(
        await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Highest,
          mayShowUserSettingsDialog: true,
        }),
      );
    } catch (e) {
      setError((e as Error).message || "No se pudo obtener la ubicación.");
    }
  }

  async function openGoogleMaps() {
    if (!position) return;
    const coordinates = `${position.coords.latitude},${position.coords.longitude}`;
    const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`;
    try {
      await Linking.openURL(url);
    } catch {
      setError(
        "No se pudo abrir Google Maps. Comprueba que haya un navegador disponible.",
      );
    }
  }

  function toggleSensor() {
    setError(null);
    if (subscription.current) {
      subscription.current.remove();
      subscription.current = null;
      setSensorOn(false);
      return;
    }
    try {
      Accelerometer.setUpdateInterval(500);
      subscription.current = Accelerometer.addListener(setMotion);
      setSensorOn(true);
    } catch {
      setError("El acelerómetro no está disponible en este dispositivo.");
    }
  }

  async function sendTestNotification() {
    setError(null);
    setNotice(null);
    try {
      await ensureNotificationPermission();
      await Notifications.scheduleNotificationAsync({
        content: {
          title: "Alerta de inventario StockMaster",
          body: lowStockCount
            ? `${lowStockCount} productos necesitan revisión de reposición.`
            : "Aviso de prueba: las notificaciones locales están activas en este dispositivo.",
          data: { kind: "inventory-test" },
        },
        trigger: null,
      });
      setNotice(
        "Aviso local enviado al centro de notificaciones del dispositivo.",
      );
      await refreshReminderData();
    } catch (e) {
      setError((e as Error).message || "No se pudo enviar el aviso de prueba.");
    }
  }

  async function createDateReminder() {
    setError(null);
    setNotice(null);
    setWorking(true);
    let notificationId: string | null = null;
    try {
      await ensureNotificationPermission();
      const title = reminderTitle.trim();
      const message = reminderMessage.trim();
      const date = parseLocalDateTime(reminderDate.trim(), reminderTime.trim());
      if (!title) throw new Error("Escribe un título para el recordatorio.");
      if (!message) throw new Error("Escribe el mensaje del recordatorio.");
      if (!date) throw new Error("Usa fecha AAAA-MM-DD y hora HH:mm.");
      if (date.getTime() < Date.now() + 60_000)
        throw new Error(
          "Elige una fecha y hora al menos un minuto en el futuro.",
        );

      const id = reminderId();
      notificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body: message,
          data: { reminderId: id, kind: "date-reminder" },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date,
        },
      });
      const item: DateReminder = {
        id,
        kind: "date",
        title,
        message,
        scheduledAt: date.toISOString(),
        notificationId,
        createdAt: new Date().toISOString(),
        status: "scheduled",
      };
      const next = await updateLocalReminders((items) => [item, ...items]);
      setReminders(next);
      setReminderTitle("");
      setReminderMessage("");
      setNotice("Recordatorio programado en este dispositivo.");
      await refreshReminderData();
    } catch (e) {
      if (notificationId)
        await Notifications.cancelScheduledNotificationAsync(
          notificationId,
        ).catch(() => undefined);
      setError((e as Error).message || "No se pudo programar el recordatorio.");
    } finally {
      setWorking(false);
    }
  }

  async function createStockReminder() {
    setError(null);
    setNotice(null);
    setWorking(true);
    try {
      await ensureNotificationPermission();
      if (!selectedProduct) throw new Error("Busca y selecciona un producto.");
      const threshold = Number(stockThreshold);
      if (!Number.isInteger(threshold) || threshold < 0)
        throw new Error(
          "El nivel de stock debe ser un número entero igual o mayor que cero.",
        );
      const title = stockReminderTitle.trim() || "Alerta de stock bajo";
      const message =
        stockReminderMessage.trim() || "Revisa la reposición de este producto.";
      const item: StockReminder = {
        id: reminderId(),
        kind: "stock",
        title,
        message,
        productId: selectedProduct.id,
        productName: selectedProduct.name,
        threshold,
        active: true,
        lastBelow: false,
        createdAt: new Date().toISOString(),
      };
      const saved = await updateLocalReminders((items) => [item, ...items]);
      setReminders(saved);
      const evaluated = await evaluateStockReminders(data);
      setReminders(evaluated);
      setNotice(
        usableStock(data, selectedProduct.id) <= threshold
          ? "El stock ya está en el nivel indicado; se generó la alerta local."
          : "Alerta activa. Avisará cuando el stock disponible llegue al nivel elegido.",
      );
      setSelectedProductId("");
      setProductSearch("");
      setStockThreshold("");
      setStockReminderTitle("");
      setStockReminderMessage("");
      await refreshReminderData();
    } catch (e) {
      setError((e as Error).message || "No se pudo crear la alerta de stock.");
    } finally {
      setWorking(false);
    }
  }

  async function cancelDateReminder(reminder: DateReminder) {
    setError(null);
    try {
      await Notifications.cancelScheduledNotificationAsync(
        reminder.notificationId,
      );
      const next = await updateLocalReminders((items) =>
        items.map((item) =>
          item.kind === "date" && item.id === reminder.id
            ? { ...item, status: "cancelled" }
            : item,
        ),
      );
      setReminders(next);
      await refreshReminderData();
    } catch (e) {
      setError((e as Error).message || "No se pudo cancelar el recordatorio.");
    }
  }

  async function toggleStockReminder(reminder: StockReminder) {
    setError(null);
    try {
      const next = await updateLocalReminders((items) =>
        items.map((item) =>
          item.kind === "stock" && item.id === reminder.id
            ? {
                ...item,
                active: !item.active,
                lastBelow: false,
                lastError: undefined,
              }
            : item,
        ),
      );
      const evaluated = await evaluateStockReminders(data);
      setReminders(evaluated.length ? evaluated : next);
      setNotice(
        reminder.active
          ? "Alerta de stock desactivada."
          : "Alerta de stock activada.",
      );
    } catch (e) {
      setError(
        (e as Error).message || "No se pudo actualizar la alerta de stock.",
      );
    }
  }

  function dateStatus(reminder: DateReminder) {
    if (reminder.status === "cancelled") return "Cancelado";
    if (
      reminder.status === "received" ||
      presentedIds.has(reminder.notificationId)
    )
      return "Recibido o visible en notificaciones";
    if (scheduledIds.has(reminder.notificationId)) return "Programado";
    if (Date.parse(reminder.scheduledAt) <= Date.now())
      return "Finalizó; Android no confirmó recepción";
    return "No aparece en la agenda de Android";
  }

  function stockStatus(reminder: StockReminder) {
    if (!reminder.active) return "Desactivada";
    if (reminder.lastError) return reminder.lastError;
    if (reminder.lastNotificationReceivedAt)
      return `Notificación recibida: ${new Date(reminder.lastNotificationReceivedAt).toLocaleString("es-PE")}`;
    if (
      reminder.lastNotificationId &&
      presentedIds.has(reminder.lastNotificationId)
    )
      return `Aviso visible en el dispositivo · stock ≤ ${reminder.threshold}`;
    if (reminder.lastTriggeredAt)
      return `Aviso generado: ${new Date(reminder.lastTriggeredAt).toLocaleString("es-PE")} · esperando que vuelva a superar el nivel para rearmarse`;
    return `Activa · avisará cuando el stock disponible sea ≤ ${reminder.threshold}`;
  }

  const permissionLabel = !notificationPermission
    ? "Consultando permiso..."
    : notificationPermission.granted
      ? "Permiso concedido"
      : notificationPermission.canAskAgain
        ? "Permiso pendiente"
        : "Bloqueado en los ajustes del dispositivo";

  return (
    <Page>
      <Heading
        eyebrow="STOCKMASTER / DISPOSITIVO"
        title="Funciones nativas"
        subtitle="Prueba ubicación, acelerómetro y avisos con permisos solicitados al usarlos."
      />
      <Card>
        <Text style={s.h2}>Ubicación GPS</Text>
        <Text style={s.sub}>
          Obtén la posición actual cuando la solicitas. La app no la guarda; al
          abrir Google Maps, comparte estas coordenadas con ese servicio.
        </Text>
        <Button
          title="Obtener ubicación actual"
          icon="navigate-outline"
          onPress={() => void locate()}
        />
        {position && (
          <View style={{ gap: 5 }}>
            <Text style={s.label}>
              Latitud: {position.coords.latitude.toFixed(6)}
            </Text>
            <Text style={s.label}>
              Longitud: {position.coords.longitude.toFixed(6)}
            </Text>
            <Text style={s.small}>
              Precisión aproximada: {Math.round(position.coords.accuracy ?? 0)}{" "}
              m
            </Text>
            <Button
              title="Ver ubicación en Google Maps"
              secondary
              icon="map-outline"
              onPress={() => void openGoogleMaps()}
            />
          </View>
        )}
      </Card>
      <Card>
        <Text style={s.h2}>Acelerómetro</Text>
        <Text style={s.sub}>
          Muestra el movimiento del teléfono en los tres ejes. La lectura se
          detiene al salir de esta pantalla.
        </Text>
        <Button
          title={sensorOn ? "Detener lectura" : "Iniciar lectura"}
          secondary
          onPress={toggleSensor}
        />
        {motion && (
          <Text style={s.label}>
            X {motion.x.toFixed(2)} g Y {motion.y.toFixed(2)} g Z{" "}
            {motion.z.toFixed(2)} g
          </Text>
        )}
      </Card>
      <Card>
        <Text style={s.h2}>Permiso de notificaciones</Text>
        <Text style={s.sub}>
          Estado: {permissionLabel}. Android usa el canal local de respaldo de
          Expo para evitar el error del canal personalizado.
        </Text>
        <Button
          title={
            notificationPermission &&
            !notificationPermission.granted &&
            !notificationPermission.canAskAgain
              ? "Abrir ajustes de notificaciones"
              : "Revisar / solicitar permiso"
          }
          secondary
          icon="notifications-outline"
          onPress={() => void manageNotificationPermission()}
        />
      </Card>
      <Card>
        <Text style={s.h2}>Recordatorio por fecha y hora</Text>
        <Text style={s.sub}>
          Personaliza el título, el mensaje y el momento. Se guarda en este
          dispositivo.
        </Text>
        <Field
          label="Título"
          value={reminderTitle}
          onChangeText={setReminderTitle}
          maxLength={60}
          placeholder="Ej. Revisar pedido"
        />
        <Field
          label="Mensaje"
          value={reminderMessage}
          onChangeText={setReminderMessage}
          maxLength={180}
          multiline
          placeholder="¿Qué necesitas recordar?"
        />
        <Field
          label="Fecha (AAAA-MM-DD)"
          value={reminderDate}
          onChangeText={setReminderDate}
          keyboardType="numbers-and-punctuation"
          placeholder="2026-11-20"
        />
        <Field
          label="Hora (HH:mm)"
          value={reminderTime}
          onChangeText={setReminderTime}
          keyboardType="numbers-and-punctuation"
          placeholder="14:30"
        />
        <Button
          title={working ? "Programando..." : "Programar recordatorio"}
          disabled={working}
          icon="time-outline"
          onPress={() => void createDateReminder()}
        />
      </Card>
      <Card>
        <Text style={s.h2}>Avisar cuando el stock llegue a...</Text>
        <Text style={s.sub}>
          Elige un producto y el nivel de stock disponible. Si ya está en ese
          nivel, la app avisa al crear la regla; después avisa cuando el stock
          cruce el límite.
        </Text>
        <Field
          label="Buscar producto"
          value={productSearch}
          onChangeText={(value) => {
            setProductSearch(value);
            setSelectedProductId("");
            setStockThreshold("");
          }}
          placeholder="Nombre o código"
        />
        {!selectedProduct &&
          matchingProducts.map((product) => (
            <Button
              key={product.id}
              title={`${product.name} · stock ${usableStock(data, product.id)} · mínimo ${product.minStock}`}
              secondary
              onPress={() => {
                setSelectedProductId(product.id);
                setProductSearch(product.name);
                setStockThreshold(String(product.minStock));
              }}
            />
          ))}
        {data.products.length === 0 && (
          <Text style={s.small}>
            Primero registra un producto para crear una alerta de stock.
          </Text>
        )}
        {selectedProduct && (
          <>
            <Text style={s.small}>
              Producto elegido: {selectedProduct.name} · stock disponible{" "}
              {usableStock(data, selectedProduct.id)}
            </Text>
            <Text style={s.small}>
              Se propone el mínimo de stock configurado para ese producto;
              puedes cambiarlo.
            </Text>
            <Field
              label="Avisar cuando el stock disponible sea menor o igual a"
              value={stockThreshold}
              onChangeText={setStockThreshold}
              keyboardType="number-pad"
              placeholder="Cantidad"
            />
            <Field
              label="Título de la notificación"
              value={stockReminderTitle}
              onChangeText={setStockReminderTitle}
              maxLength={60}
              placeholder="Alerta de stock bajo"
            />
            <Field
              label="Mensaje de ayuda"
              value={stockReminderMessage}
              onChangeText={setStockReminderMessage}
              maxLength={180}
              placeholder="Revisa si debes reponer el producto."
            />
            <Button
              title={working ? "Guardando..." : "Crear alerta de stock"}
              disabled={working}
              icon="add-circle-outline"
              onPress={() => void createStockReminder()}
            />
          </>
        )}
        <Text style={s.small}>
          Las reglas son locales a este dispositivo. Para detectar cambios,
          StockMaster debe estar activo; no son alertas push remotas.
        </Text>
      </Card>
      <Card>
        <Text style={s.h2}>Mis recordatorios</Text>
        <Text style={s.sub}>
          Consulta si cada aviso está programado, recibido, finalizado o
          esperando el nivel de stock.
        </Text>
        <Button
          title="Actualizar estado"
          secondary
          icon="refresh-outline"
          onPress={() =>
            void refreshReminderData()
              .then(() => evaluateStockReminders(data).then(setReminders))
              .catch((e) => setError((e as Error).message))
          }
        />
        {reminders.length === 0 && (
          <Text style={s.small}>Aún no has creado recordatorios.</Text>
        )}
        {dateReminders.map((reminder) => (
          <View
            key={reminder.id}
            style={{
              gap: 5,
              paddingVertical: 10,
              borderBottomWidth: 1,
              borderBottomColor: c.line,
            }}
          >
            <Text style={s.label}>{reminder.title}</Text>
            <Text style={s.small}>{reminder.message}</Text>
            <Text style={s.small}>
              {new Date(reminder.scheduledAt).toLocaleString("es-PE")} ·{" "}
              {dateStatus(reminder)}
            </Text>
            {reminder.status === "scheduled" &&
              scheduledIds.has(reminder.notificationId) && (
                <Button
                  title="Cancelar recordatorio"
                  secondary
                  onPress={() => void cancelDateReminder(reminder)}
                />
              )}
          </View>
        ))}
        {stockReminders.map((reminder) => {
          const productName =
            data.products.find((product) => product.id === reminder.productId)
              ?.name ?? reminder.productName;
          return (
            <View
              key={reminder.id}
              style={{
                gap: 5,
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: c.line,
              }}
            >
              <Text style={s.label}>
                {reminder.title} · {productName}
              </Text>
              <Text style={s.small}>
                Avisar con stock ≤ {reminder.threshold} ·{" "}
                {stockStatus(reminder)}
              </Text>
              {reminder.message && (
                <Text style={s.small}>{reminder.message}</Text>
              )}
              <Button
                title={reminder.active ? "Desactivar alerta" : "Activar alerta"}
                secondary
                onPress={() => void toggleStockReminder(reminder)}
              />
            </View>
          );
        })}
      </Card>
      <Card>
        <Text style={s.h2}>Aviso de prueba inmediato</Text>
        <Text style={s.sub}>
          Envía un aviso local ahora con el número de productos que necesitan
          reposición.
        </Text>
        <Button
          title="Enviar aviso de inventario"
          icon="notifications-outline"
          onPress={() => void sendTestNotification()}
        />
      </Card>
      <ErrorNotice message={error} />
      {notice && <Text style={s.small}>{notice}</Text>}
      {error && !error.includes("ajustes") && Platform.OS !== "web" && (
        <Button
          title="Abrir ajustes del dispositivo"
          secondary
          onPress={() => void Linking.openSettings()}
        />
      )}
      <Text style={s.small}>
        La ubicación usa permiso en primer plano; al abrir Maps se comparten las
        coordenadas con Google. El acelerómetro no solicita permiso del sistema.
        El escáner se abre desde Inicio.
      </Text>
    </Page>
  );
}

import { useTheme } from "../theme/Preferences";
import React, { useMemo } from "react";
import { Text, View, TouchableOpacity } from "react-native";
import { useNavigation } from "@react-navigation/native";
import {
  Page,
  Heading,
  Card,
  Section,
  ProductRow,
  MovementRow,
  Button,
  IconButton,
  Icon,
  useUI,
  Empty,
} from "../components/UI";
import { useInventory } from "../hooks/useInventory";
import { categories, usableStock, money } from "../domain/inventory";
import { useAuth } from "../context/AuthContext";
import { useInventorySync } from "../hooks/useInventorySync";

import { RootNavigation } from "../navigation/types";
export function DashboardScreen() {
  useInventorySync();
  const { colors: c, prefs } = useTheme();
  const s = useUI();

  const { data, isAdmin } = useInventory();
  const auth = useAuth();
  const nav = useNavigation<RootNavigation>();
  const stats = useMemo(
    () => ({
      units: data.products.reduce((n, p) => n + p.stock, 0),
      value: data.products.reduce((n, p) => n + p.stock * p.cost, 0),
      low: data.products.filter((p) => usableStock(data, p.id) <= p.minStock),
    }),
    [data],
  );
  const analytics = useMemo(() => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => {
      const start = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
      const movements = data.movements.filter((movement) => {
        const date = new Date(movement.createdAt);
        return date >= start && date < end;
      });
      return {
        label: start
          .toLocaleDateString("es-PE", { month: "short" })
          .replace(".", ""),
        entries: movements.filter((movement) => movement.type === "entrada")
          .length,
        outputs: movements.filter(
          (movement) => movement.type === "salida" || movement.type === "merma",
        ).length,
        total: movements.length,
      };
    });
    const categoryValues = categories.map((category) => ({
      category,
      value: data.products
        .filter((product) => product.category === category)
        .reduce((sum, product) => sum + product.stock * product.cost, 0),
    }));
    return {
      months,
      categoryValues,
      maxMonthly: Math.max(1, ...months.map((month) => month.total)),
      maxCategory: Math.max(1, ...categoryValues.map((item) => item.value)),
    };
  }, [data]);
  if (prefs.simplified)
    return (
      <Page>
        <Heading
          eyebrow="STOCKMASTER / MODO SIMPLE"
          title="¿Qué necesitas hacer?"
          subtitle="Elige una acción para comenzar."
          action={
            <IconButton
              icon="options-outline"
              label="Configuración"
              onPress={() => nav.navigate("Settings")}
            />
          }
        />
        <Button
          title="Buscar producto"
          icon="search-outline"
          onPress={() => nav.navigate("QuickMovement", {})}
        />
        <Button
          title="Agregar stock"
          icon="add-circle-outline"
          onPress={() => nav.navigate("QuickMovement", { type: "entrada" })}
        />
        <Button
          title="Retirar stock"
          icon="arrow-up-outline"
          onPress={() => nav.navigate("QuickMovement", { type: "salida" })}
        />
        <Button
          title="Escanear código"
          secondary
          icon="scan-outline"
          onPress={() => nav.navigate("Scanner")}
        />
        <Button
          title="Funciones del dispositivo"
          secondary
          icon="phone-portrait-outline"
          onPress={() => nav.navigate("DeviceCapabilities")}
        />
        <Card>
          <Text style={s.h2}>{stats.low.length} productos con stock bajo</Text>
          <Text style={s.sub}>
            Consulta lotes y vencimientos antes de despachar.
          </Text>
        </Card>
        <Button
          title="Más opciones"
          secondary
          onPress={() => nav.navigate("Settings")}
        />
      </Page>
    );
  return (
    <Page>
      <Heading
        eyebrow="STOCKMASTER / TU ALMACÉN"
        title="Todo bajo control."
        subtitle="Un vistazo a lo que mueve tu negocio."
        action={
          <IconButton
            icon="options-outline"
            label="Configuración"
            onPress={() => nav.navigate("Settings")}
          />
        }
      />
      <Card dark>
        <View style={s.row}>
          <Text style={{ color: "#B6D0C6", fontSize: 13 }}>
            {isAdmin
              ? "Valor del inventario · a costo"
              : "Existencias del almacén"}
          </Text>
          <Icon name="cube-outline" color={c.lime} />
        </View>
        {isAdmin && (
          <Text
            style={{
              color: "#fff",
              fontSize: 36,
              fontWeight: "700",
              letterSpacing: -1,
            }}
          >
            {money(stats.value)}
          </Text>
        )}
        <View
          style={[
            s.row,
            {
              borderTopWidth: 1,
              borderTopColor: "#35514A",
              paddingTop: 16,
              flexWrap: "wrap",
            },
          ]}
        >
          <View>
            <Text style={{ color: "#fff", fontSize: 22, fontWeight: "700" }}>
              {stats.units}
            </Text>
            <Text style={{ color: "#B6D0C6", fontSize: 12, marginTop: 4 }}>
              Unidades físicas
            </Text>
          </View>
          <View
            style={{
              backgroundColor: c.lime,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 20,
            }}
          >
            <Text style={{ color: c.dark, fontWeight: "700", fontSize: 12 }}>
              ●{" "}
              {auth.configured
                ? "Datos en servidor"
                : "Guardado en este dispositivo"}
            </Text>
          </View>
        </View>
      </Card>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Card>
            <Icon name="layers-outline" />
            <Text style={{ fontSize: 27, fontWeight: "800", color: c.ink }}>
              {data.products.length}
            </Text>
            <Text style={s.small}>Productos activos</Text>
          </Card>
        </View>
        <View style={{ flex: 1 }}>
          <Card>
            <Icon name="notifications-outline" color={c.warning} />
            <Text style={{ fontSize: 27, fontWeight: "800", color: c.ink }}>
              {stats.low.length}
            </Text>
            <Text style={s.small}>Por reponer</Text>
          </Card>
        </View>
      </View>
      {auth.configured && auth.workspace && (
        <Card>
          <Text style={s.h2}>{auth.workspace.name}</Text>
          <Text style={s.sub}>
            Sesión de{" "}
            {auth.workspace.role === "admin" ? "administrador" : "empleado"}.
            Los cambios se comparten con el equipo.
          </Text>
        </Card>
      )}
      <Section title="Movimiento mensual" />
      <Card>
        <Text style={s.sub}>
          Entradas y salidas registradas en los últimos seis meses.
        </Text>
        {analytics.months.map((month) => (
          <View
            key={month.label}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              marginTop: 12,
            }}
          >
            <Text style={[s.small, { width: 38 }]}>{month.label}</Text>
            <View
              style={{
                flex: 1,
                height: 12,
                borderRadius: 8,
                backgroundColor: c.mint,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  width: `${Math.max(month.total ? 5 : 0, (month.total / analytics.maxMonthly) * 100)}%`,
                  height: "100%",
                  backgroundColor: c.primary,
                  borderRadius: 8,
                }}
              />
            </View>
            <Text style={[s.small, { width: 28, textAlign: "right" }]}>
              {month.total}
            </Text>
          </View>
        ))}
      </Card>
      {isAdmin && (
        <>
          <Section title="Valor por categoría · soles" />
          <Card>
            <Text style={s.sub}>
              Valor calculado con el stock físico y el costo unitario.
            </Text>
            {analytics.categoryValues.map((item) => (
              <View key={item.category} style={{ marginTop: 13 }}>
                <View style={[s.row, { marginBottom: 6 }]}>
                  <Text style={s.label}>{item.category}</Text>
                  <Text style={s.label}>{money(item.value)}</Text>
                </View>
                <View
                  style={{
                    height: 8,
                    borderRadius: 8,
                    backgroundColor: c.mint,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${(item.value / analytics.maxCategory) * 100}%`,
                      height: "100%",
                      backgroundColor: c.primary,
                      borderRadius: 8,
                    }}
                  />
                </View>
              </View>
            ))}
          </Card>
        </>
      )}
      <Button
        title="Escanear producto"
        icon="scan-outline"
        onPress={() => nav.navigate("Scanner")}
      />
      <Card>
        <Text style={s.h2}>Funciones del dispositivo</Text>
        <Text style={s.sub}>
          Prueba GPS, acelerómetro y notificaciones locales.
        </Text>
        <Button
          title="Abrir capacidades"
          secondary
          icon="phone-portrait-outline"
          onPress={() => nav.navigate("DeviceCapabilities")}
        />
      </Card>
      {isAdmin && (
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Button
              secondary
              title="Nuevo producto"
              icon="add"
              onPress={() => nav.navigate("ProductForm")}
            />
          </View>
        </View>
      )}
      {isAdmin && (
        <Button
          title="Proveedores"
          secondary
          icon="business-outline"
          onPress={() => nav.navigate("Suppliers")}
        />
      )}
      {isAdmin && (
        <Button
          title="Reposición y compras"
          secondary
          icon="cart-outline"
          onPress={() => nav.navigate("Replenishment")}
        />
      )}
      <Button
        title="Ubicaciones QR"
        secondary
        icon="qr-code-outline"
        onPress={() => nav.navigate("Locations")}
      />
      {isAdmin && (
        <Button
          title="Reportes Excel / PDF"
          secondary
          icon="document-text-outline"
          onPress={() => nav.navigate("Reports")}
        />
      )}
      <Section title="Prioridad de reposición" />
      {stats.low.length ? (
        stats.low
          .slice(0, 3)
          .map((p) => (
            <ProductRow
              key={p.id}
              product={p}
              onPress={() => nav.navigate("ProductDetail", { id: p.id })}
            />
          ))
      ) : (
        <Empty
          title="Inventario saludable"
          detail="Todos tus productos superan su stock mínimo."
          icon="checkmark-circle-outline"
        />
      )}
      <Section title="Últimos movimientos" />
      {data.movements.length ? (
        data.movements
          .slice(0, 3)
          .map((m) => <MovementRow key={m.id} movement={m} />)
      ) : (
        <Card>
          <Text style={s.sub}>
            Tu actividad empieza aquí. Abre un producto y registra su primera
            entrada o salida.
          </Text>
        </Card>
      )}
    </Page>
  );
}

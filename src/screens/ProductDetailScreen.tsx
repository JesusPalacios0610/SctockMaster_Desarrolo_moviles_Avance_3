import { expired } from "../domain/warehouse";
import { useTheme } from "../theme/Preferences";
import React, { useState } from "react";
import { Text, View } from "react-native";
import { SvgXml } from "react-native-svg";
import qrcode from "qrcode-generator";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { RootStackParams } from "../navigation/types";
import {
  ProductPhoto,
  Page,
  Heading,
  Card,
  Button,
  ErrorNotice,
  Section,
  MovementRow,
  Icon,
  categoryIcon,
  useUI,
  Empty,
} from "../components/UI";
import { useInventory } from "../hooks/useInventory";
import { usableStock, isLow, money } from "../domain/inventory";
import { productQR } from "../domain/warehouse";
import { escapeHTML, shareHtml } from "../services/reportService";

export function ProductDetailScreen({
  route,
  navigation,
}: NativeStackScreenProps<RootStackParams, "ProductDetail">) {
  const { colors: c } = useTheme();
  const s = useUI();
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);

  const { data, isAdmin } = useInventory();
  const p = data.products.find((x) => x.id === route.params.id);
  if (!p)
    return (
      <Page>
        <Empty
          title="Producto no disponible"
          detail="Vuelve al inventario para seleccionar otro producto."
        />
      </Page>
    );
  const usable = usableStock(data, p.id);
  const history = data.movements.filter((m) => m.productId === p.id);
  const value = productQR(p.id);
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const svg = qr.createSvgTag(5, 20);
  async function exportLabel() {
    setLabelBusy(true);
    setLabelError(null);
    try {
      await shareHtml(
        `<!doctype html><html><head><meta charset="utf-8"/></head><body style="font-family:Arial;text-align:center;padding:35px"><h1>StockMaster · ${escapeHTML(p.code)}</h1><h2>${escapeHTML(p.name)}</h2><p>${escapeHTML(p.category)} · ${escapeHTML(p.unit)}</p>${svg}<p>${escapeHTML(value)}</p></body></html>`,
        "Etiqueta-producto",
      );
    } catch (e) {
      setLabelError((e as Error).message);
    } finally {
      setLabelBusy(false);
    }
  }
  return (
    <Page>
      <Heading
        eyebrow={p.category.toUpperCase()}
        title={p.name}
        subtitle={p.code}
      />
      <Card>
        <View style={s.row}>
          <ProductPhoto product={p} size={70} />
          <View style={{ alignItems: "flex-end" }}>
            <Text style={{ fontSize: 38, fontWeight: "800", color: c.ink }}>
              {p.stock}
            </Text>
            <Text style={s.small}>unidades físicas</Text>
          </View>
        </View>
        <Text
          style={{
            color: usable <= p.minStock ? c.warning : c.primary,
            fontWeight: "700",
          }}
        >
          {usable === 0
            ? "Agotado · requiere reposición"
            : usable <= p.minStock
              ? "Stock bajo · requiere reposición"
              : "Stock saludable"}
        </Text>
        {isAdmin && (
          <>
            <View style={s.row}>
              <Text style={s.sub}>Costo unitario</Text>
              <Text style={s.label}>{money(p.cost)}</Text>
            </View>
            <View style={s.row}>
              <Text style={s.sub}>Valor físico a costo</Text>
              <Text style={s.label}>{money(p.stock * p.cost)}</Text>
            </View>
          </>
        )}
        <View style={s.row}>
          <Text style={s.sub}>Stock mínimo</Text>
          <Text style={s.label}>{p.minStock} unid.</Text>
        </View>
        <View style={s.row}>
          <Text style={s.sub}>Recepción habitual / unidad</Text>
          <Text style={s.label}>
            {p.location} / {p.unit}
          </Text>
        </View>
      </Card>
      <Card>
        <Text style={s.h2}>Etiqueta QR del producto</Text>
        <Text style={s.sub}>
          Escanéala para abrir este producto directamente en StockMaster.
        </Text>
        <View
          style={{
            alignSelf: "center",
            padding: 12,
            backgroundColor: "#fff",
            borderRadius: 18,
          }}
        >
          <SvgXml xml={svg} width={190} height={190} />
        </View>
        <Text selectable style={s.small}>
          {p.code}
        </Text>
        <Button
          title={labelBusy ? "Preparando etiqueta…" : "Exportar etiqueta PDF"}
          secondary
          icon="print-outline"
          disabled={labelBusy}
          onPress={() => void exportLabel()}
        />
        <ErrorNotice message={labelError} />
      </Card>
      <Text style={s.sub}>
        Disponibles para salida:{" "}
        {data.lots
          .filter((l) => l.productId === p.id && !expired(l))
          .reduce((n, l) => n + l.quantity, 0)}{" "}
        unidades. Los lotes vencidos quedan bloqueados para despacho.
      </Text>
      <Button
        title="Ver lotes y ubicaciones"
        secondary
        icon="layers-outline"
        onPress={() => navigation.navigate("Lots", { id: p.id })}
      />
      <Button
        title="Registrar entrada"
        icon="arrow-down-outline"
        onPress={() =>
          navigation.navigate("MovementForm", { id: p.id, type: "entrada" })
        }
      />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button
            title="Salida"
            secondary
            icon="arrow-up-outline"
            onPress={() =>
              navigation.navigate("MovementForm", { id: p.id, type: "salida" })
            }
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title="Merma"
            secondary
            icon="remove-circle-outline"
            onPress={() =>
              navigation.navigate("MovementForm", { id: p.id, type: "merma" })
            }
          />
        </View>
      </View>
      {isAdmin && (
        <Button
          title="Editar producto"
          secondary
          icon="create-outline"
          onPress={() => navigation.navigate("ProductForm", { id: p.id })}
        />
      )}
      {isAdmin && (
        <Button
          title="Realizar conteo físico"
          secondary
          icon="clipboard-outline"
          onPress={() => navigation.navigate("Count", { id: p.id })}
        />
      )}
      {isAdmin && p.supplierId && (
        <Card>
          <Text style={s.label}>Proveedor habitual</Text>
          <Text style={s.sub}>
            {data.suppliers.find((x) => x.id === p.supplierId)?.name ??
              "Sin proveedor"}
          </Text>
          <Button
            title="Ver proveedor"
            secondary
            onPress={() =>
              navigation.navigate("SupplierForm", { id: p.supplierId })
            }
          />
        </Card>
      )}
      <Section title="Historial del producto" />
      {history.length ? (
        history.map((m) => <MovementRow key={m.id} movement={m} />)
      ) : (
        <Text style={s.sub}>
          Sin movimientos registrados. El stock inicial de los productos de
          demostración proviene del archivo JSON.
        </Text>
      )}
    </Page>
  );
}

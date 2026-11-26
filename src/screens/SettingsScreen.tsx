import React, { useState } from "react";
import { Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { RootNavigation } from "../navigation/types";
import { useTheme, Mode } from "../theme/Preferences";
import { useAuth } from "../context/AuthContext";
import { useInventory } from "../hooks/useInventory";
import {
  Page,
  Heading,
  Card,
  Chips,
  Button,
  ErrorNotice,
  useUI,
} from "../components/UI";
export function SettingsScreen() {
  const { prefs, setPrefs, error } = useTheme();
  const auth = useAuth();
  const { importLocalInventory } = useInventory();
  const s = useUI();
  const nav = useNavigation<RootNavigation>();
  const [saving, setSaving] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  async function change(x: Parameters<typeof setPrefs>[0]) {
    if (saving) return;
    setSaving(true);
    try {
      await setPrefs(x);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Page>
      <Heading
        eyebrow="STOCKMASTER / LOCAL"
        title="A tu manera"
        subtitle="Personaliza tu espacio de trabajo."
      />
      <Card>
        <Text style={s.h2}>Apariencia</Text>
        <View pointerEvents={saving ? "none" : "auto"}>
          <View style={{ gap: 8 }}>
            {(["Sistema", "Claro", "Oscuro"] as Mode[]).map((mode) => (
              <Button
                key={mode}
                title={mode}
                secondary={prefs.mode !== mode}
                disabled={saving}
                onPress={() => void change({ mode })}
              />
            ))}
          </View>
        </View>
        <Text style={s.sub}>Sistema sigue el tema de tu dispositivo.</Text>
      </Card>
      <Card>
        <Text style={s.h2}>Modo simplificado</Text>
        <Text style={s.sub}>
          Inicio con acciones claras, menos información en las listas y revisión
          guiada de movimientos. Puedes volver al modo completo en cualquier
          momento.
        </Text>
        <Button
          disabled={saving}
          title={
            prefs.simplified
              ? "Usar modo completo"
              : "Activar modo simplificado"
          }
          onPress={() => void change({ simplified: !prefs.simplified })}
        />
      </Card>
      <Card>
        <Text style={s.h2}>Accesibilidad</Text>
        <Text style={s.sub}>
          Los textos admiten el tamaño configurado en tu dispositivo. Los
          controles tienen etiquetas para lectores de pantalla y los estados
          incluyen texto, además del color.
        </Text>
      </Card>
      {auth.configured && auth.workspace && (
        <Card>
          <Text style={s.h2}>Equipo de {auth.workspace.name}</Text>
          <Text style={s.sub}>
            Tu rol:{" "}
            {auth.workspace.role === "admin" ? "Administrador" : "Empleado"}.
            {auth.workspace.role === "admin"
              ? " El administrador configura productos, proveedores, compras y ubicaciones."
              : " El empleado consulta el inventario y registra entradas, salidas y mermas."}
          </Text>
          {auth.workspace.role === "admin" && (
            <>
              <Text style={s.label}>Código para invitar empleados</Text>
              <Text selectable style={[s.h2, { letterSpacing: 2 }]}>
                {auth.workspace.inviteCode ?? "Cargando código…"}
              </Text>
              <Text style={s.small}>
                Comparte el código con el empleado. Al crear su cuenta, debe
                ingresarlo para acceder al mismo almacén.
              </Text>
              <Button
                title={
                  inviteBusy ? "Renovando…" : "Renovar código de invitación"
                }
                secondary
                disabled={inviteBusy}
                onPress={() => {
                  setInviteBusy(true);
                  setInviteError(null);
                  void auth
                    .rotateInvite()
                    .catch((e) => setInviteError((e as Error).message))
                    .finally(() => setInviteBusy(false));
                }}
              />
              <ErrorNotice message={inviteError} />
              {(auth.workspace.members ?? []).map((member) => (
                <Text key={member.id} style={s.small}>
                  {member.email} ·{" "}
                  {member.role === "admin" ? "Administrador" : "Empleado"}
                </Text>
              ))}
              <Text style={[s.h2, { marginTop: 12 }]}>
                Pasar datos locales a la nube
              </Text>
              <Text style={s.small}>
                Si este almacén todavía está vacío, puedes importar el
                inventario guardado en este dispositivo. No reemplaza datos que
                ya existan en el servidor.
              </Text>
              <Button
                title={importing ? "Importando…" : "Importar inventario local"}
                secondary
                disabled={importing}
                onPress={() => {
                  setImporting(true);
                  setImportMessage(null);
                  void importLocalInventory()
                    .then(() =>
                      setImportMessage(
                        "Inventario importado al espacio de trabajo.",
                      ),
                    )
                    .catch((e) => setImportMessage((e as Error).message))
                    .finally(() => setImporting(false));
                }}
              />
              <Text style={s.small}>{importMessage}</Text>
            </>
          )}
        </Card>
      )}
      <ErrorNotice message={error} />
      <Button
        title="Capacidades del dispositivo"
        secondary
        onPress={() => nav.navigate("DeviceCapabilities")}
      />
      <Button
        title="Ubicaciones QR"
        secondary
        onPress={() => nav.navigate("Locations")}
      />
      {(!auth.configured || auth.user?.role === "admin") && (
        <>
          <Button
            title="Reposición sugerida"
            secondary
            onPress={() => nav.navigate("Replenishment")}
          />
          <Button
            title="Órdenes de compra"
            secondary
            onPress={() => nav.navigate("Orders")}
          />
        </>
      )}
      {(!auth.configured || auth.user?.role === "admin") && (
        <Button
          title="Reportes Excel / PDF"
          secondary
          onPress={() => nav.navigate("Reports")}
        />
      )}
      {(!auth.configured || auth.user?.role === "admin") && (
        <>
          <Button
            title="Proveedores"
            secondary
            onPress={() => nav.navigate("Suppliers")}
          />
          <Button
            title="Nuevo producto"
            secondary
            onPress={() => nav.navigate("ProductForm")}
          />
        </>
      )}
      {auth.configured ? (
        <Card>
          <Text style={s.h2}>Cuenta del inventario</Text>
          <Text style={s.sub}>
            Sesión protegida por el servidor para{" "}
            {auth.user?.email ?? "tu cuenta"}. El inventario se sincroniza con
            la API configurada.
          </Text>
          <Button
            title="Cerrar sesión"
            secondary
            onPress={() => void auth.logout()}
          />
        </Card>
      ) : (
        <Card>
          <Text style={s.h2}>Inventario local</Text>
          <Text style={s.sub}>
            Los datos se guardan en este dispositivo. Los reportes no son copias
            restaurables.
          </Text>
        </Card>
      )}
    </Page>
  );
}

import React, { useState } from "react";
import { Text } from "react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/Preferences";
import {
  Button,
  Card,
  ErrorNotice,
  Field,
  Heading,
  Page,
  useUI,
} from "../components/UI";

export function LoginScreen() {
  const auth = useAuth();
  const { colors: c } = useTheme();
  const s = useUI();
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  async function submit() {
    try {
      if (creating)
        await auth.register(
          email.trim(),
          password,
          workspaceName.trim(),
          inviteCode.trim(),
        );
      else await auth.login(email.trim(), password);
    } catch {
      // AuthContext exposes the message and keeps this form available to retry.
    }
  }

  return (
    <Page>
      <Heading
        eyebrow="STOCKMASTER / API"
        title={creating ? "Crea tu cuenta" : "Inicia sesión"}
        subtitle="Tu inventario se guarda en el servidor configurado y se valida con un token de sesión."
      />
      <Card dark>
        <Text style={[s.h2, { color: c.onPrimary }]}>Acceso protegido</Text>
        <Text style={[s.sub, { color: "#EAF3EE" }]}>
          Crea una cuenta para esta demostración o vuelve a ingresar con tu
          correo.
        </Text>
      </Card>
      <Field
        label="Correo electrónico"
        placeholder="nombre@empresa.com"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      {creating && (
        <>
          <Text style={s.sub}>
            Sin invitación crearás un almacén como administrador. Si recibiste
            un código, ingresarás como empleado al almacén existente.
          </Text>
          <Field
            label="Nombre del almacén"
            placeholder="Ej. Bodega San José"
            value={workspaceName}
            onChangeText={setWorkspaceName}
            maxLength={80}
          />
          <Field
            label="Código de invitación (opcional)"
            placeholder="Se deja vacío para crear un almacén"
            value={inviteCode}
            onChangeText={(value) => setInviteCode(value.toUpperCase())}
            autoCapitalize="characters"
          />
        </>
      )}
      <Field
        label="Contraseña"
        placeholder={creating ? "Mínimo 10 caracteres" : "Tu contraseña"}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete={creating ? "new-password" : "current-password"}
      />
      <ErrorNotice message={auth.error} />
      <Button
        title={
          auth.loading ? "Conectando..." : creating ? "Crear cuenta" : "Entrar"
        }
        disabled={auth.loading || !email.trim() || !password}
        onPress={() => void submit()}
      />
      <Button
        title={creating ? "Ya tengo una cuenta" : "Crear cuenta nueva"}
        secondary
        disabled={auth.loading}
        onPress={() => setCreating(!creating)}
      />
      <Text style={s.small}>
        El token se guarda de forma segura en el dispositivo y el servidor
        revisa su firma y vencimiento en cada solicitud.
      </Text>
    </Page>
  );
}

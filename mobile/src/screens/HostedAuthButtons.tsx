import { identity } from "@illamhelp/shared-types/messages/identity";
import type { JSX } from "react";
import { Image, Text, View } from "react-native";
import { TouchableRipple } from "react-native-paper";
import { AppButton } from "../components";
import { hostedPasswordReset, hostedSocialMethods, type HostedMethod } from "../hosted-auth";
import { useAppTheme } from "../theme-context";

import googleLight from "../../assets/auth/google-sign-in-light.png";
import googleDark from "../../assets/auth/google-sign-in-dark.png";
import facebookLogo from "../../assets/auth/facebook-logo.png";

export function HostedAuthButtons({ busy, password, onStart }: {
  busy: boolean;
  password: boolean;
  onStart: (method: HostedMethod) => Promise<void>;
}): JSX.Element {
  const theme = useAppTheme();
  const start = (method: HostedMethod) => () => { void onStart(method); };
  return (
    <View style={{ gap: 8 }}>
      {password ? <AppButton wrapLabel label={busy ? identity.signingIn : identity.withPassword} onPress={start("password")}
        disabled={busy} testID="auth-hosted-password" /> : null}
      {hostedSocialMethods.includes("google") ? (
        <TouchableRipple borderless disabled={busy} onPress={start("google")} accessibilityRole="button"
          accessibilityLabel={identity.google} accessibilityState={{ disabled: busy }} testID="auth-hosted-google"
          style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center", borderRadius: theme.radii.pill }}>
          <Image source={theme.mode === "dark" ? googleDark : googleLight} resizeMode="contain"
            accessible={false} style={{ width: 180, height: 40, maxWidth: "100%" }} />
        </TouchableRipple>
      ) : null}
      {hostedSocialMethods.includes("facebook") ? (
        <TouchableRipple borderless disabled={busy} onPress={start("facebook")} accessibilityRole="button"
          accessibilityLabel={identity.facebook} accessibilityState={{ disabled: busy }} testID="auth-hosted-facebook"
          style={{ alignSelf: "flex-start", maxWidth: "100%", minHeight: 44, borderRadius: theme.radii.pill,
            borderWidth: 1, borderColor: "#747775", backgroundColor: "#fff", justifyContent: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Image source={facebookLogo} accessible={false} style={{ width: 20, height: 20 }} />
            <Text style={{ color: "#1f1f1f", fontSize: 14, fontWeight: "600", flexShrink: 1 }}>{identity.facebook}</Text>
          </View>
        </TouchableRipple>
      ) : null}
      {password && hostedPasswordReset ? <AppButton wrapLabel label={identity.reset} variant="ghost" onPress={start("reset")}
        disabled={busy} testID="auth-hosted-reset" /> : null}
    </View>
  );
}

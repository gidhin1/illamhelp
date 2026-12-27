import type { ComponentProps, JSX } from "react";
import { Pressable, Text } from "react-native";
import type { Checkbox } from "react-native-paper";
import { Square, SquareCheck } from "lucide-react-native";
import { useAppTheme } from "./theme-context";

// Paper's native accessibilityState.checked does not reach the DOM in Expo Web.
// Keep one focusable control for both the label and the check mark.
export function PolicyAgreement({
  label, status, onPress, disabled, testID, labelStyle, style
}: ComponentProps<typeof Checkbox.Item>): JSX.Element {
  const { colors } = useAppTheme();
  const checked = status === "checked";
  const Mark = checked ? SquareCheck : Square;
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={label} aria-checked={checked}
      disabled={disabled} onPress={onPress} testID={testID}
      style={[{ flexDirection: "row", alignItems: "center", gap: 8, opacity: disabled ? 0.6 : 1 }, style]}>
      <Mark size={22} color={colors.ink} aria-hidden />
      <Text style={[{ color: colors.ink, flex: 1 }, labelStyle]}>{label}</Text>
    </Pressable>
  );
}

import type { PluginIconProps } from "@getpaseo/plugin";
import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, View } from "react-native";

/** A round status dot; `blink` pulses it, for work in progress. */
export function StatusDot({ size, color, blink = false }: { size: number; color: string; blink?: boolean }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    opacity.setValue(1);
    if (!blink) return;
    const native = Platform.OS !== "web";
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.25, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
        Animated.timing(opacity, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [blink, opacity]);
  return <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity }} />;
}

/** A dot as a Paseo icon component (for badges), centered in the icon's box. */
function dotIcon(blink: boolean) {
  return function DotIcon({ size, color }: PluginIconProps) {
    return (
      <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
        <StatusDot size={Math.max(6, Math.round(size * 0.55))} color={color} blink={blink} />
      </View>
    );
  };
}

export const DotIcon = dotIcon(false);
export const BlinkingDotIcon = dotIcon(true);

import type { PluginIconProps } from "@getpaseo/plugin";
import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, View } from "react-native";

/** A turning three-quarter ring, like Lucide's LoaderCircle. Works as a Paseo icon component. */
export function Spinner({ size, color }: PluginIconProps) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const ring = Math.round(size * 0.78);
  const stroke = Math.max(1.5, size / 8);
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Animated.View
        style={{
          width: ring,
          height: ring,
          borderRadius: ring / 2,
          borderWidth: stroke,
          borderColor: color,
          borderRightColor: "transparent",
          transform: [{ rotate }],
        }}
      />
    </View>
  );
}

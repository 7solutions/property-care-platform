import { useColorScheme } from "react-native";
import { themes, type Theme } from "./theme";

/** Current theme from the system colour scheme. */
export function useTheme(): Theme {
  return useColorScheme() === "dark" ? themes.dark : themes.light;
}

import { tailwindNames } from "@pcp/shared/design-tokens";
import { createCn } from "cn/config";

/**
 * Merge Tailwind classes, knowing the design-token names, so that e.g. text-label
 * (type) and text-ink (colour) are not treated as conflicting.
 */
export const cn = createCn({
  extend: {
    theme: {
      color: [...tailwindNames.color],
      text: [...tailwindNames.text],
      spacing: [...tailwindNames.spacing],
      radius: [...tailwindNames.radius],
    },
  },
});

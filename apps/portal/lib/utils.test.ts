import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn with design tokens", () => {
  it("keeps a type token and a colour token together", () => {
    expect(cn("text-label text-ink")).toBe("text-label text-ink");
    expect(cn("text-body", "text-ink-muted")).toBe("text-body text-ink-muted");
  });

  it("lets a later token of the same kind win", () => {
    expect(cn("text-body text-label")).toBe("text-label");
    expect(cn("text-ink text-danger")).toBe("text-danger");
    expect(cn("bg-surface bg-surface-raised")).toBe("bg-surface-raised");
    expect(cn("rounded-md rounded-pill")).toBe("rounded-pill");
    expect(cn("h-control-height h-touch-target")).toBe("h-touch-target");
  });
});

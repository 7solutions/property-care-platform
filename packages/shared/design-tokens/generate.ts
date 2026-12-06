/**
 * Generates the design tokens package from docs/design-system/tokens.json.
 *
 *   pnpm tokens:generate
 *
 * Writes tokens.css (CSS variables, light and dark), tailwind.css (Tailwind v4 theme)
 * and index.ts (typed export). Never edit those files by hand (CLAUDE.md, rule 11).
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { format, resolveConfig } from "prettier";
import { z } from "zod";

const here = dirname(fileURLToPath(import.meta.url));
export const tokensJsonPath = resolve(here, "../../../docs/design-system/tokens.json");
export const outputDir = here;

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "expected a #RRGGBB colour");
const px = z.string().regex(/^\d+px$/, "expected a pixel value such as 16px");
const em = z.string().regex(/^-?\d*\.?\d+em$/, "expected an em value such as -0.02em");
const tokenName = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, "expected kebab-case");
const sized = z.array(z.object({ name: tokenName, value: px, usage: z.string() }));

const tokensSchema = z.object({
  name: z.string(),
  version: z.number(),
  color: z.object({
    themes: z.tuple([z.object({ id: z.literal("light") }), z.object({ id: z.literal("dark") })]),
    tokens: z.array(
      z.object({
        name: tokenName,
        value: z.object({ light: hex, dark: hex }),
        usage: z.string(),
      }),
    ),
  }),
  type: z.object({
    families: z.object({ sans: z.string() }),
    groups: z.array(
      z.object({
        name: z.string(),
        family: z.literal("sans"),
        styles: z.array(
          z.object({
            name: tokenName,
            fontSize: px,
            lineHeight: px,
            fontWeight: z.number().int(),
            letterSpacing: em.optional(),
          }),
        ),
      }),
    ),
  }),
  spacing: z.object({ tokens: sized }),
  radius: z.object({ tokens: sized }),
  size: z.object({ tokens: sized }),
});

export type TokensFile = z.infer<typeof tokensSchema>;

const HEADER =
  "Generated from docs/design-system/tokens.json by `pnpm tokens:generate`. Do not edit.";

const toPx = (value: string) => Number.parseInt(value, 10);
const toEm = (value: string) => Number.parseFloat(value);
const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const stripPrefix = (name: string, prefix: string) => {
  if (!name.startsWith(prefix)) throw new Error(`Token "${name}" must start with "${prefix}"`);
  return name.slice(prefix.length);
};

function checkUnique(names: string[], group: string) {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`Duplicate ${group} token "${name}"`);
    seen.add(name);
  }
}

function typeStyles(tokens: TokensFile) {
  return tokens.type.groups.flatMap((group) => group.styles);
}

function buildTokensCss(tokens: TokensFile): string {
  const colors = tokens.color.tokens;
  const colorVars = (theme: "light" | "dark") =>
    colors.map((c) => `  --${c.name}: ${c.value[theme]};`).join("\n");
  const sizedVars = [...tokens.spacing.tokens, ...tokens.radius.tokens, ...tokens.size.tokens]
    .map((t) => `  --${t.name}: ${t.value};`)
    .join("\n");
  const typeVars = typeStyles(tokens)
    .map((s) =>
      [
        `  --text-${s.name}: ${s.fontSize};`,
        `  --text-${s.name}--line-height: ${s.lineHeight};`,
        `  --text-${s.name}--font-weight: ${s.fontWeight};`,
        s.letterSpacing ? `  --text-${s.name}--letter-spacing: ${s.letterSpacing};` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n");

  return `/* ${HEADER} */

/* Light theme is the default; dark follows the system unless <html class="light"> forces light,
   and <html class="dark"> forces dark. */
:root {
  color-scheme: light;
${colorVars("light")}

${sizedVars}

  --font-family-sans: ${tokens.type.families.sans};
${typeVars}
}

@media (prefers-color-scheme: dark) {
  :root:not(.light) {
    color-scheme: dark;
${colorVars("dark").replace(/^/gm, "  ")}
  }
}

.dark {
  color-scheme: dark;
${colorVars("dark")}
}
`;
}

function buildTailwindCss(tokens: TokensFile): string {
  const colors = tokens.color.tokens.map((c) => `  --color-${c.name}: var(--${c.name});`);
  const spacing = tokens.spacing.tokens.map(
    (t) => `  --spacing-${stripPrefix(t.name, "space-")}: ${t.value};`,
  );
  const sizes = tokens.size.tokens.map((t) => `  --spacing-${t.name}: ${t.value};`);
  const radii = tokens.radius.tokens.map(
    (t) => `  --radius-${stripPrefix(t.name, "radius-")}: ${t.value};`,
  );
  const text = typeStyles(tokens).flatMap((s) => [
    `  --text-${s.name}: ${s.fontSize};`,
    `  --text-${s.name}--line-height: ${s.lineHeight};`,
    `  --text-${s.name}--font-weight: ${s.fontWeight};`,
    ...(s.letterSpacing ? [`  --text-${s.name}--letter-spacing: ${s.letterSpacing};`] : []),
  ]);

  return `/* ${HEADER} */
/* Tailwind v4 theme: bg-surface, text-ink-muted, p-4, rounded-lg, h-control-height, text-body. */
@import "./tokens.css";

/* Colours switch with the theme, so utilities reference the CSS variables. */
@theme inline {
${colors.join("\n")}
  --font-sans: var(--font-family-sans);
}

/* Theme-independent values. */
@theme {
${[...spacing, ...sizes, ...radii, ...text].join("\n")}
}
`;
}

function buildTypeScript(tokens: TokensFile): string {
  const colorObject = (theme: "light" | "dark") =>
    tokens.color.tokens.map((c) => `    ${camel(c.name)}: "${c.value[theme]}",`).join("\n");
  const space = tokens.spacing.tokens
    .map((t) => `  ${stripPrefix(t.name, "space-")}: ${toPx(t.value)},`)
    .join("\n");
  const radius = tokens.radius.tokens
    .map((t) => `  ${camel(stripPrefix(t.name, "radius-"))}: ${toPx(t.value)},`)
    .join("\n");
  const size = tokens.size.tokens.map((t) => `  ${camel(t.name)}: ${toPx(t.value)},`).join("\n");
  const typography = typeStyles(tokens)
    .map(
      (s) =>
        `  ${camel(s.name)}: { fontSize: ${toPx(s.fontSize)}, lineHeight: ${toPx(s.lineHeight)}, ` +
        `fontWeight: ${s.fontWeight}, letterSpacingEm: ${s.letterSpacing ? toEm(s.letterSpacing) : 0} },`,
    )
    .join("\n");

  return `// ${HEADER}
// Numbers are pixels (density-independent points in React Native).

export const themeNames = ["light", "dark"] as const;
export type ThemeName = (typeof themeNames)[number];

export const colors = {
  light: {
${colorObject("light")}
  },
  dark: {
${colorObject("dark")}
  },
} as const;

export type ColorToken = keyof (typeof colors)["light"];
export type ThemeColors = Record<ColorToken, string>;

export const space = {
${space}
} as const;

export type SpaceToken = keyof typeof space;

export const radius = {
${radius}
} as const;

export const size = {
${size}
} as const;

export const fontFamily = {
  sans: ${JSON.stringify(tokens.type.families.sans)},
} as const;

export const typography = {
${typography}
} as const;

export type TypographyToken = keyof typeof typography;

/** Tailwind theme names (bg-<color>, text-<text>, p-<spacing>, rounded-<radius>), e.g. for class merging. */
export const tailwindNames = {
  color: ${JSON.stringify(tokens.color.tokens.map((c) => c.name))},
  text: ${JSON.stringify(typeStyles(tokens).map((s) => s.name))},
  spacing: ${JSON.stringify([
    ...tokens.spacing.tokens.map((t) => stripPrefix(t.name, "space-")),
    ...tokens.size.tokens.map((t) => t.name),
  ])},
  radius: ${JSON.stringify(tokens.radius.tokens.map((t) => stripPrefix(t.name, "radius-")))},
} as const;
`;
}

export function parseTokens(raw: unknown): TokensFile {
  const tokens = tokensSchema.parse(raw);
  checkUnique(
    tokens.color.tokens.map((t) => t.name),
    "colour",
  );
  checkUnique(
    [...tokens.spacing.tokens, ...tokens.radius.tokens, ...tokens.size.tokens].map((t) => t.name),
    "spacing/radius/size",
  );
  checkUnique(
    typeStyles(tokens).map((s) => s.name),
    "type",
  );
  return tokens;
}

/** Returns file name -> formatted content. */
export async function generateDesignTokens(raw: unknown): Promise<Record<string, string>> {
  const tokens = parseTokens(raw);
  const files: Record<string, string> = {
    "tokens.css": buildTokensCss(tokens),
    "tailwind.css": buildTailwindCss(tokens),
    "index.ts": buildTypeScript(tokens),
  };
  const formatted: Record<string, string> = {};
  for (const [name, source] of Object.entries(files)) {
    const filepath = resolve(outputDir, name);
    const options = (await resolveConfig(filepath)) ?? {};
    formatted[name] = await format(source, { ...options, filepath });
  }
  return formatted;
}

export async function readTokensJson(): Promise<unknown> {
  return JSON.parse(await readFile(tokensJsonPath, "utf8"));
}

async function main() {
  const files = await generateDesignTokens(await readTokensJson());
  for (const [name, content] of Object.entries(files)) {
    await writeFile(resolve(outputDir, name), content, "utf8");
    console.log(`wrote packages/shared/design-tokens/${name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}

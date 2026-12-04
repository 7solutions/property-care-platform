# Pazikuća — design system

Pazikuća looks after empty houses in Bosnia and Herzegovina for owners who live abroad. The product is trust made visible: regular visits, photos, clear costs. The design is calm, practical and warm — a well-kept house, not a tech gadget. One green, a warm off-white ground, one typeface, soft rounded cards.

"Pazikuća" is a working name; when the final name is chosen only the logo files and the `title` change, not the tokens.

This system covers three products that must look like one family: the owner mobile app, the field technician app and the admin portal, plus the marketing website.

## Content fundamentals

**Language.** User interface text is Bosnian (Latin script) first, then German and English. Code, tokens and docs are English. Never hard-code UI text; it lives in translation files.

**Voice.** Plain, calm, concrete. The owner is far away and slightly worried; every screen answers "is my house all right, and what does it cost?"

- Lead with the state, then the detail: "Sve je u redu" · "Senzori provjereni prije 5 minuta".
- Name things by what the owner knows: "Kotlovnica", "Ventil bojlera kaplje", not internal codes.
- Money always with currency and context: "78 € · iznad vašeg limita od 50 €".
- Dates in full where they matter: "Utorak, 8. decembar, 10:00".
- Verb-first buttons, sentence case: "Najavi dolazak", "Odobri 78 €", "Objavi izvještaj vlasniku".
- No exclamation marks, no emoji, no urgency tricks. Alarms are calm and specific: "Curenje vode · kotlovnica", then what was done.

**Do:** "1 trošak čeka vaše odobrenje" · "Nijedan trošak bez vašeg odobrenja".
**Don't:** "Hitno!!!", "Super ponuda", vague "Greška".

## Visual foundations

### Colour

- `surface` (#F6F5F1) is the ground everywhere; `surface-raised` (white) carries cards, tables and inputs. Contrast between the two does the work borders would otherwise do.
- `brand` (#1F5C4A, deep green) is the only identity colour. Use it for the primary action (at most one per screen), the active navigation item, links and the "Sve je u redu" status card. On a brand fill, text is `on-brand`, secondary text `brand-tint`.
- `ink` is also the fill of the dark secondary call to action (e.g. "Najavi dolazak"), with `on-ink` text.
- Status colours carry meaning only, never decoration:
  - `success` — a reading is normal, a checklist item passed.
  - `warning` / `warning-soft` / `warning-line` — a finding, a quote waiting for approval.
  - `danger` / `danger-soft` / `danger-ink` — a critical alarm, Reject, destructive actions.
  - `info` / `info-soft` — in progress, inspections.
- `whatsapp` is only for WhatsApp contact buttons.
- Every text token's note says which grounds it is legible on; all pairs meet 4.5:1 in both themes. Status is never shown by colour alone: pair it with a word or an icon (✓, !).

### Type

One family: **Inter** (Google Fonts, weights 400, 500, 600, 700, 800), falling back to the system UI font.

- `display` 52/56 800 and `heading-xl` 36/42 800 — marketing pages only.
- `heading-lg` 26/32 700 — portal page titles. `heading-md` 20/26 — section and card titles. `heading-sm` 17/24 — card titles in apps.
- `body` 15/22 for most text; `body-sm` 14/20 in tables and lists; `body-lg` 17/26 for marketing paragraphs.
- `label` 13/18 600 for field labels and nav; `caption` 12/16 for timestamps and secondary lines (always `ink-muted`).
- `metric` 30/36 700 for dashboard KPIs; `reading` 22/28 700 for sensor values ("12,4 °C").
- Numbers use the Bosnian format: decimal comma, dot for thousands ("1.706 €", "12,4 °C").

### Space and layout

- 4 px base: `space-1` … `space-20`. Cards pad `space-4` (mobile) or `space-5` (portal); screens pad `space-5` (mobile) or `space-8` (portal).
- Mobile apps: one column, bottom navigation with four tabs, primary button full width at `button-height` (52 px).
- Admin portal: side navigation `nav-width` (240 px) and fluid content; tables in a card with an `overflow-x: auto` wrapper; it must still work on a tablet.
- Marketing site: max content width 1200 px, sections `space-20` apart on desktop, stacking to one column on phones.
- Touch targets are at least `touch-target` (44 px).

### Shape and depth

- `radius-lg` (14 px) is the default shape for cards, banners and mobile buttons; `radius-md` (10 px) for inputs, portal buttons and photo tiles; `radius-xl` (20 px) for large marketing cards; `radius-pill` for status pills and chips.
- No shadows. Depth comes from `surface-raised` on `surface` and from `line` hairlines. No gradients.

### Imagery

Real photos from real visits (rooms, boiler rooms, yards) are the proof the service exists. Show them in 4:3 tiles with `radius-md`, labelled with the room name. Never use stock photos of smiling families or generic houses. Until real photos exist, use neutral grey tiles with the room name.

## Iconography

Stroke icons on a 24 px grid, 1.8 px stroke (2–2.2 px for small or active icons), round caps and joins, drawn with `currentColor` so they take the text colour. Lucide icons match this style and are the default set in code. Use icons beside words, not instead of them; icon-only buttons need an `aria-label`.

## Logo

- **Mark:** a house outline in white on a `brand` rounded square (`assets/Logos/pazikuca-mark.svg`). App icon, favicon, avatar.
- **Mono mark:** the house outline in `currentColor` for use on brand or photo backgrounds.
- **Logo:** mark plus the word "Pazikuća" in Inter 800, `ink` (`assets/Logos/pazikuca-logo.svg`).
- Keep clear space of at least half the mark's height around it. Never recolour the square to another hue, stretch it or put the full-colour mark on a busy photo.
- This is a placeholder identity until the final name; a designer can replace the mark without changing the tokens.

## Core components (built in code)

Components live in the product code (`apps/portal`, `apps/mobile`), built from these tokens. Their rules:

- **Button.** Primary: `brand` fill, `on-brand` text, at most one per screen. Secondary: `surface-raised` with `line-strong` border and `ink` text. Dark CTA: `ink` fill, `on-ink` text. Destructive: `danger` text on `surface-raised`, or `danger` fill for irreversible actions. Height 52 px (apps) / 42 px (portal), `radius-lg` / `radius-md`.
- **Card.** `surface-raised`, `radius-lg`, padding `space-4`/`space-5`, no border, no shadow. Card title `heading-sm` or `label` in `ink-muted` above a value.
- **House status card.** `brand` fill, white check in a translucent circle, "Sve je u redu" in `heading-sm`, detail in `brand-tint`. With an open alarm it becomes `danger-soft` with `danger-ink` text.
- **Sensor tile.** Card with `caption` label, `reading` value and a one-line state in `success`, `warning` or `danger`.
- **Status pill.** `radius-pill`, `caption` 600, padding 3×8 px: Completed (`brand-soft`/`brand`), Scheduled (`surface-sunken`/`ink-muted`), In progress (`info-soft`/`info`), Urgent (`danger-soft`/`danger`), Awaiting approval (`warning-soft`/`warning`).
- **Banner.** `warning-soft` fill, `warning-line` border, `radius-lg`, icon + one line + chevron. Used for pending approvals.
- **Input.** `surface-raised`, 1 px `line-strong`, `radius-md`, height 42 px, label above in `label`.
- **Bottom navigation (apps).** `surface-raised`, top hairline `line`, four items, active item `brand` with heavier icon stroke.
- **Side navigation (portal).** `surface-raised`, active item on `brand-soft` with `brand` text, counters as pills (`danger` for alarms, `warning` for quotes).
- **Focus.** Every interactive element shows a 2 px `focus-ring` outline with 2 px offset.

## Using this system in code

- Tokens become CSS variables with the same names (`--brand`, `--surface-raised`, `--radius-lg`, `--space-4`) and are mapped into the Tailwind theme (`bg-surface`, `text-ink-muted`, `rounded-lg`). The dark theme switches the variables under a `.dark` class or `prefers-color-scheme`.
- In the repository the source of truth is `packages/shared/design-tokens` generated from this `tokens.json`; never type hex values or pixel sizes into components.
- Reference screens: the owner app, admin portal and website mockups on the "Mockup aplikacije za lastnike" canvas.

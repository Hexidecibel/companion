# Themes

Two kinds:

- **The classic six** (Midnight, Ocean, Forest, Warm, Rose, Graphite) are CSS: `web/src/styles/variables.css`, `theme-tokens.css`, and the generated `flair-tokens.css`. They stay pixel for pixel as they are.
- **Compiled themes** are data. A `ThemeSpec` (`web/src/themes/spec.ts`) has six colours and a few choices from closed lists. `compileTheme(spec)` turns it into about 330 CSS variables, set as style properties on `<html>` (or on a preview card) with the class `theme-custom`.

A spec is never CSS. `validateSpec` is the only way in: closed lists, numbers, `#rrggbb`; name and description are shown as text and never reach a variable.

## Files

| File in `web/` | What it does |
|---|---|
| `src/themes/spec.ts` | type, lists, `validateSpec` |
| `src/themes/compile.ts` | `compileTheme(spec)`: pure, about 1 ms, no DOM; loaded only when a theme needs it |
| `src/themes/contrast.ts`, `color.ts` | readability rules, OKLCH and WCAG maths |
| `src/themes/flairTokens.ts` | the Flair formulas, shared with the classic six (`node scripts/gen-flair-tokens.mjs` writes their CSS) |
| `src/themes/texture.ts`, `fonts.ts` | textures made by our code; font stacks |
| `src/themes/apply.ts` | on the page (`applyTheme`, `clearTheme`), on a card (`themeScope`), first-paint cache |
| `src/context/ThemeContext.tsx` | `setCustomTheme`, `previewTheme`, `custom` |
| `src/styles/theme-custom.css` | the few rules a variable cannot express; every selector has `.theme-custom` |

## Looking at a theme

- `cd web && npm run dev`, then `/web/dev/theme-lab.html`: any spec live, whole page and cards. Not part of any build.
- `bin/theme-shots --spec web/e2e/theme-shots/samples.json --audit --out <dir>`: real screens, and the contrast of all text as painted.
- `bin/theme-shots --textures`: paints every texture and compares its extreme pixels with what the contrast tests assume.
- `bin/theme-shots --ref` and `node web/scripts/check-classic-css.mjs`: the classic six are unchanged.

## A new variable

Every colour, corner and font in a stylesheet is a variable (`themeTokens.test.ts`). Add it to `theme-tokens.css` with the classic value, and set it in `compile.ts`: `compile.test.ts` fails until both are done. Text on a new kind of background: see the pair list below, usually nothing to do.

## Readability rules

A theme that breaks a rule is corrected (lightness moves, hue stays), never refused.

| What | At least |
|---|---|
| main text on page, surfaces, bubbles, cards, inputs | 7:1 |
| secondary text; text on buttons in every state, at every point of a gradient; terminal and code | 4.5:1 |
| muted text, line numbers, edges of inputs and buttons, status dots, ANSI black and bright black | 3:1 |

These hold over the texture's strongest pixel with the Flair glow on top. Outside the rules: disabled controls, the short sheen that crosses a button, and colours a terminal program chooses as its own background.

**Which pairs are checked** (`src/themes/__tests__/cssPairs.ts`): read from the stylesheets, not written by hand, about 350 different ones.

- A rule with `color` and `background`: that pair, tints blended over each surface below.
- A rule with only `color`: on every surface of its part of the app (page, panels of Herald/review/agents/setup, terminal, user bubble, diff, code).
- A rule with only `background` (hover, active, selected): with the text colour of the rule it modifies.
- Text painted with a gradient: every stop. Gradients behind text: stops and the points between them.
- `EXTRA`: text that inherits its colour across components (search hits, selected and waiting rows, changed words in a diff, the hold button, terminal colours). `SKIP`: what is not text, each with its reason.

The tests do their own colour maths (`wcag.ts`), so a mistake in `contrast.ts` cannot hide. 250 random specs run in the fast tests, 5,000 in `contrast.slow.test.ts`.

**Status colours** keep their hue in every theme (OKLCH): waiting 60-95, error 10-35, running 135-165. If an accent is within 25 degrees of one, that status gets a shape as well: a ring around its dot, a thick edge on the Yes or No button.

**Cards that ask for something** (approval, question, plan, trust, auto mode) are a solid colour, without texture or motion. Commands are in the mono font.

**Cheap and calm**: no `backdrop-filter`, no animated filters, only `transform` and `opacity` move. Reduced motion stops motion; forced colours turn textures off. The terminal stays dark in light themes, because programs print colours made for a dark window.

## First paint

The script in `web/index.html` paints a compiled theme before the app loads, from `companion_theme_cache` in localStorage. That text could be damaged or tampered with, so it is not CSS but a JSON map of names to values. Each name must look like one of our variables and each value must be made of plain characters and a few known functions; the only address allowed is an inline SVG. It is set through `style.setProperty`, which cannot open a new rule. All or nothing: one bad entry, a missing one, or another spec, and the page starts in Midnight until the app has compiled the theme again.

The cache carries a hash of the compiler and the variable files, put into the page and the app by `vite.config.ts`. After an update that changes any of them the old cache is ignored, so versions never mix. The cache is not copied to the app's own store.

No Content-Security-Policy applies: `csp` is `null` in `desktop/src-tauri/tauri.conf.json` (desktop, Android, iOS), and the daemon sends none. If one is added it needs `style-src 'unsafe-inline'`, `img-src data:`, `font-src 'self'`, and the hash of the inline script.

## Fonts

Bundled from `@fontsource` (exact versions), Latin, weights 400 and 600, `font-display: swap`, all under the **SIL Open Font License 1.1** (the `LICENSE` file is in each package). The browser fetches a file only when a theme uses it; nothing comes from a font server. Limits: 80 KB per theme, 400 KB in total (now at most 43 KB and 175 KB).

| `font` | Family | Package |
|---|---|---|
| `mono` | JetBrains Mono | `@fontsource/jetbrains-mono` |
| `humanist` | Source Sans 3 | `@fontsource/source-sans-3` |
| `grotesk` | Space Grotesk | `@fontsource/space-grotesk` |
| `rounded` | Nunito | `@fontsource/nunito` |
| `serif` | Source Serif 4 | `@fontsource/source-serif-4` |
| `system` | the device's own | none |

In CSS they are called "Companion Mono" and so on: the classic font lists already name JetBrains Mono and would change otherwise. Other scripts (Cyrillic, Greek, Chinese ...) come from the system fonts next in the list.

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
| `src/themes/presets/` | the hand-made themes (`styled.json`) and their groups: Styled, Light, Showpieces |
| `src/themes/families.ts`, `endless.ts` | Endless: families with hand-tuned ranges; `themeFromSeed`, `EndlessFeed`, `themeLike`, filters |
| `src/themes/kept.ts`, `daily.ts`, `cards.ts` | "Yours"; "New look every day"; the variables of a preview card |
| `src/themes/tweak.ts`, `code.ts` | darker, calmer, wilder, more like this, `threeOf(answer)`; `cmp1:` codes |
| `src/services/themeMaker.ts` | which server makes themes, asking it |
| `src/components/themes/` | gallery, the bar while trying, the Settings section; styles in `src/styles/theme-gallery.css` |
| `src/themes/scenes/` | the living backgrounds: `layer.ts` (the one canvas and its limits), `gl.ts`, `common.ts` (shared shader parts), a file per scene, `still.ts` (pictures for the cards, one shared context off the page, drawn only while nothing scrolls) |
| `src/themes/scene.ts` | the small door to them in the main bundle; `src/hooks/useSceneMood.ts` tells it "working" and "turn ended" |
| `src/utils/loadPart.ts`, `src/components/themes/ThemeBoundary.tsx` | a theme file that fails to load: one retry, a short message, never the whole app |
| `src/utils/moment.ts` | is this a bad moment to change the look? (an open approval, question, plan or trust card; the screen was touched) |
| `src/themes/sceneGuard.ts` | after a crash with a scene running, scenes stand still until turned on again |
| `src/styles/theme-custom.css` | the few rules a variable cannot express; every selector has `.theme-custom` |

## Looking at a theme

- `cd web && npm run dev`, then `/web/dev/theme-lab.html`: any spec live, whole page and cards. Not part of any build.
- `bin/theme-shots --spec web/e2e/theme-shots/samples.json --audit --out <dir>`: real screens, and the contrast of all text as painted.
- `bin/theme-shots --textures`: paints every texture and compares its extreme pixels with what the contrast tests assume.
- `bin/theme-shots --ref` and `node web/scripts/check-classic-css.mjs`: the classic six are unchanged.

- `--state hover,active,focus` with `--audit`: buttons and links while hovered, pressed and focused.
- `bin/theme-shots --broken [dir]`: every theme file missing in turn, fonts missing, a morning with an open approval, a crashed scene, an old daemon, two servers.
- `bin/theme-shots --sheet out.png --seed 7` (or `--presets`, `--like nebula`, `--filter neon,dark`): contact sheets for judging taste.
- `bin/theme-shots --gallery [dir]`: uses the gallery and try-on on the real app, then measures speed and memory.

## Gallery and trying a theme

`eventBus.emit('open-themes', {})` opens the gallery from anywhere, `{ shuffle: true }` starts flipping through Endless at once. `ThemeStudioHost` in `App.tsx` is always there; everything else loads when needed.

- Trying calls `previewTheme` and saves nothing. Only Keep saves, so back, a reload or a crash brings the old theme back.
- The bar is a row of its own under the app (`data-theme-bar` on `<html>`), never on top of it: the message field and approvals stay free.
- Android back: what is open in the app closes first, then the trial, then the gallery.
- Only the rows near the window exist (about 20 cards). Cards are compiled in pieces of 4 ms in idle time, the last 90 are remembered.
- Full storage: Keep says there is no room, and the old theme stays, also after a reload.
- Undo after Adjust gives back the entry it changed and touches no other.
- The gallery covers the app and does not say when a session starts to need the user (Settings is the same; in `todo.md`).
- A group without themes is not shown. A new hand-made theme: add it to `styled.json`; `presets.test.ts` checks it.

## Scenes

A scene is a WebGL1 fragment shader behind the app, for dark themes only (light ones ignore `scene`). Showpieces: `presets/showpieces.json`. `SceneLayer` holds at most one canvas, below everything, without pointer events.

| Limit (`LIMITS` in `layer.ts`) | |
|---|---|
| Size | half the device's resolution, never over 640,000 pixels |
| Frames | 30 a second; 15 after 10 s without input |
| No frames | page hidden, gallery open |
| Held | while typing or scrolling on a slow device |
| One still frame | Flair off, reduced motion, WebGL drawn by the processor |
| Frames late for 3 s | resolution x0.7, then x0.5, then it stands still; remembered for that scene only |
| Page died while a scene ran | still picture, said once, can be turned on again (`companion_scene_start`, `companion_scenes_paused`) |
| No scene, the still gradient stays | no WebGL, no 32-bit precision, context lost (until it is back), forced colours |

Subtle is half as fast and dimmer. The mood is only "any session works" (a little brighter) and "a turn ended" (one pulse over 4 s, at most every 10 s). Never content, and nothing for "needs you".

**Readability.** No channel of a scene passes `SCENE_CAP` (0.86): the last line of the shared shader clamps it, whatever the scene, the mood or the pulse does. No text lies on the scene itself, only on sheets (`--scene-panel`, `--scene-row`, `--scene-head`), and `compile.ts` checks text on those sheets over the brightest scene. New text on the open page needs such a sheet: `--audit` treats the page as also being as bright as `SCENE_CAP` and finds what has none.

**A new scene**: a file with `code` (`vec3 scene(vec2 frag)`, linear light) and `still` (the second that looks best), a line in `scenes/index.ts`, the id in `SCENES` (`spec.ts`) and `ENDLESS_SCENES`. Compose around `uFocus` (the middle of the chat on a wide window), use `uSeed` for variety, no `sin` hashes (phones), loops of constant length. Hide edges finer than a pixel: the picture is drawn at half size.

- `bin/theme-shots --scenes strip <theme> out.png`: frames at several seconds and seeds, and the app over them. `raw`: only frames; `clip`: a film of the app.
- `bin/theme-shots --scenes check`: every limit above in a real browser. `measure`: brightest pixel, flashes, time per frame. `perf`, `hidden`: scrolling on a slowed processor; processor time while hidden.
- `/web/dev/scene-lab.html?theme=borealis&live` with the dev server. Without a graphics chip scenes stand still; `localStorage.companion_scene_software = '1'` lets them move.

## Endless

A seed gives a theme: family (weighted), one of its colour plans, then values within the family's ranges. `isGoodTheme` refuses mud, clashes and dullness, then the next draw is taken. The feed refuses a theme too close to the last 12. About one theme in eight has a scene; the Moving filter shows only those.

Dark families spread their page colours over all hues, each scene has its own list of hues that suit it (`SCENE_HUES`), and the feed also refuses a neighbour with the same idea (`sameIdea`) or a name used lately.

**A change to `families.ts`, `endless.ts` or `random()` changes what existing seeds look like.** The change of 2026-12-24 was the last free one: after the first release a seed somebody mentions, or a feed somebody is scrolling, would change under them. Nothing breaks (kept themes are full specs), but do it on purpose. After such a change make sheets with new seeds, open them, and count what you would really keep (at least 9 in 10).

"New look every day" decides once, at the first opening of a later local day after 30 minutes away, and offers Undo once. It does nothing that day while a card waits for an answer or once the screen was touched. Off by default.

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

**Told apart in every theme** (`APART` in `compile.ts`, `lookalikes()` in the tests): Yes, Yes always and No, and working, waiting and error, differ in OKLab by at least 0.08 (amber and red text 0.065). "Always" and "working" leave the accent when it is too close and take a second ink or a grey. Waiting is always amber, and error dots are square.

**Cards that ask for something** (approval, question, plan, trust, auto mode) are a solid colour, without texture or motion. Commands are in the mono font.

**Cheap and calm**: no `backdrop-filter`, no animated filters, only `transform` and `opacity` move. Reduced motion stops motion; forced colours turn textures off. The terminal stays dark in light themes, because programs print colours made for a dark window.

## First paint

The script in `web/index.html` paints a compiled theme before the app loads, from `companion_theme_cache` in localStorage. That text could be damaged or tampered with, so it is not CSS but a JSON map of names to values. Each name must look like one of our variables and each value must be made of plain characters and a few known functions; the only address allowed is an inline SVG. It is set through `style.setProperty`, which cannot open a new rule. All or nothing: one bad entry, a missing one, or another spec, and the page starts in Midnight until the app has compiled the theme again.

The cache carries a hash of the compiler and the variable files, put into the page and the app by `vite.config.ts`. After an update that changes any of them the old cache is ignored, so versions never mix. The cache is not copied to the app's own store.

No Content-Security-Policy applies: `csp` is `null` in `desktop/src-tauri/tauri.conf.json` (desktop, Android, iOS), and the daemon sends none. If one is added it needs `style-src 'unsafe-inline'`, `img-src data:`, `font-src 'self'`, and the hash of the inline script.

## Fonts

Bundled from `@fontsource` (exact versions), Latin, weights 400 and 600, `font-display: swap`, all under the **SIL Open Font License 1.1** (the build ships each licence as `licences/<font>.txt`). The browser fetches a file only when a theme uses it; nothing comes from a font server. Limits: 80 KB per theme, 400 KB in total (now at most 43 KB and 175 KB).

| `font` | Family | Package |
|---|---|---|
| `mono` | JetBrains Mono | `@fontsource/jetbrains-mono` |
| `humanist` | Source Sans 3 | `@fontsource/source-sans-3` |
| `grotesk` | Space Grotesk | `@fontsource/space-grotesk` |
| `rounded` | Nunito | `@fontsource/nunito` |
| `serif` | Source Serif 4 | `@fontsource/source-serif-4` |
| `system` | the device's own | none |

In CSS they are called "Companion Mono" and so on: the classic font lists already name JetBrains Mono and would change otherwise. Other scripts (Cyrillic, Greek, Chinese ...) come from the system fonts next in the list.

## Making a theme

"Make one" in the gallery (or "Make a theme" in Settings): describe it, or paste a code. Three cards appear; nothing changes on the app and nothing is saved until "Keep". `ThemeMaker.tsx`, `ThemeAdjust.tsx` and `ThemeSheet.tsx`.

**The daemon** (`daemon/src/theme/`): `theme_status`, `theme_generate { prompt, base?, avoid? }` and `theme_cancel`. `protocol.ts` is mirrored in `web/src/types/theme.ts`, and `spec.ts` is a byte-for-byte copy of `web/src/themes/spec.ts`; `themeProtocolMirror.test.ts` keeps both pairs the same.

- One call through Herald's provider and model (`HeraldService.ask`), no config of its own. The answer is JSON in plain text, because the provider layer cannot force a tool call; this works the same for Anthropic and OpenAI-compatible servers.
- Limits: 300 characters, one request at a time per daemon, 20 calls an hour (in memory), 30 seconds with a real abort, Herald's monthly budget (checked before; also counts failed, invalid and broken-off calls, the last by estimate). A second call is made only when the first held no usable theme.
- The description and the key are never logged. Sandboxes behave like the rest of Herald.
- The answer is untrusted: `readThemes` and `validateSpec` on the daemon, `validateSpec` again in the app. Only colours, closed lists and a cleaned name get through. The worst an order in a description can do is an odd theme.

**The app** (`threeOf`): makes light themes' buttons deep enough (tan and honey become terracotta, olive becomes leaf green), repairs what the taste rules refuse, and brings near-duplicates apart, first by another lightness, then by an offline neighbour. No second paid call. Colourless themes stay colourless. Darker, Calmer, Wilder and More like this are offline and free.

**Which server:** the one chosen in the list, else the one Herald speaks from, else the first that can. The page names it and the AI provider. An old daemon, no provider, a used-up budget or no connection each give a sentence; codes and Endless work anyway.

**Codes:** `cmp1:` + base64url of the spec without its id. Spaces, line breaks and words around it are fine. A read code gets an id of its own.

**Checks:** `described.test.ts` replays ten real answers. `bin/theme-shots --maker [dir]` uses the page like a person (no cost). For real answers: `bin/herald-sandbox --instance probe start` (with a short private `TMUX_TMPDIR`), `node daemon/scripts/theme-probe.js --out x.json --max 5 "..."` (about half a cent each on Haiku), `bin/theme-shots --sheet x.png --described x.json`, and stop the probe.

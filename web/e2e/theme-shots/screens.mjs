/**
 * The reference screens. `open(page, size)` brings the freshly loaded app to the
 * screen; `ready` must be visible before the picture is taken (a missing one is
 * an error, never a blank picture; readyNNN = only at that width). Heights are tall where the content is long,
 * so one picture shows all of it.
 */
import { FILE_PATHS } from './fixtures.mjs';

/** extra: only when asked for by name. */
export const SIZES = {
  390: { height: 844, mobile: true }, 1280: { height: 800, mobile: false },
  320: { height: 568, mobile: true, extra: true }, 360: { height: 740, mobile: true, extra: true }, 430: { height: 932, mobile: true, extra: true },
  820: { height: 1180, mobile: false, touch: true, extra: true }, 1024: { height: 768, mobile: false, touch: true, extra: true },
};

async function openSession(page, { mobile }) {
  if (mobile) await page.locator('.mission-tile__name', { hasText: 'orchard' }).first().click();
  else await page.locator('.sidebar [class*="session"]', { hasText: 'orchard' }).last().click();
  await page.locator('.session-header').waitFor();
}

export const SCREENS = {
  list: { storage: { companion_others_open: '1' }, ready: ['text=lighthouse', 'text=ferry', '.status-dot, .mission-tile__dot'] },
  // The phone's first screen with Others open.
  overview: { sizes: ['390'], storage: { companion_others_open: '1' }, ready: ['text=Which storage should the tide tables use?'], heights: { 390: 1300 } },
  chat: { open: openSession, storage: { 'hideTools:orchard': '0' }, ready: ['.msg-bubble-user', 'text=Every row has a picker', '.tool-card'],
    ready1280: ['.agents-nav__badge--alert'], heights: { 390: 3200, 1280: 2700 } },
  terminal: {
    async open(page, size) { await openSession(page, size); await page.locator('.session-header-btn', { hasText: 'Terminal' }).click(); },
    ready: ['.terminal-output', 'text=true colour pink'],
  },
  approval: { open: openSession, ready: ['.msg-approval-prompt', 'text=rm -rf dist'] },
  question: { open: openSession, ready: ['text=Which harbours should be included', 'text=Ferry dock'] },
  plan: { open: openSession, ready: ['.plan-card', 'text=No, keep planning'] },
  review: {
    async open(page, size) { await openSession(page, size);
      if (!size.mobile) return page.locator('.rv-strip button', { hasText: 'Review' }).first().click();
      await page.locator('.phone-row .session-header-tools-btn').click();
      await page.locator('.header-overflow-item', { hasText: 'Review' }).first().click();
    },
    ready: ['[class*="rv-"] >> text=deploy.yml'], heights: { 390: 1600, 1280: 1400 },
  },
  agents: {
    async open(page) { await page.locator('.agents-nav').first().click(); },
    ready: ['text=Fetch the harbour data', 'text=Check the crew list'], ready1280: ['.agents-nav__badge--alert'],
  },
  file: { file: FILE_PATHS.file, open: openFile, ready: ['.file-viewer-line .hljs-keyword'] },
  diff: { file: FILE_PATHS.diff, open: openFile, ready: ['.file-viewer-diff-line.added'] },
  settings: {
    async open(page, { mobile }) { await page.locator(mobile ? '.mobile-settings-btn:not(.mobile-new-btn)' : '.sidebar-settings-btn').click(); },
    ready: ['.ts-now .tc-btn', 'text=Garden tablet'], heights: { 390: 2900, 1280: 2700 },
  },
  // A chat before its first message: the most of a living background there is to see.
  empty: { extra: true, open: openSession, ready: ['.msg-list-empty', '.input-bar'] },
  // extra: only when asked for by name (they are not in the reference folder).
  gallery: { extra: true, open: openGallery, ready: ['.tg-card .tc-btn'], heights: { 390: 1700, 1280: 1200 } },
  trying: {
    extra: true,
    async open(page, size) { await openGallery(page, size); await page.locator('.tg-card', { hasText: 'Blueprint' }).click(); await page.locator('.tb').waitFor(); },
    ready: ['.tb-buttons', 'text=lighthouse'],
  },
  herald: {
    query: '?heraldDemo=1',
    storage: { herald_setup: JSON.stringify({ onboarded: true }) },
    // The demo opens Herald by itself.
    async open(page) { await page.locator('.herald-launcher--open').first().waitFor({ state: 'attached' }); },
    ready: ['text=Two sessions are waiting on you'], heights: { 390: 1700, 1280: 1500 },
  },
};

async function openGallery(page, size) {
  await SCREENS.settings.open(page, size);
  await page.getByRole('button', { name: 'All themes' }).click();
  await page.locator('.tg-card').first().waitFor();
}

async function openFile(page, size) {
  await openSession(page, size);
  await page.locator('.file-tab').first().click();
}

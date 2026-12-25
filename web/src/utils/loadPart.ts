/**
 * Loads a part of the app that is a file of its own (`() => import(...)`), with
 * one more try after a moment. Rejects when that fails too: a page left open
 * while the server got a new build asks for files that are gone, and only a
 * reload helps. Callers must handle that; nothing here may reach the error page.
 */
const WAIT_MS = 400;

/** Style files that did not arrive. Vite asks for each only once, so a later import() would "work" without its styles. */
const lost = new Set<string>();

const styles = (href: string) => new Promise<void>((done, fail) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.onload = () => { lost.delete(href); done(); };
  link.onerror = () => { link.remove(); fail(new Error(`Styles could not be loaded: ${href}`)); };
  document.head.appendChild(link);
});

async function once<T>(load: () => Promise<T>): Promise<T> {
  await Promise.all([...lost].map(styles));
  try {
    return await load();
  } catch (err) {
    const css = /Unable to preload CSS for (\S+)/.exec(String((err as Error)?.message))?.[1];
    if (css) {
      // Vite's own tag stays behind, dead.
      document.querySelectorAll(`link[rel="stylesheet"][href="${CSS.escape(css)}"]`).forEach((l) => l.remove());
      lost.add(css);
    }
    throw err;
  }
}

export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await once(load);
  } catch {
    await new Promise((go) => setTimeout(go, WAIT_MS));
    return once(load);
  }
}

export type Theme = 'dark' | 'light';

// The signed-in pages follow this choice; the public pages keep the night sky (see index.css).
const THEME_KEY = 'lyra-theme';
const THEME_COLORS: Record<Theme, string> = { dark: '#05070c', light: '#f5f7fb' };

const listeners = new Set<() => void>();

function parse(value: string | null | undefined): Theme {
  return value === 'light' ? 'light' : 'dark';
}

export function readStoredTheme(): Theme {
  try {
    return parse(localStorage.getItem(THEME_KEY));
  } catch {
    return 'dark';
  }
}

export function getTheme(): Theme {
  return parse(document.documentElement.dataset.theme);
}

/** Paints the page in `theme`. Saves it too unless `save` is false (at boot it's already saved). */
export function applyTheme(theme: Theme, save = true): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
  if (save) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage blocked: the choice lasts until the page is reloaded.
    }
  }
  listeners.forEach((notify) => notify());
}

/** Another tab changed the theme: follow it here too. */
function onStorage(event: StorageEvent) {
  if (event.key === THEME_KEY) applyTheme(parse(event.newValue), false);
}

export function subscribeTheme(notify: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

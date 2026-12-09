import { useSyncExternalStore } from 'react';
import { applyTheme, getTheme, subscribeTheme } from '../lib/theme';
import type { Theme } from '../lib/theme';

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  return [theme, applyTheme];
}

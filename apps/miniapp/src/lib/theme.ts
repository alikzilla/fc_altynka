import { APP_THEMES, type AppTheme } from '@altynka/core';

const CACHE_KEY = 'altynka:theme';

/** Чёрная и белая — строгая палитра поверх тёмной и светлой схемы: все правила светлой темы работают и для белой. */
const SCHEME: Record<AppTheme, 'dark' | 'light'> = { dark: 'dark', light: 'light', black: 'dark', white: 'light' };
const MONO = new Set<AppTheme>(['black', 'white']);

/** Фон каждой темы — им красятся шапка, фон и нижняя панель Telegram. */
export const THEME_BACKGROUND: Record<AppTheme, string> = { dark: '#08090b', light: '#f4f2f7', black: '#000000', white: '#ffffff' };

const isTheme = (value: string | null | undefined): value is AppTheme => (APP_THEMES as readonly string[]).includes(value ?? '');

export function getTheme(): AppTheme {
  const root = document.documentElement;
  const light = root.dataset.theme === 'light';
  if (root.dataset.palette === 'mono') return light ? 'white' : 'black';
  return light ? 'light' : 'dark';
}

/** Пишет тему в атрибуты `<html>`; ничего не сохраняет и никого не оповещает. */
export function paintTheme(theme: AppTheme): void {
  const root = document.documentElement;
  root.dataset.theme = SCHEME[theme];
  if (MONO.has(theme)) root.dataset.palette = 'mono';
  else delete root.dataset.palette;
  root.style.colorScheme = SCHEME[theme];
}

export function applyTheme(theme: AppTheme): void {
  paintTheme(theme);
  try {
    localStorage.setItem(CACHE_KEY, theme);
  } catch {
    // Telegram/browser privacy settings can disable storage; the active choice still applies.
  }
  window.dispatchEvent(new Event('altynka:theme'));
}

export function initializeTheme(): void {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(CACHE_KEY);
  } catch {
    // Account data can hydrate the preference after the first render.
  }
  applyTheme(isTheme(cached) ? cached : 'dark');
}

import { useSyncExternalStore } from 'react';
import { APP_THEMES, clubById, type AppTheme, type ClubId } from '@altynka/core';
import { CLUB_VARIABLES, clubVariables } from './clubTheme';

const CACHE_KEY = 'altynka:theme';
const CLUB_CACHE_KEY = 'altynka:club';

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

export function getClubId(): ClubId | null {
  return clubById(document.documentElement.dataset.club)?.id ?? null;
}

/** Выставляет или убирает клубные переменные на <html>; тема должна быть уже выставлена. */
function paintClub(id: ClubId | null): void {
  const root = document.documentElement;
  const club = clubById(id);
  for (const name of CLUB_VARIABLES) root.style.removeProperty(name);
  if (!club) {
    delete root.dataset.club;
    return;
  }
  root.dataset.club = club.id;
  for (const [name, value] of Object.entries(clubVariables(club, SCHEME[getTheme()]))) root.style.setProperty(name, value);
}

export function applyClub(id: ClubId | null): void {
  const club = clubById(id);
  paintClub(club?.id ?? null);
  try {
    if (club) localStorage.setItem(CLUB_CACHE_KEY, club.id);
    else localStorage.removeItem(CLUB_CACHE_KEY);
  } catch {
    // Storage may be disabled; the club still applies for this session.
  }
  window.dispatchEvent(new Event('altynka:theme'));
}

export function applyTheme(theme: AppTheme): void {
  paintTheme(theme);
  paintClub(getClubId());
  try {
    localStorage.setItem(CACHE_KEY, theme);
  } catch {
    // Telegram/browser privacy settings can disable storage; the active choice still applies.
  }
  window.dispatchEvent(new Event('altynka:theme'));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('altynka:theme', onChange);
  return () => window.removeEventListener('altynka:theme', onChange);
}

export function useClubId(): ClubId | null {
  return useSyncExternalStore(subscribe, getClubId, () => null);
}

export function initializeTheme(): void {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(CACHE_KEY);
  } catch {
    // Account data can hydrate the preference after the first render.
  }
  let club: string | null = null;
  try {
    club = localStorage.getItem(CLUB_CACHE_KEY);
  } catch {
    // Without storage the club arrives with the account.
  }
  const id = clubById(club)?.id ?? null;
  if (id) document.documentElement.dataset.club = id;
  applyTheme(isTheme(cached) ? cached : 'dark');
}

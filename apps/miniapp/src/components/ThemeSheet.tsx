import { APP_THEMES, appThemeLabel, type AppTheme } from '@altynka/core';
import { ActionSheet } from './ActionSheet';
import { Icon } from './Icon';

/** Четыре темы плитками с превью; нажатие сразу применяет тему, шторка остаётся открытой для сравнения. */
export function ThemeSheet({ theme, busy, onPick, onClose }: { theme: AppTheme; busy: boolean; onPick: (theme: AppTheme) => void; onClose: () => void }) {
  return <ActionSheet title="Тема" onClose={onClose} className="theme-sheet">
    <div className="theme-tiles">{APP_THEMES.map(key => <button key={key} type="button" className="theme-tile" aria-pressed={key === theme} disabled={busy && key !== theme}
      onClick={() => { if (key !== theme) onPick(key); }}>
      <span className={`theme-preview theme-preview-${key}`} aria-hidden="true"><i /><i /></span>
      <span className="theme-tile-name">{appThemeLabel[key]}<span className="theme-tile-mark" aria-hidden="true">{key === theme && <Icon name="check" />}</span></span>
    </button>)}</div>
  </ActionSheet>;
}

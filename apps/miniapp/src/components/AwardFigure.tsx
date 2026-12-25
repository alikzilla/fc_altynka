/**
 * Силуэты легенд для номинаций: настоящие фигуры, вырезанные из фото
 * (`public/art/awards`, источники, авторы и лицензии — в LICENSE.md там же). SVG служит маской, цвет — цвет награды.
 */
export const AWARD_FIGURES = {
  courtois: { w: 200, h: 139.8, who: 'Тибо Куртуа в прыжке' },
  twigt: { w: 200, h: 168.5, who: 'Подкат' },
  iniesta: { w: 200, h: 128.2, who: 'Андрес Иньеста с футболкой в руке', cut: true },
  mbappe: { w: 200, h: 135.9, who: 'Килиан Мбаппе празднует гол', cut: true },
  neymar: { w: 97, h: 200, who: 'Неймар празднует гол' },
  messi: { w: 97.9, h: 200, who: 'Лионель Месси, пальцы в небо' },
  ronaldo: { w: 138, h: 200, who: 'Криштиану Роналду после «сиу»' },
} as const;
export type AwardFigureKey = keyof typeof AWARD_FIGURES;

/** Фото обрезано по пояс у Мбаппе и Иньесты: низ фигуры тает, а не обрывается ровной линией. */
export function AwardFigure({ figure, className = '' }: { figure: AwardFigureKey; className?: string }) {
  const f = AWARD_FIGURES[figure];
  return <span className={`award-figure ${className}`} data-figure={figure} data-cut={'cut' in f ? '' : undefined} aria-hidden="true"
    style={{ aspectRatio: `${f.w} / ${f.h}`, ['--figure' as string]: `url(/art/awards/${figure}.svg)` }} />;
}

/** Подпись к силуэтам по условиям лицензий фото: короткая строка и ссылка на полный список авторов. */
export function AwardFiguresCredit() {
  return <p className="award-stage-credit">Силуэты по фото ·{' '}
    <a href="/art/awards/LICENSE.md" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>источники и авторы</a></p>;
}

/**
 * Силуэты легенд для номинаций: настоящие фигуры, вырезанные из свободных фото Wikimedia Commons
 * (`public/art/awards`, авторы и лицензии — в LICENSE.md там же). SVG служит маской, цвет — цвет награды.
 */
export const AWARD_FIGURES = {
  courtois: { w: 200, h: 138.8, who: 'Тибо Куртуа в прыжке' },
  twigt: { w: 200, h: 168.8, who: 'Подкат' },
  zidane: { w: 127.8, h: 200, who: 'Зинедин Зидан с мячом' },
  mbappe: { w: 200, h: 135.8, who: 'Килиан Мбаппе празднует гол', cut: true },
  ronaldinho: { w: 200, h: 160.2, who: 'Роналдиньо празднует гол', cut: true },
  messi: { w: 98.2, h: 200, who: 'Лионель Месси, пальцы в небо' },
  ronaldo: { w: 129, h: 200, who: 'Криштиану Роналду, «сиу»' },
} as const;
export type AwardFigureKey = keyof typeof AWARD_FIGURES;

/** Фото обрезано по пояс у Мбаппе и Роналдиньо: низ фигуры тает, а не обрывается ровной линией. */
export function AwardFigure({ figure, className = '' }: { figure: AwardFigureKey; className?: string }) {
  const f = AWARD_FIGURES[figure];
  return <span className={`award-figure ${className}`} data-figure={figure} data-cut={'cut' in f ? '' : undefined} aria-hidden="true"
    style={{ aspectRatio: `${f.w} / ${f.h}`, ['--figure' as string]: `url(/art/awards/${figure}.svg)` }} />;
}

/** Подпись к силуэтам по условиям лицензий фото: короткая строка и ссылка на полный список авторов. */
export function AwardFiguresCredit() {
  return <p className="award-stage-credit">Силуэты по фото Wikimedia Commons, CC BY-SA и CC BY ·{' '}
    <a href="/art/awards/LICENSE.md" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>авторы</a></p>;
}

import type { Page } from '@playwright/test';

/** Наложения на текущей карточке итогов: строки текста, кнопки, картинка и столбики колеса месяцев не должны
 *  пересекаться друг с другом и выходить за экран. Возвращает описания найденных пересечений. */
export function rewindOverlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Box = { name: string; el: Element; r: DOMRect };
    const stage = document.querySelector('.rewind-stage');
    if (!stage) return ['нет сцены'];
    const boxes: Box[] = [];
    const label = (el: Element, extra = '') => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(' ')[0]}${extra}`;
    // Каждая строка каждого текста — отдельный прямоугольник.
    const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const el = node.parentElement;
      if (!text || !el || el.closest('.sr-only, .rewind-stripes, [aria-hidden="true"]:not(svg)')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      // Высота строки в шрифте больше самих букв: берём полосу в 0,9 кегля по центру строки, где лежат буквы.
      const size = parseFloat(getComputedStyle(el).fontSize) || 16;
      for (const r of range.getClientRects()) {
        if (r.width <= 1 || r.height <= 1) continue;
        const h = el instanceof SVGElement ? r.height : Math.min(r.height, size * 0.9);
        boxes.push({ name: label(el, ` «${text.slice(0, 24)}»`), el, r: new DOMRect(r.x, r.y + (r.height - h) / 2, r.width, h) });
      }
    }
    for (const el of stage.querySelectorAll('.rewind-icon, .rewind-art, .rewind-wheel line, .rewind-actions .btn')) {
      const r = el.getBoundingClientRect();
      if (r.width > 1 || r.height > 1) boxes.push({ name: label(el), el, r });
    }
    const problems: string[] = [];
    const frame = stage.getBoundingClientRect();
    const slide = stage.querySelector('.rewind-slide')!.getBoundingClientRect();
    const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5;
    // Текст не вылезает из своей плашки или плитки (там он обрезается или наезжает на соседнюю).
    for (const el of stage.querySelectorAll('.rewind-body *, .rewind-top *, .rewind-nav *')) {
      if (!(el instanceof HTMLElement) || !el.clientWidth || el.closest('.rewind-stripes, .sr-only') || el.matches('.rewind-deck')) continue;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'auto') problems.push(`${label(el, ` «${el.innerText.replace(/\s+/g, ' ').slice(0, 24)}»`)} шире своей рамки на ${el.scrollWidth - el.clientWidth}px`);
    }
    // Длинная карточка прокручивается внутри себя, но её начало всегда видно сверху.
    const body = stage.querySelector('.rewind-body')!.getBoundingClientRect();
    if (body.top < slide.top - 1) problems.push('начало карточки срезано сверху');
    for (const b of boxes) {
      if (b.r.left < frame.left - 1 || b.r.right > frame.right + 1) problems.push(`${b.name} выходит за край`);
      // То, что ушло под прокрутку, не нарисовано: сравниваем только видимую часть.
      if (b.el.closest('.rewind-slide')) {
        const top = Math.max(b.r.top, slide.top), bottom = Math.min(b.r.bottom, slide.bottom);
        b.r = new DOMRect(b.r.x, top, b.r.width, Math.max(0, bottom - top));
      }
    }
    for (let i = 0; i < boxes.length; i++) if (boxes[i].r.height > 0) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Текст на кнопке, в плашке или внутри картинки — её часть, а не наложение.
      if (a.el.closest('button') && a.el.closest('button') === b.el.closest('button')) continue;
      if (overlap(a.r, b.r)) problems.push(`${a.name} ⟂ ${b.name}`);
    }
    return problems;
  });
}

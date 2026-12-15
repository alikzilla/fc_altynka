import { escapeHtml } from '@altynka/core';
import { miniAppLink, type LinkEnv } from '../telegram/links';
import type { Rendered } from './eventMessage';

/** Организатору: гость матча попросился в группу. Решение — в «Задачах» мини-аппа. */
export function joinRequestNotice(env: LinkEnv, name: string, communityTitle: string): Rendered {
  return {
    html: `<b>${escapeHtml(name)} хочет в ${escapeHtml(communityTitle)}</b>\nИграл с вами как гость. Прими или отклони заявку в мини-аппе.`,
    keyboard: { inline_keyboard: [[{ text: 'Открыть заявку', url: miniAppLink(env, 'payments') }]] },
  };
}

/** Гостю: организатор принял заявку, бот уже добавил его в группу. */
export function joinApproved(env: LinkEnv, communityId: number, communityTitle: string): Rendered {
  return {
    html: `<b>Тебя приняли в ${escapeHtml(communityTitle)}</b>\nТеперь тебе видны все матчи группы, а статистика прошлых игр уже в таблицах.`,
    keyboard: { inline_keyboard: [[{ text: 'Открыть команду', url: miniAppLink(env, `c${communityId}_matches`) }]] },
  };
}

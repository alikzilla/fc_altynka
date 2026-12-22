import { sql, type SQL } from 'drizzle-orm';

/**
 * Оценка игрока за матч из итогов `match_scores`: среднее без одной самой низкой и одной самой высокой
 * оценки, при меньше чем трёх оценках — обычное среднее. То же правило, что `trimmedMatchScore` в ядре.
 * `alias` — псевдоним таблицы `match_scores` в запросе (без него — столбцы без префикса).
 */
export function matchScoreSql(alias?: string): SQL {
  const c = (column: string) => sql.raw(alias ? `${alias}.${column}` : column);
  return sql`(CASE WHEN ${c('votes')} >= 3
    THEN (${c('total')} - ${c('min_score')} - ${c('max_score')}) * 1.0 / (${c('votes')} - 2)
    ELSE ${c('total')} * 1.0 / ${c('votes')} END)`;
}

import { MVP_PLACE_POINTS, MVP_PLACES, pointsWord, type ReviewPlayerStats } from '@altynka/core';
import { Avatar } from './Icon';
import { reviewStatsLine } from './ReviewStats';

type Props = {
  label: string;
  players: { userId: number; name: string; photoUrl?: string | null; stats?: ReviewPlayerStats }[];
  /** The ratings this voter has just given; they help to remember who stood out. */
  scores: Record<number, number>;
  value: number | undefined;
  disabled: boolean;
  onChange: (userId: number) => void;
  /** Radio group name; an invisible copy of the picker (review rater) takes its own, so it never joins the live group. */
  name?: string;
};

/** One prize, one choice: native radios keep arrow-key selection and a single tab stop. */
export function AwardPicker({ label, players, scores, value, disabled, onChange, name = 'award-pick' }: Props) {
  return <fieldset className="award-picker" role="radiogroup" aria-label={label} disabled={disabled}>
    {players.map(person => <label key={person.userId} className="award-option" data-on={value === person.userId || undefined}>
      <input type="radio" name={name} checked={value === person.userId} onChange={() => onChange(person.userId)} />
      <Avatar name={person.name} photoUrl={person.photoUrl} />
      <span className="award-option-name">{person.name}{person.stats && <small className="award-option-stats">{reviewStatsLine(person.stats)}</small>}</span>
      <span className="award-option-score">{scores[person.userId] === undefined ? '—' : `твоя оценка ${scores[person.userId]}`}</span>
    </label>)}
  </fieldset>;
}

type BallotProps = Omit<Props, 'value' | 'onChange'> & {
  /** Выбранные по местам: первый элемент — первое место. */
  value: readonly number[];
  onChange: (ballot: number[]) => void;
};

/**
 * MVP как «Золотой мяч»: нажатия ставят игроков на места по порядку, повторное нажатие убирает с места,
 * и следующие поднимаются. Когда все места заняты, остальные недоступны, пока кого-то не уберут.
 */
export function MvpBallotPicker({ label, players, scores, value, disabled, onChange, name = 'award-pick' }: BallotProps) {
  const full = value.length >= MVP_PLACES;
  return <fieldset className="award-picker award-ballot" aria-label={label} disabled={disabled}>
    {players.map(person => {
      const place = value.indexOf(person.userId) + 1;
      return <label key={person.userId} className="award-option" data-on={place > 0 || undefined} data-place={place || undefined}>
        <span className="award-place">
          <input type="checkbox" name={name} checked={place > 0} disabled={!place && full}
            aria-label={place ? `${person.name}: ${place}-е место, ${pointsWord(MVP_PLACE_POINTS[place - 1])}` : person.name}
            onChange={() => onChange(place ? value.filter(id => id !== person.userId) : [...value, person.userId])} />
          {place > 0 && <span aria-hidden="true">{place}</span>}
        </span>
        <Avatar name={person.name} photoUrl={person.photoUrl} />
        <span className="award-option-name">{person.name}{person.stats && <small className="award-option-stats">{reviewStatsLine(person.stats)}</small>}</span>
        <span className="award-option-score">{place ? pointsWord(MVP_PLACE_POINTS[place - 1]) : scores[person.userId] === undefined ? '—' : `твоя оценка ${scores[person.userId]}`}</span>
      </label>;
    })}
  </fieldset>;
}

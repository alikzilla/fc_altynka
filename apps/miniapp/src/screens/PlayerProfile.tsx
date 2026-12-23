import type { PlayerProfileDto } from '@altynka/core';
import { useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { Icon } from '../components/Icon';
import { PlayerSportsCard } from '../components/PlayerSports';
import { PlayerAchievements } from '../components/PlayerAchievements';
import { PlayerGameHistory } from '../components/PlayerGameHistory';
import { PlayerPosts } from '../components/MyPosts';
import { StreakBadge } from '../components/Engage';
import { PlayerFollowRow, SocialMenu } from '../components/Social';
import { ErrorNote, useReveal } from '../components/ui';
import { PlayerProfileSkeleton } from '../components/skeletons';
import { useResource } from '../hooks/useResource';

export function PlayerProfileSheet({ userId, onClose }: { userId: number; onClose: () => void }) {
  const { data, error, loading, reload } = useResource<PlayerProfileDto>(`/api/players/${userId}`, { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  const [menu, setMenu] = useState(false);
  // Соцсеть включена: у чужого профиля есть подписка и меню «Пожаловаться / Заблокировать».
  const social = data?.social;
  const action = social ? <button type="button" className="sheet-close social-profile-menu" aria-label="Пожаловаться или заблокировать" onClick={() => setMenu(true)}><Icon name="more" /></button> : undefined;
  return <ActionSheet title="Профиль игрока" onClose={onClose} action={action}>
    {loading && !data && <PlayerProfileSkeleton />}
    {error && <ErrorNote text={error.status === 404 ? 'Профиль скрыт или игрок не найден' : 'Не получилось загрузить профиль'} retry={reload} />}
    {data && <div className={`player-profile-content ${reveal}`}>
      <PlayerSportsCard name={data.displayName} username={data.telegramUsername} photoUrl={data.photoUrl} role={data.role??'player'} playingPosition={data.playingPosition} dominantFoot={data.dominantFoot} rating={data.rating} statistics={data.statistics} injured={data.injured} reigningMvp={data.reigningMvp}/>
      <StreakBadge weeks={data.streakWeeks} />
      {social && <PlayerFollowRow userId={userId} social={social} onChanged={reload} />}
      {data.statistics && <PlayerAchievements statistics={data.statistics} pinned={data.pinnedAchievement ?? null}/>}
      <PlayerPosts userId={userId} />
      <PlayerGameHistory profile={data}/>
    </div>}
    {menu && data && <SocialMenu target="user" id={userId} name={data.displayName} onClose={() => setMenu(false)} onBlocked={onClose} />}
  </ActionSheet>;
}

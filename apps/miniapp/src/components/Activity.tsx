import { plural, postPath, type ActivityDto, type ActivityItemDto } from '@altynka/core';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { ago } from '../lib/feedPosts';
import { PlayerProfileSheet } from '../screens/PlayerProfile';
import { useUpdateMe } from '../state/me';
import { Avatar } from './Icon';
import { EmptyState, ErrorNote, useReveal } from './ui';
import { TaskListSkeleton } from './skeletons';

function sentence(item: ActivityItemDto): string {
  const others = item.others ? ` и ещё ${item.others} ${plural(item.others, 'человек', 'человека', 'человек')}` : '';
  switch (item.kind) {
    case 'comment': return 'прокомментировал(а) твой пост';
    case 'reply': return 'ответил(а) тебе в обсуждении';
    case 'reaction': return `${others} ${item.others ? 'отреагировали' : 'отреагировал(а)'} на твой пост`.trim();
    case 'follow': return 'подписался(-ась) на тебя';
    case 'response': return 'откликнулся(-ась) на твоё объявление';
    case 'request': return 'хочет сыграть в вашем матче';
    case 'challenge': return 'обновил(а) матч команд';
  }
}

/** «Активность»: комментарии, ответы, реакции и подписки. Открыл вкладку — всё прочитано. */
export function ActivityList() {
  const { data, error, loading, reload } = useResource<ActivityDto>('/api/activity', { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  const updateMe = useUpdateMe();
  const [profileId, setProfileId] = useState<number | null>(null);
  const unread = data?.unread ?? 0;
  useEffect(() => {
    if (!unread) return;
    // Отметку «прочитано» ставим после показа: точки ещё видны в этот раз и пропадут в следующий.
    void api.send('POST', '/api/activity/read', undefined, { refresh: false }).then(() =>
      updateMe(me => me.posts ? { ...me, posts: { ...me.posts, unreadActivity: 0 } } : me)).catch(() => {});
  }, [unread, updateMe]);
  const now = Date.now();
  if (loading && !data) return <TaskListSkeleton groups={false} />;
  if (error) return <ErrorNote text="Не получилось загрузить активность" retry={reload} />;
  if (!data?.items.length) return <EmptyState className={reveal} icon="bell" title="Пока тихо" text="Здесь появятся комментарии, ответы, реакции на твои посты, новые подписчики, отклики на объявления и заявки на матчи." />;
  return <>
    <ul className={`activity-list ${reveal}`}>{data.items.map(item => {
      const body = <>
        <Avatar name={item.actor?.name ?? 'Игрок'} photoUrl={item.actor?.photoUrl} />
        <span className="activity-copy">
          <span><b>{item.actor?.name ?? 'Игрок'}</b> {sentence(item)}</span>
          {item.preview && <small className="activity-preview">«{item.preview}»</small>}
          <small className="muted">{ago(item.createdAt, now)}</small>
        </span>
        {item.unread && <i className="activity-dot" aria-label="Новое" />}
      </>;
      return <li key={item.id}>{item.target.kind === 'user'
        ? <button type="button" className="card material-graphite activity-row" onClick={() => item.actor && setProfileId(item.actor.userId)}>{body}</button>
        : item.target.kind === 'team_match' ? <Link className="card material-graphite activity-row" href="/team-matches">{body}</Link>
        : item.target.kind === 'event' ? <Link className="card material-graphite activity-row" href={`/event/${item.target.id}`}>{body}</Link>
        : <Link className="card material-graphite activity-row" href={postPath(item.target.kind === 'user_post' ? 'user' : 'match', item.target.id)}>{body}</Link>}</li>;
    })}</ul>
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
  </>;
}

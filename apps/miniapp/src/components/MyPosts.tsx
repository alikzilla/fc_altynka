import type { UserPostDto } from '@altynka/core';
import { useState } from 'react';
import { useResource } from '../hooks/useResource';
import { useMe } from '../state/me';
import { Composer } from './Composer';
import { Icon } from './Icon';
import { UserPostCard } from './UserPost';

/** «Мои посты» в профиле: написать новый и управлять старыми, не уходя из профиля. */
export function MyPosts() {
  const me = useMe();
  const { data, replace } = useResource<{ posts: UserPostDto[] }>(me.posts ? `/api/users/${me.userId}/posts` : null);
  const [writing, setWriting] = useState(false);
  const [all, setAll] = useState(false);
  if (!me.posts) return null;
  const posts = data?.posts ?? [];
  const shown = all ? posts : posts.slice(0, 3);
  return <section aria-labelledby="my-posts">
    <div className="section-heading"><h2 className="section" id="my-posts">Мои посты</h2>
      {posts.length > 0 && <button type="button" className="btn-text feed-write" onClick={() => setWriting(true)}><Icon name="plus" />Написать</button>}</div>
    {posts.length ? <ul className="feed">{shown.map(post => <UserPostCard key={post.id} post={post}
      onChange={next => replace(d => ({ posts: d.posts.map(p => p.id === next.id ? next : p) }))}
      onRemove={id => replace(d => ({ posts: d.posts.filter(p => p.id !== id) }))} />)}</ul>
      : data && <button type="button" className="card task-preview material-graphite my-posts-empty" onClick={() => setWriting(true)}>
        <span className="task-icon"><Icon name="plus" /></span><span className="task-copy"><b>Написать пост</b><small>Расскажи о матче или позови на игру</small></span><Icon name="back" className="chevron-right" />
      </button>}
    {!all && posts.length > 3 && <button type="button" className="btn-text feed-more" onClick={() => setAll(true)}>Показать все {posts.length}</button>}
    {writing && <Composer onClose={() => setWriting(false)} onPosted={post => { if (!post.team) replace(d => ({ posts: [post, ...d.posts] })); }} />}
  </section>;
}

/** Посты игрока в его профиле: то, что смотрящему разрешено видеть. Пусто — раздела нет. */
export function PlayerPosts({ userId }: { userId: number }) {
  const me = useMe();
  const { data, replace } = useResource<{ posts: UserPostDto[] }>(me.posts && userId !== me.userId ? `/api/users/${userId}/posts` : null);
  const [all, setAll] = useState(false);
  const posts = data?.posts ?? [];
  if (!posts.length) return null;
  return <section aria-labelledby={`player-posts-${userId}`}>
    <h2 className="section" id={`player-posts-${userId}`}>Посты</h2>
    <ul className="feed">{(all ? posts : posts.slice(0, 3)).map(post => <UserPostCard key={post.id} post={post}
      onChange={next => replace(d => ({ posts: d.posts.map(p => p.id === next.id ? next : p) }))}
      onRemove={id => replace(d => ({ posts: d.posts.filter(p => p.id !== id) }))} />)}</ul>
    {!all && posts.length > 3 && <button type="button" className="btn-text feed-more" onClick={() => setAll(true)}>Показать все {posts.length}</button>}
  </section>;
}

import type { MeDto, PollDto, StoriesDto, UserPostDto } from '@altynka/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Mock } from 'vitest';
import { Composer } from '../src/components/Composer';
import { StoriesRow, StreakBadge } from '../src/components/Engage';
import { UserPostCard } from '../src/components/UserPost';
import { api } from '../src/lib/api';
import { player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const me: MeDto = { ...player, posts: { unreadActivity: 0 } };
const post = (patch: Partial<UserPostDto> = {}): UserPostDto => ({ id: 7, author: { userId: 5, name: 'Ерлан', photoUrl: null }, team: null, audience: 'groups', text: 'Во сколько играем?',
  media: [], createdAt: Date.now() - 60_000, editedAt: null, comments: 0, canEdit: false, canDelete: false, hidden: false, reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null,
  saved: false, pinned: false, canPin: false, poll: null, ...patch });
const poll: PollDto = { options: [{ text: '19:00', votes: 0 }, { text: '20:00', votes: 0 }], total: 0, myVote: null, showResults: false };

beforeEach(() => { (api.get as Mock).mockReset(); (api.send as Mock).mockReset(); });

test('a poll hides results until the vote and then shows the shares', async () => {
  (api.send as Mock).mockResolvedValue({ options: [{ text: '19:00', votes: 1 }, { text: '20:00', votes: 3 }], total: 4, myVote: 0, showResults: true });
  const onChange = vi.fn();
  renderWithApp(<UserPostCard post={post({ poll })} onChange={onChange} onRemove={() => {}} />, { me });
  expect(screen.getByText(/результаты после голоса/)).toBeInTheDocument();
  expect(screen.queryByText('25%')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '19:00' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/posts/7/poll', { option: 0 }, { refresh: false }));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ poll: expect.objectContaining({ myVote: 0, total: 4 }) })));
});

test('a post can be saved and an organizer pins a team post', async () => {
  (api.send as Mock).mockResolvedValue({});
  const onChange = vi.fn();
  renderWithApp(<UserPostCard post={post({ team: { id: 1, title: 'FC Altynka' }, canPin: true })} onChange={onChange} onRemove={() => {}} />, { me });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ saved: true }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/posts/7/save', { saved: true }, { refresh: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Действия с постом' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Закрепить наверху команды' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/posts/7/pin', { pinned: true }));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ pinned: true })));
});

test('double tap on a photo sets fire without opening the post', async () => {
  (api.send as Mock).mockResolvedValue({ reactions: { fire: 1, good: 0, bad: 0 }, myReaction: 'fire' });
  const onChange = vi.fn();
  const { history } = renderWithApp(<UserPostCard post={post({ media: [{ id: 1, url: 'https://x.test/1.jpg', width: 10, height: 10 }] })} onChange={onChange} onRemove={() => {}} />, { me, path: '/' });
  const photo = screen.getByRole('img', { name: 'Фото 1 из 1' });
  fireEvent.click(photo, { timeStamp: 1000 });
  fireEvent.click(photo, { timeStamp: 1100 });
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/posts/7/reaction', { reaction: 'fire' }, { refresh: false }));
  await act(() => new Promise(r => setTimeout(r, 400)));
  expect(history.at(-1)).toBe('/');
});

test('the composer adds a poll with at least two options', async () => {
  (api.send as Mock).mockResolvedValue({ post: post() });
  renderWithApp(<Composer onClose={() => {}} onPosted={() => {}} />, { me });
  const sheet = await screen.findByRole('dialog', { name: 'Новый пост' });
  fireEvent.change(within(sheet).getByLabelText('Текст поста'), { target: { value: 'Во сколько?' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Опрос' }));
  const publish = within(sheet).getByRole('button', { name: 'Опубликовать' });
  expect(publish).toBeDisabled();
  fireEvent.change(within(sheet).getByLabelText('Вариант 1'), { target: { value: '19:00' } });
  fireEvent.change(within(sheet).getByLabelText('Вариант 2'), { target: { value: '20:00' } });
  expect(publish).toBeEnabled();
  fireEvent.click(publish);
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/posts', expect.objectContaining({ text: 'Во сколько?', poll: ['19:00', '20:00'] })));
});

test('stories: unseen ring first, opening one marks it seen and the author sees views', async () => {
  const stories: StoriesDto = { authors: [
    { key: 'u2', name: 'Игрок', photoUrl: null, team: null, userId: 2, mine: true, seen: true, stories: [
      { id: 1, text: 'Моя история', media: null, createdAt: Date.now() - 60_000, expiresAt: Date.now() + 3_600_000, viewed: true, views: 3, canDelete: true, myReaction: null }] },
    { key: 'u5', name: 'Ерлан', photoUrl: null, team: null, userId: 5, mine: false, seen: false, stories: [
      { id: 2, text: 'Кто сегодня на поле?', media: null, createdAt: Date.now() - 60_000, expiresAt: Date.now() + 3_600_000, viewed: false, views: null, canDelete: false, myReaction: null }] },
  ] };
  (api.get as Mock).mockResolvedValue(stories);
  (api.send as Mock).mockResolvedValue({ ok: true });
  renderWithApp(<StoriesRow />, { me });
  fireEvent.click(await screen.findByRole('button', { name: 'История: Ерлан (новая)' }));
  const viewer = await screen.findByRole('dialog', { name: 'Ерлан' });
  expect(within(viewer).getByText('Кто сегодня на поле?')).toBeInTheDocument();
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/stories/2/view', undefined, { refresh: false }));
  expect(screen.getByRole('button', { name: 'История: Ерлан' })).toBeInTheDocument();
  fireEvent.click(within(viewer).getByRole('button', { name: 'Закрыть' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ерлан' })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Моя история' }));
  const own = await screen.findByRole('dialog', { name: 'Игрок' });
  expect(within(own).getByRole('button', { name: /3 просмотра/ })).toBeInTheDocument();
});

test('streak shows from two weeks', () => {
  const { rerender } = renderWithApp(<StreakBadge weeks={1} />, { me });
  expect(screen.queryByText(/подряд/)).not.toBeInTheDocument();
  rerender(<StreakBadge weeks={5} />);
  expect(screen.getByLabelText('Играет 5 недель подряд')).toBeInTheDocument();
});

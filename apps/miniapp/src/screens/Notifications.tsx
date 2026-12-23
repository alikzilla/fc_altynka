import { useLocation, useSearch } from 'wouter';
import { creatableCommunities, showGroups, useMe } from '../state/me';
import { useNotifications } from '../state/notifications';
import { TaskCard } from '../components/TaskCard';
import { ConnectGroupButton, CONNECT_BOT_TEXT } from '../components/ConnectGroup';
import { Screen, EmptyState, ErrorNote, useReveal } from '../components/ui';
import { TaskListSkeleton } from '../components/skeletons';
import { ActivityList } from '../components/Activity';

/** «Задачи» и, со своими постами, вторая вкладка «Активность»: кто откликнулся на твои посты. */
export function Notifications() {
  const me = useMe();
  const search = useSearch();
  const [, navigate] = useLocation();
  const withActivity = !!me.posts;
  const tab = withActivity && new URLSearchParams(search).get('tab') === 'activity' ? 'activity' : 'tasks';
  const { data, loading, error, reload } = useNotifications();
  const reveal = useReveal(loading && !data);
  const unread = me.posts?.unreadActivity ?? 0;
  const tasks = <>
    {loading && !data && <TaskListSkeleton groups={showGroups(me)} />}
    {error && <ErrorNote text="Не получилось обновить задачи" retry={reload} />}
    {data && (data.tasks.length ? <><div className={`task-list ${reveal}`}>{data.tasks.map(task => <TaskCard key={task.id} task={task} />)}</div><p className={`muted center tasks-note ${reveal}`}>Выполненные задачи исчезнут из списка</p></> : <EmptyState className={reveal} title="Новых задач нет" text={me.communities.length === 0 ? CONNECT_BOT_TEXT : creatableCommunities(me).length > 0 ? 'Счета на оплату и матчи без назначенного времени появятся здесь.' : 'Когда появится счёт на оплату, он будет здесь.'} action={me.communities.length === 0 ? <ConnectGroupButton /> : undefined} />)}
  </>;
  return <Screen title="Задачи" action={!withActivity && data?.tasks.length ? <span className="count" aria-label={`Задач: ${data.tasks.length}`}>{data.tasks.length}</span> : undefined}>
    {withActivity && <div className="tabs notification-tabs" role="tablist" aria-label="Уведомления">
      {([['tasks', 'Задачи', data?.tasks.length ?? 0], ['activity', 'Активность', unread]] as const).map(([value, label, count]) =>
        <button key={value} type="button" role="tab" id={`notifications-${value}`} aria-selected={tab === value} aria-controls="notifications-panel"
          tabIndex={tab === value ? 0 : -1} className={tab === value ? 'on' : ''}
          onClick={() => navigate(value === 'activity' ? '/notifications?tab=activity' : '/notifications', { replace: true })}
          onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const next = tab === 'tasks' ? 'activity' : 'tasks'; navigate(next === 'activity' ? '/notifications?tab=activity' : '/notifications', { replace: true }); requestAnimationFrame(() => document.getElementById(`notifications-${next}`)?.focus()); } }}>
          {label}{count > 0 && <span className="tab-count" aria-label={`, ${count}`}>{count}</span>}
        </button>)}
    </div>}
    {withActivity ? <div id="notifications-panel" role="tabpanel" aria-labelledby={`notifications-${tab}`}>{tab === 'activity' ? <ActivityList /> : tasks}</div> : tasks}
  </Screen>;
}

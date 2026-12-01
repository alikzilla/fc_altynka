import { eq } from 'drizzle-orm';
import { apiRequest, db, seedUser } from '../helpers';
import { bindCommunity } from '../../src/domain/members';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';
import { events } from '../../src/db/schema';
import { createEvent, joinEvent } from '../../src/domain/events';
import { saveTeams, publishTeams } from '../../src/domain/teams';
import { FakeSync } from '../fakes/fakeSync';
import { todayAlmaty } from '@altynka/core';

let w: ApiWorld; let eventId: number;
beforeEach(async () => {
  w = await setupApiWorld();
  const d = {db:db(),now:w.clock.now,sync:new FakeSync()};
  eventId = await createEvent(d,{communityId:w.communityId,date:todayAlmaty(new Date(w.clock.now)),createdBy:w.orgUserId,comment:null});
  await joinEvent(d,eventId,w.orgUserId); await joinEvent(d,eventId,w.playerUserId);
  await db().update(events).set({status:'scheduled',startTime:'20:00',durationHours:2}).where(eq(events.id,eventId));
  const { signups } = await import('../../src/db/schema');
  const rows = await db().select().from(signups).where(eq(signups.eventId,eventId));
  await saveTeams(d,eventId,{teamCount:2,teams:rows.map(p => [p.id]),guestLevels:{}}); await publishTeams(d,eventId);
});
afterEach(teardownApiWorld);

test('members read, organizers start; unauthorized writes and foreign events are hidden', async () => {
  expect((await apiRequest(`/api/events/${eventId}/games`,{as:w.player})).status).toBe(200);
  const body = {requestId:'start',expectedRevision:0};
  expect((await apiRequest(`/api/events/${eventId}/games/start`,{as:w.player,method:'POST',body})).status).toBe(403);
  const response = await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({protocol:{state:'playing',currentPair:[0,1]}});
  expect((await apiRequest(`/api/events/999999/games`,{as:w.org})).status).toBe(404);
});

test('game writes validate body, permissions, ownership and retries', async () => {
  await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body:{requestId:'start',expectedRevision:0}});
  const body={requestId:'record',expectedRevision:1,score:[2,0],scorers:[]};
  const path=`/api/events/${eventId}/games/results`;
  expect((await apiRequest(path,{as:w.player,method:'POST',body})).status).toBe(403);
  expect((await apiRequest(path,{as:w.org,method:'POST',body:{...body,score:[-1,0]}})).status).toBe(400);
  const first=await apiRequest(path,{as:w.org,method:'POST',body}); expect(first.status).toBe(200);
  expect((await apiRequest(path,{as:w.org,method:'POST',body})).status).toBe(200);
  expect((await apiRequest(`${path}/foreign-game`,{as:w.org,method:'PATCH',body:{...body,requestId:'edit',expectedRevision:2}})).status).toBe(404);
  expect((await apiRequest(`/api/events/${eventId}/games/undo`,{as:w.player,method:'POST',body:{requestId:'undo',expectedRevision:2}})).status).toBe(403);
  const dto=(await (await apiRequest(`/api/events/${eventId}/games`,{as:w.player})).json() as {protocol:{games:unknown[]}}).protocol;
  expect(dto.games).toHaveLength(1); expect(dto).not.toHaveProperty('receipts');
});

test('new sessions finish through the game protocol and support an empty no-play roster', async () => {
  await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body:{requestId:'start',expectedRevision:0}});
  expect((await apiRequest(`/api/events/${eventId}/finish`,{as:w.org,method:'POST',body:{participantSignupIds:[1]}})).status).toBe(409);
  const body={requestId:'finish',expectedRevision:1,participantSignupIds:[]};
  expect((await apiRequest(`/api/events/${eventId}/games/finish`,{as:w.player,method:'POST',body})).status).toBe(403);
  const response=await apiRequest(`/api/events/${eventId}/games/finish`,{as:w.org,method:'POST',body});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({protocol:{state:'completed',canRecord:false}});
});

test('only organizers set the shared game timer; players see it', async () => {
  await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body:{requestId:'start',expectedRevision:0}});
  const path=`/api/events/${eventId}/games/timer`;
  const timer={gameSequence:1,durationSec:360,startedAt:w.clock.now,pausedAt:null,pausedMs:0,updatedAt:w.clock.now};
  expect((await apiRequest(path,{as:w.player,method:'PUT',body:timer})).status).toBe(403);
  expect((await apiRequest(`/api/events/999999/games/timer`,{as:w.org,method:'PUT',body:timer})).status).toBe(404);
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...timer,extra:1}})).status).toBe(400);
  const ok=await apiRequest(path,{as:w.org,method:'PUT',body:timer});
  expect(ok.status).toBe(200); expect(await ok.json()).toEqual({timer});
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...timer,gameSequence:2}})).status).toBe(409);
  const dto=(await (await apiRequest(`/api/events/${eventId}/games`,{as:w.player})).json() as {protocol:{timer:unknown}}).protocol;
  expect(dto.timer).toEqual(timer);
});

test('an organizer of another group cannot see or set this match timer: it answers 404 as if it did not exist', async () => {
  await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body:{requestId:'start',expectedRevision:0}});
  const other=(await bindCommunity(db(),-100600,'Альфа')).id;
  const orgB={id:3001,first_name:'Орг Б'};
  await seedUser('Орг Б',{communityId:other,tgId:orgB.id,role:'organizer'});
  w.tg.chatMembers.set(-100600,new Set([orgB.id])); w.tg.chatAdmins.set(-100600,new Set());
  const timer={gameSequence:1,durationSec:360,startedAt:w.clock.now,pausedAt:null,pausedMs:0,updatedAt:w.clock.now};
  expect((await apiRequest(`/api/events/${eventId}/games/timer`,{as:orgB,method:'PUT',body:timer})).status).toBe(404);
  expect((await apiRequest(`/api/events/${eventId}`,{as:orgB})).status).toBe(404);
  const dto=(await (await apiRequest(`/api/events/${eventId}/games`,{as:w.player})).json() as {protocol:{timer:unknown}}).protocol;
  expect(dto.timer).toBeNull();
});

test('only organizers set the live score; players see it in the protocol', async () => {
  await apiRequest(`/api/events/${eventId}/games/start`,{as:w.org,method:'POST',body:{requestId:'start',expectedRevision:0}});
  const { signups } = await import('../../src/db/schema');
  const rows = await db().select().from(signups).where(eq(signups.eventId,eventId));
  const path=`/api/events/${eventId}/games/live`;
  const live={gameSequence:1,updatedAt:w.clock.now,runs:[[{signupId:rows[0].id,assist:null,goals:1}],[{signupId:null,assist:null,goals:1}]]};
  expect((await apiRequest(path,{as:w.player,method:'PUT',body:live})).status).toBe(403);
  expect((await apiRequest(`/api/events/999999/games/live`,{as:w.org,method:'PUT',body:live})).status).toBe(404);
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...live,extra:1}})).status).toBe(400);
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...live,runs:[Array.from({length:101},()=>({signupId:null,goals:1})),[]]}})).status).toBe(400);
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...live,runs:[[{signupId:null,goals:3}],[]]}})).status).toBe(400);
  const ok=await apiRequest(path,{as:w.org,method:'PUT',body:live});
  expect(ok.status).toBe(200); expect(await ok.json()).toEqual({live});
  expect((await apiRequest(path,{as:w.org,method:'PUT',body:{...live,gameSequence:2}})).status).toBe(409);
  const dto=(await (await apiRequest(`/api/events/${eventId}/games`,{as:w.player})).json() as {protocol:{live:unknown}}).protocol;
  expect(dto.live).toEqual(live);
});

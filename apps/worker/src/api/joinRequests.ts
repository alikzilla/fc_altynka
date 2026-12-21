import { Hono } from 'hono';
import { requireRole, type AppEnv } from '../auth/middleware';
import { decideJoinRequest } from '../domain/joinRequests';
import { makeTgClient } from '../telegram/client';
import { idParam } from './validate';

export const joinRequestsApi = new Hono<AppEnv>();

for (const action of ['approve', 'decline'] as const) {
  joinRequestsApi.post(`/join-requests/:id/${action}`, requireRole('organizer'), async c => {
    const id = idParam(c.req.param('id'));
    if (id === null) return c.json({ error: 'not_found' }, 404);
    const r = await decideJoinRequest(c.get('deps'), makeTgClient(c.env), c.env, id, c.get('user').id, action === 'approve');
    if (r === 'not_found') return c.json({ error: 'not_found' }, 404);
    return r === 'decided' ? c.json({ error: 'decided' }, 409) : c.json({ ok: true });
  });
}

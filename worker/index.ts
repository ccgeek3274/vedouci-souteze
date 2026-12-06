import { Hono } from 'hono';
import { auth } from './routes/auth';
import { admin } from './routes/admin';
import { chesscz } from './routes/chesscz';
import { competitions } from './routes/competitions';
import { teams } from './routes/teams';
import { imports } from './routes/imports';
import { tokens } from './routes/tokens';
import { registry } from './routes/registry';
import { draw } from './routes/draw';
import { bulletins } from './routes/bulletins';
import { referees } from './routes/referees';
import { exportsApi } from './routes/exports';
import { publicApi } from './routes/public';
import { mcpRoutes } from './routes/mcp';
import type { AppEnv } from './types';

// Only /api/* reaches the Worker (assets.run_worker_first); everything else is the SPA.
const app = new Hono<AppEnv>().basePath('/api/v1');

app.get('/health', (c) => c.json({ status: 'ok' }));
app.route('/auth', auth);
app.route('/admin', admin);
app.route('/chesscz', chesscz);
app.route('/competitions', competitions);
app.route('/import', imports);
app.route('/tokens', tokens);
app.route('/registry', registry);
// MCP for general AI agents (doc/feat-agent-api.md); tools re-enter `app` as the calling user.
app.route('/mcp', mcpRoutes(() => app));
// Before the '/' routes: their authRequired middleware ('*') would also match /public/*.
app.route('/public', publicApi);
app.route('/', teams);
app.route('/', draw);
app.route('/', bulletins);
app.route('/', referees);
app.route('/', exportsApi);

app.notFound((c) => c.json({ error: 'Nenalezeno' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Interní chyba serveru' }, 500);
});

export default app;

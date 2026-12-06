// MCP server (Streamable HTTP, stateless, JSON responses) for general AI agents — doc/feat-agent-api.md.
// Every tool is a thin wrapper over the REST API: it re-enters the app with the caller's Authorization header,
// so ownership checks, validation and the chess.cz rate gate stay in one place. No destructive tools.
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../types';
import { MCP_INSTRUCTIONS, TOOLS, type ToolDef } from './mcpTools';

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'vedouci-souteze', title: 'Vedoucí soutěže', version: '1.0.0' };

type RpcRequest = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any };
type RpcResponse = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

/** Internal call of the REST API as the same user. */
export type ApiCall = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>;

export function mcpRoutes(getApp: () => Hono<AppEnv>) {
  const mcp = new Hono<AppEnv>();

  mcp.post('/', async (c) => {
    // Bearer only: a cookie session must not be usable cross-site (CSRF) and agents always send a token.
    const authz = c.req.header('Authorization') ?? '';
    if (!authz.startsWith('Bearer ')) {
      c.header('WWW-Authenticate', 'Bearer realm="vedouci-souteze"');
      return c.json({ error: 'Chybí API token (Authorization: Bearer vs_…), vytvořte ho na stránce API tokeny' }, 401);
    }
    const call = apiCaller(c, getApp(), authz);
    // Fail fast with HTTP 401 on a bad token (clients show it as an auth problem, not as a tool error).
    const me = await call('GET', '/auth/me');
    if (me.status !== 200) {
      c.header('WWW-Authenticate', 'Bearer realm="vedouci-souteze", error="invalid_token"');
      return c.json({ error: me.data?.error ?? 'Neplatný token' }, me.status === 403 ? 403 : 401);
    }

    let msg: unknown;
    try { msg = await c.req.json(); } catch { return c.json(rpcError(null, -32700, 'Parse error'), 400); }
    const batch = Array.isArray(msg);
    const out = (await Promise.all((batch ? (msg as unknown[]) : [msg]).map((m) => handle(m, call)))).filter((r): r is RpcResponse => !!r);
    if (!out.length) return c.body(null, 202);   // notifications / responses only
    return c.json(batch ? out : out[0]);
  });
  // Stateless server: no SSE stream, no sessions.
  mcp.on(['GET', 'DELETE'], '/', (c) => c.json({ error: 'Method not allowed' }, 405));
  return mcp;
}

function apiCaller(c: Context<AppEnv>, app: Hono<AppEnv>, authz: string): ApiCall {
  return async (method, path, body) => {
    const res = await app.request(`/api/v1${path}`, {
      method,
      headers: { Authorization: authz, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }, c.env, c.executionCtx);
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}

const rpcError = (id: RpcResponse['id'], code: number, message: string): RpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(m: unknown, call: ApiCall): Promise<RpcResponse | null> {
  const req = m as RpcRequest;
  if (!req || typeof req !== 'object' || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return 'id' in (req ?? {}) ? rpcError((req as any).id ?? null, -32600, 'Invalid Request') : null;
  }
  if (req.id === undefined) return null;  // notification (notifications/initialized, cancelled, …)
  const id = req.id;
  switch (req.method) {
    case 'initialize': {
      const asked = String(req.params?.protocolVersion ?? '');
      return {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: MCP_INSTRUCTIONS,
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: TOOLS.map(({ run: _run, ...t }) => t) } };
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === req.params?.name);
      if (!tool) return rpcError(id, -32602, `Neznámý nástroj: ${req.params?.name}`);
      return { jsonrpc: '2.0', id, result: await runTool(tool, req.params?.arguments ?? {}, call) };
    }
    default:
      return rpcError(id, -32601, `Method not found: ${req.method}`);
  }
}

async function runTool(tool: ToolDef, args: Record<string, unknown>, call: ApiCall) {
  const missing = (tool.inputSchema.required ?? []).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
  if (missing.length) return toolError(`Chybí parametr: ${missing.join(', ')}`);
  try {
    const r = await tool.run(args, call);
    return { content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r) }] };
  } catch (e) {
    return toolError((e as Error).message || String(e));
  }
}

const toolError = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

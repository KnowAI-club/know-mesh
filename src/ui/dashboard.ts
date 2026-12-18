import crypto from 'node:crypto';
import http from 'node:http';
import type { ControlPlaneServer } from '@know-mesh/core';
import { CapabilityPillar, MemoryTier } from '@know-mesh/proto';

export interface MissionControlOptions {
  host?: string;
  port?: number;
  adminToken?: string;
}

export class MissionControlDashboard {
  core: ControlPlaneServer;
  server: http.Server;
  port: number;
  host: string;
  adminToken: string;
  cookieDigest: string;
  sseClients: Set<http.ServerResponse>;
  keepaliveTimer: NodeJS.Timeout | null;

  constructor(core: ControlPlaneServer, opts: MissionControlOptions = {}) {
    this.core = core;
    this.host = opts.host ?? '127.0.0.1';
    this.port = opts.port ?? 8080;
    this.adminToken = opts.adminToken || process.env.PAM_ADMIN_TOKEN || process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret';
    this.cookieDigest = crypto.createHash('sha256').update(`pam_ui:${this.adminToken}`).digest('hex');
    this.sseClients = new Set();
    this.keepaliveTimer = null;
    this.server = http.createServer((req, res) => this.route(req, res));

    // Hook into ControlPlaneServer audit stream for real-time push
    const origEmit = this.core.emitAudit.bind(this.core);
    this.core.emitAudit = (category, pluginId, graphId, summary, meta) => {
      origEmit(category, pluginId, graphId, summary, meta);
      const evt = this.core.auditHistory[this.core.auditHistory.length - 1];
      const payload = `data: ${JSON.stringify(evt)}\n\n`;
      for (const client of this.sseClients) {
        try {
          client.write(payload);
        } catch {
          this.sseClients.delete(client);
        }
      }
    };
  }

  async start(): Promise<number> {
    this.keepaliveTimer = setInterval(() => {
      const ping = `: keepalive ${Date.now()}\n\n`;
      for (const c of this.sseClients) {
        try {
          c.write(ping);
        } catch {
          this.sseClients.delete(c);
        }
      }
    }, 25_000);
    this.keepaliveTimer.unref?.();

    return new Promise((resolve, reject) => {
      this.server.on('error', reject);
      this.server.listen(this.port, this.host, () => {
        const addr = this.server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : this.port;
        resolve(this.port);
      });
    });
  }

  async stop(): Promise<void> {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    for (const c of this.sseClients) {
      try {
        c.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  }

  private isAuthenticated(req: http.IncomingMessage): boolean {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ') && this.safeEqual(auth.slice(7), this.adminToken)) {
      return true;
    }
    const cookieHeader = req.headers.cookie || '';
    for (const part of cookieHeader.split(';')) {
      const [k, v] = part.trim().split('=');
      if (k === 'pam_admin' && v && this.safeEqual(v, this.cookieDigest)) {
        return true;
      }
    }
    return false;
  }

  private route(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = (req.url || '/').split('?')[0];

    if (url === '/login' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (typeof body.token === 'string' && this.safeEqual(body.token, this.adminToken)) {
            const isHttps = req.headers['x-forwarded-proto'] === 'https';
            const secureAttr = isHttps ? '; Secure' : '';
            res.writeHead(200, {
              'content-type': 'application/json',
              'set-cookie': `pam_admin=${this.cookieDigest}; HttpOnly; SameSite=Strict; Path=/${secureAttr}`,
            });
            res.end(JSON.stringify({ ok: true }));
          } else {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid admin token' }));
          }
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    if (url === '/logout' && req.method === 'POST') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'pam_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    const authed = this.isAuthenticated(req);

    if (url === '/' && !authed) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(LOGIN_HTML);
      return;
    }

    if (!authed) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (url === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'x-accel-buffering': 'no',
        connection: 'keep-alive',
      });
      res.write(`: connected\n\n`);
      for (const evt of this.core.auditHistory.slice(-40)) {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      }
      this.sseClients.add(res);
      req.on('close', () => this.sseClients.delete(res));
      return;
    }

    if (url === '/state') {
      const pillars = [
        CapabilityPillar.RESEARCH,
        CapabilityPillar.CONTENT,
        CapabilityPillar.MEMORY,
        CapabilityPillar.TASKS,
        CapabilityPillar.CODING,
      ];
      const routes: Record<string, any[]> = {};
      for (const p of pillars) {
        routes[p] = this.core.router.rankCandidates({ pillar: p, allowOffline: true });
      }
      const memories = this.core.memory.queryMemory({
        namespace: 'global',
        tiers: [MemoryTier.CANONICAL, MemoryTier.EPISODIC],
        includeSuperseded: true,
        limit: 20,
      });
      const tickets = [...this.core.security.tickets.values()].filter((t) => !t.resolved);

      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ routes, memories, tickets }));
      return;
    }

    const approveMatch = /^\/approve\/([a-z0-9_]+)\/(yes|no)$/.exec(url);
    if (approveMatch && req.method === 'POST') {
      const [, ticketId, decision] = approveMatch;
      try {
        const approved = decision === 'yes';
        const sig = this.core.security.signStepUpTicket(ticketId, approved);
        this.core.security.resolveTicket(ticketId, approved, sig);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ticketId, approved }));
      } catch (err: any) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(DASHBOARD_HTML);
  }
}

const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Know-Mesh Mission Control — Sign In</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0b1020; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
  .box { width: 100%; max-width: 380px; background: #121a30; border: 1px solid #1e293b; border-radius: 12px; padding: 24px; }
  h1 { margin: 0 0 8px; font-size: 20px; color: #38bdf8; }
  p { color: #94a3b8; font-size: 13px; margin: 0 0 18px; }
  input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #334155; background: #0b1020; color: #f8fafc; font-size: 14px; margin-bottom: 12px; }
  button { width: 100%; padding: 10px; border: none; border-radius: 8px; background: #38bdf8; color: #082f49; font-weight: 700; cursor: pointer; font-size: 14px; }
  #err { color: #f87171; font-size: 12px; margin-top: 10px; min-height: 16px; }
</style>
</head>
<body>
  <div class="box">
    <h1>Know-Mesh Mission Control</h1>
    <p>Enter your <code>PAM_ADMIN_TOKEN</code> to view live gRPC routing, 3-tier shared memory, and Ed25519 step-up approvals.</p>
    <input id="tok" type="password" placeholder="Admin token" autofocus />
    <button onclick="login()">Sign In</button>
    <div id="err"></div>
  </div>
<script>
async function login() {
  const token = document.getElementById('tok').value.trim();
  const r = await fetch('/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  if (r.ok) location.reload();
  else document.getElementById('err').textContent = 'Invalid admin token';
}
document.getElementById('tok').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
</script>
</body>
</html>`;

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Know-Mesh 24/7 Mission Control</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0b1020; color: #e2e8f0; margin: 0; padding: 20px; }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  h1 { margin: 0 0 6px; font-size: 22px; color: #38bdf8; }
  .sub { color: #94a3b8; font-size: 13px; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
  .card { background: #121a30; border: 1px solid #1e293b; border-radius: 12px; padding: 14px; }
  .card h2 { margin: 0 0 10px; font-size: 15px; color: #f8fafc; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #1e3a8a; color: #93c5fd; margin-right: 6px; }
  .badge.warn { background: #7c2d12; color: #fdba74; }
  .badge.ok { background: #064e3b; color: #6ee7b7; }
  .log { max-height: 360px; overflow-y: auto; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.5; }
  .row { border-bottom: 1px solid #1e293b; padding: 6px 0; }
  button { border: none; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-weight: 600; margin-right: 8px; }
  .yes { background: #10b981; color: #052e16; }
  .no { background: #ef4444; color: #fff; }
  .out { background: #1e293b; color: #cbd5e1; }
</style>
</head>
<body>
  <div class="top">
    <div>
      <h1>Know-Mesh — 24/7 Pure-gRPC Personal Agent Mission Control</h1>
      <div class="sub">Live Bandit Routing • Built-In 3-Tier Shared Memory • Zero-Trust DIFC &amp; Ed25519 Mobile Approvals</div>
    </div>
    <button class="out" onclick="logout()">Sign Out</button>
  </div>
  <div class="grid">
    <div class="card"><h2>Live gRPC Event Stream</h2><div id="events" class="log"></div></div>
    <div class="card"><h2>Capability Bandit Routes</h2><div id="routes" class="log"></div></div>
    <div class="card"><h2>3-Tier Shared Memory</h2><div id="memories" class="log"></div></div>
    <div class="card"><h2>Pending Ed25519 Step-Up Approvals</h2><div id="tickets" class="log"></div></div>
  </div>
<script>
const evEl = document.getElementById('events');
const es = new EventSource('/events');
es.onmessage = (e) => {
  const d = JSON.parse(e.data);
  const div = document.createElement('div');
  div.className = 'row';
  div.innerHTML = '<span class="badge">' + d.category + '</span><b>' + d.plugin_id + '</b>: ' + d.summary;
  evEl.prepend(div);
};
async function refresh() {
  const r = await fetch('/state');
  if (r.status === 401) { location.reload(); return; }
  const s = await r.json();
  document.getElementById('routes').innerHTML = Object.entries(s.routes).map(([p, list]) =>
    '<div class="row"><b>' + p + '</b><br>' + list.map(c =>
      '<span class="badge ' + (c.online ? 'ok' : 'warn') + '">' + c.plugin_id + ' (' + c.utility_score + ')</span>'
    ).join('') + '</div>'
  ).join('');
  document.getElementById('memories').innerHTML = s.memories.map(m =>
    '<div class="row"><span class="badge">' + m.tier + '</span><span class="badge ' + (m.status === 'CONFLICTED' ? 'warn' : 'ok') + '">' + m.status + '</span> ' + m.slot_id + ' = ' + m.value_text + '</div>'
  ).join('') || 'No memories yet.';
  document.getElementById('tickets').innerHTML = s.tickets.map(t =>
    '<div class="row"><b>' + t.ticket_id + '</b> (' + t.tool_id + ')<br>' + t.reason + '<br><br>' +
    '<button class="yes" onclick="decide(\\'' + t.ticket_id + '\\',\\'yes\\')">Approve (Ed25519)</button>' +
    '<button class="no" onclick="decide(\\'' + t.ticket_id + '\\',\\'no\\')">Reject</button></div>'
  ).join('') || 'No pending approvals.';
}
async function decide(id, ans) { await fetch('/approve/' + id + '/' + ans, { method: 'POST' }); refresh(); }
async function logout() { await fetch('/logout', { method: 'POST' }); location.reload(); }
refresh(); setInterval(refresh, 2000);
</script>
</body>
</html>`;

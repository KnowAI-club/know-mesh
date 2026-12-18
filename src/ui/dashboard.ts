import crypto from 'node:crypto';
import http from 'node:http';
import grpc from '@grpc/grpc-js';
import type { ControlPlaneServer } from '@know-mesh/core';
import { CapabilityPillar, MemoryTier, PillarMask, loadPamProto } from '@know-mesh/proto';
import * as pluginsPkg from '@know-mesh/plugins';
import { OFFICIAL_PLUGIN_CATALOG } from '@know-mesh/plugins';
import type { OfficialPluginId } from '@know-mesh/plugins';

export interface MissionControlOptions {
  host?: string;
  port?: number;
  adminToken?: string;
  ingressToken?: string;
  publicBaseUrl?: string;
}

const MAX_JSON_BODY_BYTES = 1024 * 1024;

function deriveScopedToken(masterToken: string, pluginId: string): string {
  const fn = (pluginsPkg as any).derivePluginIngressToken;
  if (typeof fn === 'function') {
    return fn(masterToken, pluginId);
  }
  return crypto.createHmac('sha256', masterToken).update(`know-mesh:ingress:${pluginId}`).digest('hex');
}

function fallbackWellKnownResponse(
  pathname: string,
  res: http.ServerResponse,
  publicBaseUrl: string,
): boolean {
  const base = publicBaseUrl.replace(/\/+$/, '');
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'public, max-age=300',
    'access-control-allow-origin': '*',
  };

  if (pathname === '/.well-known/oauth-protected-resource') {
    res.writeHead(200, headers);
    res.end(
      JSON.stringify({
        resource: base,
        authorization_servers: [base],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mesh:read', 'mesh:write', 'mesh:dispatch', 'mesh:memory'],
        resource_documentation: `${base}/privacy`,
      }),
    );
    return true;
  }

  if (
    pathname === '/.well-known/oauth-authorization-server' ||
    pathname === '/.well-known/openid-configuration'
  ) {
    res.writeHead(200, headers);
    res.end(
      JSON.stringify({
        issuer: base,
        authorization_endpoint: `${base}/oauth/authorize`,
        token_endpoint: `${base}/oauth/token`,
        registration_endpoint: `${base}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        scopes_supported: ['mesh:read', 'mesh:write', 'mesh:dispatch', 'mesh:memory'],
        service_documentation: `${base}/privacy`,
      }),
    );
    return true;
  }

  return false;
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export class MissionControlDashboard {
  core: ControlPlaneServer;
  server: http.Server;
  port: number;
  host: string;
  adminToken: string;
  ingressToken: string;
  publicBaseUrl: string;
  cookieDigest: string;
  sseClients: Set<http.ServerResponse>;
  keepaliveTimer: NodeJS.Timeout | null;

  constructor(core: ControlPlaneServer, opts: MissionControlOptions = {}) {
    this.core = core;
    this.host = opts.host ?? '127.0.0.1';
    this.port = opts.port ?? 8080;
    this.adminToken =
      opts.adminToken || process.env.PAM_ADMIN_TOKEN || process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret';
    this.ingressToken =
      opts.ingressToken || process.env.PAM_INGRESS_TOKEN || process.env.PAM_SHARED_SECRET || this.adminToken;
    const defaultDomain = process.env.PAM_DOMAIN || 'mesh.knowaiclub.com';
    this.publicBaseUrl = (opts.publicBaseUrl || `https://${defaultDomain}`).replace(/\/+$/, '');
    this.cookieDigest = crypto.createHash('sha256').update(`pam_ui:${this.adminToken}`).digest('hex');
    this.sseClients = new Set();
    this.keepaliveTimer = null;
    this.server = http.createServer((req, res) => {
      void this.route(req, res);
    });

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

  private async submitCompoundPrompt(prompt: string, pillars: string[], namespace: string): Promise<any> {
    const normalized = pillars.length > 0 ? pillars : ['RESEARCH'];
    let mask = 0;
    for (const raw of normalized) {
      const p = String(raw).toUpperCase().replace(/^PILLAR_/, '');
      if (p === 'RESEARCH') mask |= PillarMask.RESEARCH;
      if (p === 'CONTENT') mask |= PillarMask.CONTENT;
      if (p === 'MEMORY') mask |= PillarMask.MEMORY;
      if (p === 'TASKS') mask |= PillarMask.TASKS;
      if (p === 'CODING') mask |= PillarMask.CODING;
    }
    if (mask === 0) mask = PillarMask.RESEARCH;

    const request = {
      caller_plugin_id: 'mission-control-ui',
      caller_turn_id: `ui_${crypto.randomBytes(5).toString('hex')}`,
      compound: {
        pillars_mask: mask,
        prompt,
        namespace: namespace || 'global',
      },
    };

    const targetAddr = this.core.boundUdsPath
      ? `unix://${this.core.boundUdsPath}`
      : this.core.boundTcpPort
        ? `127.0.0.1:${this.core.boundTcpPort}`
        : '';

    if (targetAddr) {
      const pam = loadPamProto();
      const client = new pam.ControlPlaneService(targetAddr, grpc.credentials.createInsecure());
      try {
        return await new Promise((resolve, reject) => {
          client.SubmitTaskGraph(request, (err: any, resp: any) => (err ? reject(err) : resolve(resp)));
        });
      } finally {
        client.close();
      }
    }

    return await new Promise((resolve, reject) => {
      (this.core as any).handleSubmitTaskGraph({ request }, (err: any, resp: any) =>
        err ? reject(new Error(err.message || 'Dispatch failed')) : resolve(resp),
      );
    });
  }

  private resolveApproval(ticketId: string, approved: boolean): { ok: boolean; ticketId: string; approved: boolean } {
    const note = approved ? 'Approved via Mission Control UI' : 'Rejected via Mission Control UI';
    if (typeof (this.core as any).resumeApprovalFromAdmin === 'function') {
      (this.core as any).resumeApprovalFromAdmin(ticketId, approved, note);
      return { ok: true, ticketId, approved };
    }

    const sig = this.core.security.signStepUpTicket(ticketId, approved);
    const ticket = this.core.security.resolveTicket(ticketId, approved, sig);
    const pending = this.core.pendingApprovalGraphs.get(ticketId);
    this.core.pendingApprovalGraphs.delete(ticketId);

    this.core.emitAudit(
      'APPROVAL',
      'mission-control-ui',
      ticket.graph_id,
      `Step-Up Ticket ${ticket.ticket_id} ${ticket.approved ? 'APPROVED (Ed25519 verified)' : 'REJECTED'}: ${note}`,
    );

    if (ticket.approved && pending && typeof (this.core as any).startGraphExecution === 'function') {
      (this.core as any).startGraphExecution(
        pending.graph,
        pending.req?.caller_plugin_id || 'mission-control-ui',
        ticket.turn_id,
      );
    }

    return { ok: true, ticketId, approved };
  }

  private resolveMemoryConflict(winningId: string, losingId: string, note: string): any {
    const actor = 'mission-control-ui';
    if (typeof (this.core.memory as any).resolveConflict === 'function') {
      const record = (this.core.memory as any).resolveConflict(winningId, losingId, actor, note);
      this.core.emitAudit(
        'MEMORY',
        actor,
        '',
        `Resolved conflict: promoted ${winningId}, superseded ${losingId}${note ? ` (${note})` : ''}`,
      );
      return record;
    }

    // Graceful fallback when running against an older core build without resolveConflict()
    const now = Date.now();
    this.core.db
      .prepare(`UPDATE memory_records SET status = 'ACTIVE', updated_at_ms = ? WHERE memory_id = ?`)
      .run(now, winningId);
    this.core.db
      .prepare(
        `UPDATE memory_records SET status = 'SUPERSEDED', superseded_by_id = ?, updated_at_ms = ? WHERE memory_id = ?`,
      )
      .run(winningId, now, losingId);
    const promoted = this.core.db
      .prepare(`SELECT * FROM memory_records WHERE memory_id = ?`)
      .get(winningId);
    this.core.emitAudit(
      'MEMORY',
      actor,
      '',
      `Resolved conflict: promoted ${winningId}, superseded ${losingId}${note ? ` (${note})` : ''}`,
    );
    return promoted || { memory_id: winningId, status: 'ACTIVE', superseded: losingId };
  }

  private buildConnectorsPayload(): Record<string, unknown> {
    const pluginIds = Object.keys(OFFICIAL_PLUGIN_CATALOG) as OfficialPluginId[];
    const connectors = pluginIds.map((id) => {
      const profile = OFFICIAL_PLUGIN_CATALOG[id];
      const mcpUrl = `${this.publicBaseUrl}/ingress/${id}/mcp`;
      const scopedToken = deriveScopedToken(this.ingressToken, id);
      return {
        plugin_id: id,
        display_name: profile.displayName,
        vendor: profile.vendor,
        online: this.core.activeStreams.has(id),
        mcp_url: mcpUrl,
        scoped_token: scopedToken,
        oauth_client_id: `know-mesh-${id}`,
        pillars: profile.pillars.map((p) => String(p.pillar)),
        allowed_namespaces: profile.allowedNamespaces,
        config_json: {
          mcpServers: {
            'know-mesh': {
              transport: 'streamable_http',
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${scopedToken}`,
              },
            },
          },
        },
      };
    });

    return {
      public_base_url: this.publicBaseUrl,
      privacy_url: `${this.publicBaseUrl}/privacy`,
      terms_url: `${this.publicBaseUrl}/terms`,
      oauth: {
        protected_resource_metadata: `${this.publicBaseUrl}/.well-known/oauth-protected-resource`,
        authorization_server_metadata: `${this.publicBaseUrl}/.well-known/oauth-authorization-server`,
        openid_configuration: `${this.publicBaseUrl}/.well-known/openid-configuration`,
        authorization_endpoint: `${this.publicBaseUrl}/oauth/authorize`,
        token_endpoint: `${this.publicBaseUrl}/oauth/token`,
        registration_endpoint: `${this.publicBaseUrl}/oauth/register`,
      },
      connectors,
    };
  }

  private async route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = (req.url || '/').split('?')[0];

    // 1. Unauthenticated Public Marketplace Compliance & OAuth Discovery Endpoints
    if (url === '/privacy' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' });
      res.end(req.method === 'HEAD' ? undefined : renderPrivacyHtml(this.publicBaseUrl));
      return;
    }

    if (url === '/terms' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' });
      res.end(req.method === 'HEAD' ? undefined : renderTermsHtml(this.publicBaseUrl));
      return;
    }

    if (
      url === '/.well-known/oauth-protected-resource' ||
      url === '/.well-known/oauth-authorization-server' ||
      url === '/.well-known/openid-configuration' ||
      url.startsWith('/oauth/')
    ) {
      const oauthHandler = (pluginsPkg as any).handleWellKnownAndOAuth;
      if (typeof oauthHandler === 'function') {
        const handled = await oauthHandler(req, res, {
          publicBaseUrl: this.publicBaseUrl,
          masterToken: this.ingressToken,
          pluginIds: Object.keys(OFFICIAL_PLUGIN_CATALOG),
        });
        if (handled) return;
      }
      if (fallbackWellKnownResponse(url, res, this.publicBaseUrl)) {
        return;
      }
    }

    // 2. Authentication Endpoints
    if (url === '/login' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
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

    // 3. Authenticated Operator Endpoints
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
        limit: 30,
      });
      const tickets = [...this.core.security.tickets.values()].filter((t) => !t.resolved);

      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ routes, memories, tickets }));
      return;
    }

    if (url === '/connectors' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(this.buildConnectorsPayload()));
      return;
    }

    if (url === '/dispatch' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        if (!prompt) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'prompt is required' }));
          return;
        }
        const pillars = Array.isArray(body.pillars) ? body.pillars.map(String) : ['RESEARCH'];
        const namespace = typeof body.namespace === 'string' && body.namespace.trim() ? body.namespace.trim() : 'global';
        const resp = await this.submitCompoundPrompt(prompt, pillars, namespace);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            ok: true,
            graph_id: resp.graph_id || '',
            planned_nodes: resp.planned_nodes || [],
            unsatisfied_pillars: resp.unsatisfied_pillars || [],
            approval_ticket_id: resp.approval_ticket_id || '',
            approval_reason: resp.approval_reason || '',
          }),
        );
      } catch (err: any) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Dispatch failed' }));
      }
      return;
    }

    if (url === '/conflicts/resolve' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const winningId = typeof body.winning_memory_id === 'string' ? body.winning_memory_id.trim() : '';
        const losingId = typeof body.losing_memory_id === 'string' ? body.losing_memory_id.trim() : '';
        const note = typeof body.note === 'string' ? body.note.trim() : '';
        if (!winningId || !losingId) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'winning_memory_id and losing_memory_id are required' }));
          return;
        }
        const record = this.resolveMemoryConflict(winningId, losingId, note);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, record }));
      } catch (err: any) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Conflict resolution failed' }));
      }
      return;
    }

    const approveMatch = /^\/approve\/([a-zA-Z0-9_-]+)\/(yes|no)$/.exec(url);
    if (approveMatch && req.method === 'POST') {
      const [, ticketId, decision] = approveMatch;
      try {
        const approved = decision === 'yes';
        const result = this.resolveApproval(ticketId, approved);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err: any) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Approval failed' }));
      }
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(DASHBOARD_HTML);
  }
}

function renderPrivacyHtml(publicBaseUrl: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Privacy Policy — Know-Mesh Personal Agent Connectors</title>
<style>
  body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #090e1a; color: #e2e8f0; margin: 0; padding: 32px 16px; line-height: 1.65; }
  .wrap { max-width: 780px; margin: 0 auto; background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 32px; }
  h1 { color: #38bdf8; margin-top: 0; font-size: 26px; }
  h2 { color: #f8fafc; font-size: 17px; margin-top: 24px; border-bottom: 1px solid #1f2937; padding-bottom: 6px; }
  p, li { color: #cbd5e1; font-size: 14px; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 4px; color: #7dd3fc; font-size: 13px; }
  .meta { color: #94a3b8; font-size: 13px; margin-bottom: 20px; }
  a { color: #38bdf8; }
</style>
</head>
<body>
  <main class="wrap">
    <h1>Know-Mesh Connector Privacy Policy</h1>
    <div class="meta">Applies to all official Know-Mesh MCP Connectors (Claude Duet, ChatGPT Dots, Gemini Spark, Grok Bot, Meta Muse, Muse Spark) hosted at <code>${publicBaseUrl}</code>.</div>

    <h2>1. 100% Self-Hosted User Ownership</h2>
    <p>Know-Mesh is an open-source, self-hosted personal agent control plane. All task graphs, conversation artifacts, and shared memory records reside exclusively on the operator's own server or private VM. KnowAI-club does not operate a centralized SaaS database and never receives, stores, or sells your prompts, memories, or files.</p>

    <h2>2. Zero Third-Party Telemetry</h2>
    <p>Know-Mesh connectors emit zero analytics, advertising beacons, or third-party telemetry. Traffic flows strictly between your authorized AI client (e.g., Claude, ChatGPT, Gemini, Grok, Meta Muse, Muse Spark) and your own Know-Mesh endpoint over TLS 1.3.</p>

    <h2>3. Automatic DLP Secret Redaction</h2>
    <p>Before task instructions or memory entries are dispatched or persisted, the Know-Mesh Control Server runs an in-process Data Loss Prevention (DLP) scrubber that automatically detects and redacts API keys, Bearer tokens, private keys, and high-entropy credentials.</p>

    <h2>4. DIFC Zero-Trust Taint Isolation</h2>
    <p>Every memory read and cross-agent artifact is labeled under a Decentralized Information Flow Control (DIFC) lattice combining Biba Integrity levels and Bell-LaPadula Confidentiality masks. Untrusted external inputs (such as live web/social feeds) cannot trigger privileged writes or exfiltrate private workspace data without an explicit Ed25519 human step-up signature.</p>

    <h2>5. Local SQLite &amp; CAS Storage, Retention, and Deletion</h2>
    <p>Shared memory is stored locally in SQLite (WAL + FTS5) and large artifacts in a local SHA-256 Content-Addressed Store (CAS) directory controlled by the operator. Operators may back up (<code>pam backup</code>), inspect, or permanently delete all stored records at any time by removing the local data directory.</p>

    <h2>6. Scoped Per-Agent Authentication</h2>
    <p>Each connected AI platform receives an isolated HMAC-derived scoped Bearer token or OAuth 2.1 PKCE credential bound to its specific <code>/ingress/&lt;plugin_id&gt;/mcp</code> endpoint, preventing cross-connector credential reuse.</p>

    <h2>7. Contact &amp; Source Code</h2>
    <p>Source code is publicly auditable under the MIT License at <a href="https://github.com/KnowAI-club/know-mesh">github.com/KnowAI-club/know-mesh</a>. See also our <a href="/terms">Terms of Service</a>.</p>
  </main>
</body>
</html>`;
}

function renderTermsHtml(publicBaseUrl: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Terms of Service — Know-Mesh Personal Agent Connectors</title>
<style>
  body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: #090e1a; color: #e2e8f0; margin: 0; padding: 32px 16px; line-height: 1.65; }
  .wrap { max-width: 780px; margin: 0 auto; background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 32px; }
  h1 { color: #38bdf8; margin-top: 0; font-size: 26px; }
  h2 { color: #f8fafc; font-size: 17px; margin-top: 24px; border-bottom: 1px solid #1f2937; padding-bottom: 6px; }
  p, li { color: #cbd5e1; font-size: 14px; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 4px; color: #7dd3fc; font-size: 13px; }
  .meta { color: #94a3b8; font-size: 13px; margin-bottom: 20px; }
  a { color: #38bdf8; }
</style>
</head>
<body>
  <main class="wrap">
    <h1>Know-Mesh Connector Terms of Service</h1>
    <div class="meta">Applies to the Know-Mesh self-hosted control plane and official MCP connectors served at <code>${publicBaseUrl}</code>.</div>

    <h2>1. MIT Open-Source License</h2>
    <p>Know-Mesh and its official connector bundles are distributed under the MIT License. The software is provided "as is", without warranty of any kind, express or implied, including merchantability, fitness for a particular purpose, or non-infringement.</p>

    <h2>2. Human-in-the-Loop Operator Responsibility</h2>
    <p>Know-Mesh coordinates autonomous AI agents across research, content, memory, tasks, and coding pillars. Privileged operations and cross-trust-boundary actions require explicit human review via Ed25519 Step-Up Approvals in Mission Control or the CLI (<code>pam approve</code>). You are solely responsible for reviewing, approving, and auditing actions executed by your connected agents.</p>

    <h2>3. Self-Hosted Security &amp; Credentials</h2>
    <p>As the operator of your Know-Mesh instance, you are responsible for securing your server, TLS certificates, <code>PAM_ADMIN_TOKEN</code>, <code>PAM_INGRESS_TOKEN</code>, and scoped agent tokens, and for rotating credentials if compromised.</p>

    <h2>4. Third-Party AI Platform Compliance</h2>
    <p>When connecting Know-Mesh to third-party platforms (Anthropic Claude, OpenAI ChatGPT, Google Gemini, xAI Grok, Meta Muse, and Muse Spark), you agree to abide by each platform's respective terms of service, rate limits, and acceptable use policies.</p>

    <h2>5. Limitation of Liability</h2>
    <p>In no event shall the Know-Mesh authors or KnowAI-club contributors be liable for any claim, damages, or other liability arising from the use of this self-hosted software or actions taken by connected AI agents. See also our <a href="/privacy">Privacy Policy</a>.</p>
  </main>
</body>
</html>`;
}

const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Know-Mesh Mission Control — Sign In</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #090e1a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
  .box { width: 100%; max-width: 400px; background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
  h1 { margin: 0 0 8px; font-size: 21px; color: #38bdf8; }
  p { color: #94a3b8; font-size: 13px; margin: 0 0 18px; line-height: 1.5; }
  input { width: 100%; box-sizing: border-box; padding: 11px 12px; border-radius: 8px; border: 1px solid #334155; background: #090e1a; color: #f8fafc; font-size: 14px; margin-bottom: 12px; }
  button { width: 100%; padding: 11px; border: none; border-radius: 8px; background: #38bdf8; color: #082f49; font-weight: 700; cursor: pointer; font-size: 14px; }
  #err { color: #f87171; font-size: 12px; margin-top: 10px; min-height: 16px; }
  .links { margin-top: 16px; padding-top: 12px; border-top: 1px solid #1f2937; display: flex; gap: 14px; font-size: 12px; }
  .links a { color: #64748b; text-decoration: none; }
  .links a:hover { color: #38bdf8; }
</style>
</head>
<body>
  <div class="box">
    <h1>Know-Mesh Mission Control</h1>
    <p>Enter your <code>PAM_ADMIN_TOKEN</code> to dispatch task graphs, manage 6-agent connector tokens, resolve memory conflicts, and sign Ed25519 step-up approvals.</p>
    <input id="tok" type="password" placeholder="Admin token" autofocus />
    <button onclick="login()">Sign In</button>
    <div id="err"></div>
    <div class="links">
      <a href="/privacy">Privacy Policy</a>
      <a href="/terms">Terms of Service</a>
      <a href="/.well-known/oauth-protected-resource">OAuth Metadata</a>
    </div>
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
  :root { --bg: #090e1a; --card: #111827; --border: #1f2937; --accent: #38bdf8; --ok: #10b981; --warn: #f59e0b; --err: #ef4444; --muted: #94a3b8; }
  * { box-sizing: border-box; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: #e2e8f0; margin: 0; padding: 20px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
  h1 { margin: 0 0 4px; font-size: 22px; color: var(--accent); letter-spacing: -0.01em; }
  .sub { color: var(--muted); font-size: 13px; }
  .top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .top-actions a { color: #94a3b8; font-size: 12px; text-decoration: none; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; }
  .top-actions a:hover { color: var(--accent); border-color: var(--accent); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
  .card.wide { grid-column: 1 / -1; }
  .card h2 { margin: 0 0 12px; font-size: 15px; color: #f8fafc; display: flex; justify-content: space-between; align-items: center; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: #1e3a8a; color: #93c5fd; margin-right: 6px; }
  .badge.warn { background: #7c2d12; color: #fdba74; }
  .badge.ok { background: #064e3b; color: #6ee7b7; }
  .badge.muted { background: #1f2937; color: #94a3b8; }
  .log { max-height: 360px; overflow-y: auto; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; line-height: 1.55; }
  .row { border-bottom: 1px solid var(--border); padding: 8px 0; }
  .row:last-child { border-bottom: none; }
  button { border: none; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-weight: 600; font-size: 12px; }
  button.primary { background: var(--accent); color: #082f49; }
  button.yes { background: var(--ok); color: #052e16; margin-right: 6px; }
  button.no { background: var(--err); color: #fff; }
  button.sec { background: #1e293b; color: #cbd5e1; margin-right: 6px; }
  button.sec:hover { background: #334155; }
  .launcher { display: grid; gap: 10px; }
  textarea, input[type="text"] { width: 100%; background: #090e1a; color: #f8fafc; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; font-size: 13px; font-family: inherit; }
  .pillars { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .pillars label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; background: #0f172a; border: 1px solid #1f2937; padding: 5px 10px; border-radius: 999px; cursor: pointer; }
  .dispatch-bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .dispatch-bar input[type="text"] { width: 180px; }
  .dispatch-out { font-family: ui-monospace, monospace; font-size: 12px; padding: 8px 10px; border-radius: 8px; background: #0f172a; border: 1px solid #1f2937; display: none; }
  .conn-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; }
  .conn { background: #0b1220; border: 1px solid #1f2937; border-radius: 10px; padding: 12px; }
  .conn-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
  .conn-url { font-family: ui-monospace, monospace; font-size: 11px; color: #94a3b8; word-break: break-all; margin: 6px 0; }
  .conn-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .taint { margin-top: 4px; font-size: 11px; color: #fdba74; }
</style>
</head>
<body>
  <div class="top">
    <div>
      <h1>Know-Mesh — 24/7 Pure-gRPC Personal Agent Mission Control</h1>
      <div class="sub">Live DAG Launcher • 6-Agent Scoped MCP Connectors • Bandit Routing • 3-Tier Shared Memory • Ed25519 Step-Up Approvals</div>
    </div>
    <div class="top-actions">
      <a href="/privacy" target="_blank">Privacy</a>
      <a href="/terms" target="_blank">Terms</a>
      <a href="/.well-known/oauth-protected-resource" target="_blank">OAuth Metadata</a>
      <button class="sec" onclick="logout()">Sign Out</button>
    </div>
  </div>

  <div class="grid">
    <div class="card wide">
      <h2>Live Task Graph Launcher <span class="badge">CompoundPrompt &rarr; DAG</span></h2>
      <div class="launcher">
        <textarea id="prompt" rows="2" placeholder="Describe a multi-agent task (e.g., Research latest AI agent protocols, draft a summary thread, and file follow-up tasks)..."></textarea>
        <div class="dispatch-bar">
          <div class="pillars">
            <label><input type="checkbox" class="pil" value="RESEARCH" checked /> RESEARCH</label>
            <label><input type="checkbox" class="pil" value="CONTENT" /> CONTENT</label>
            <label><input type="checkbox" class="pil" value="MEMORY" /> MEMORY</label>
            <label><input type="checkbox" class="pil" value="TASKS" /> TASKS</label>
            <label><input type="checkbox" class="pil" value="CODING" /> CODING</label>
          </div>
          <input id="ns" type="text" value="global" placeholder="namespace" />
          <button class="primary" onclick="dispatchTask()">Run Task Graph</button>
        </div>
        <div id="dispatch-out" class="dispatch-out"></div>
      </div>
    </div>

    <div class="card wide">
      <h2>6-Agent Connector Setup &amp; Copy-Paste Tokens <span id="conn-count" class="badge muted">Loading...</span></h2>
      <div id="connectors" class="conn-grid"></div>
    </div>

    <div class="card">
      <h2>Pending Ed25519 Step-Up Approvals</h2>
      <div id="tickets" class="log"></div>
    </div>

    <div class="card">
      <h2>3-Tier Shared Memory &amp; Conflict Resolution</h2>
      <div id="memories" class="log"></div>
    </div>

    <div class="card">
      <h2>Capability Bandit Routes</h2>
      <div id="routes" class="log"></div>
    </div>

    <div class="card">
      <h2>Live gRPC Event Stream</h2>
      <div id="events" class="log"></div>
    </div>
  </div>

<script>
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = orig; }, 1200);
  } catch {
    prompt('Copy value:', text);
  }
}

let connectorCache = {};

async function loadConnectors() {
  const r = await fetch('/connectors');
  if (r.status === 401) { location.reload(); return; }
  const data = await r.json();
  const list = data.connectors || [];
  const onlineCount = list.filter(c => c.online).length;
  const countEl = document.getElementById('conn-count');
  countEl.className = 'badge ' + (onlineCount > 0 ? 'ok' : 'warn');
  countEl.textContent = onlineCount + ' / ' + list.length + ' online';

  connectorCache = {};
  document.getElementById('connectors').innerHTML = list.map(c => {
    connectorCache[c.plugin_id] = c;
    const masked = c.scoped_token.slice(0, 8) + '••••••••' + c.scoped_token.slice(-6);
    return '<div class="conn">' +
      '<div class="conn-head"><b>' + esc(c.display_name) + '</b><span class="badge ' + (c.online ? 'ok' : 'warn') + '">' + (c.online ? 'ONLINE' : 'STANDBY') + '</span></div>' +
      '<div style="font-size:11px;color:#94a3b8">' + esc(c.vendor) + ' &bull; <code>' + esc(c.plugin_id) + '</code> &bull; Client: <code>' + esc(c.oauth_client_id) + '</code></div>' +
      '<div class="conn-url">' + esc(c.mcp_url) + '</div>' +
      '<div style="font-size:11px;color:#64748b">Token: <code>' + esc(masked) + '</code></div>' +
      '<div class="conn-actions">' +
        '<button class="sec" onclick="copyConn(\\'' + esc(c.plugin_id) + '\\',\\'url\\',this)">Copy URL</button>' +
        '<button class="sec" onclick="copyConn(\\'' + esc(c.plugin_id) + '\\',\\'token\\',this)">Copy Token</button>' +
        '<button class="sec" onclick="copyConn(\\'' + esc(c.plugin_id) + '\\',\\'json\\',this)">Copy JSON</button>' +
      '</div></div>';
  }).join('');
}

function copyConn(id, kind, btn) {
  const c = connectorCache[id];
  if (!c) return;
  if (kind === 'url') copyText(c.mcp_url, btn);
  else if (kind === 'token') copyText(c.scoped_token, btn);
  else if (kind === 'json') copyText(JSON.stringify(c.config_json, null, 2), btn);
}

async function dispatchTask() {
  const promptVal = document.getElementById('prompt').value.trim();
  const pillars = [...document.querySelectorAll('.pil:checked')].map(el => el.value);
  const namespace = document.getElementById('ns').value.trim() || 'global';
  const out = document.getElementById('dispatch-out');
  if (!promptVal) {
    out.style.display = 'block';
    out.textContent = 'Please enter a prompt first.';
    return;
  }
  out.style.display = 'block';
  out.textContent = 'Dispatching task graph...';
  const r = await fetch('/dispatch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: promptVal, pillars, namespace }),
  });
  const d = await r.json();
  if (!r.ok || !d.ok) {
    out.textContent = 'Error: ' + (d.error || 'Dispatch failed');
  } else if (d.approval_ticket_id) {
    out.textContent = 'Paused for Ed25519 Approval: ticket=' + d.approval_ticket_id + ' (' + d.approval_reason + ')';
  } else {
    out.textContent = 'Dispatched graph ' + d.graph_id + ' -> ' + (d.planned_nodes || []).join(', ');
  }
  refresh();
}

async function resolveConflict(winningId, losingId) {
  await fetch('/conflicts/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ winning_memory_id: winningId, losing_memory_id: losingId, note: 'Resolved via Mission Control UI' }),
  });
  refresh();
}

const evEl = document.getElementById('events');
const es = new EventSource('/events');
es.onmessage = (e) => {
  const d = JSON.parse(e.data);
  const div = document.createElement('div');
  div.className = 'row';
  const ts = d.ts_ms ? new Date(d.ts_ms).toLocaleTimeString() : '';
  div.innerHTML = '<span class="badge muted">' + esc(ts) + '</span><span class="badge">' + esc(d.category) + '</span><b>' + esc(d.plugin_id) + '</b>: ' + esc(d.summary);
  evEl.prepend(div);
  while (evEl.children.length > 80) evEl.removeChild(evEl.lastChild);
};

async function refresh() {
  const r = await fetch('/state');
  if (r.status === 401) { location.reload(); return; }
  const s = await r.json();

  document.getElementById('routes').innerHTML = Object.entries(s.routes || {}).map(([p, list]) =>
    '<div class="row"><b>' + esc(p) + '</b><br>' + list.map(c =>
      '<span class="badge ' + (c.online ? 'ok' : 'warn') + '">' + esc(c.plugin_id) + ' (' + esc(c.utility_score) + ')</span>'
    ).join('') + '</div>'
  ).join('');

  const mems = s.memories || [];
  const bySlot = {};
  for (const m of mems) {
    if (!bySlot[m.slot_id]) bySlot[m.slot_id] = [];
    bySlot[m.slot_id].push(m);
  }

  document.getElementById('memories').innerHTML = mems.map(m => {
    let resolveHtml = '';
    if (m.status === 'CONFLICTED') {
      const peers = (bySlot[m.slot_id] || []).filter(p => p.memory_id !== m.memory_id && p.status !== 'SUPERSEDED');
      if (peers.length > 0) {
        const peer = peers[0];
        resolveHtml = '<div style="margin-top:6px">' +
          '<button class="yes" onclick="resolveConflict(\\'' + esc(m.memory_id) + '\\',\\'' + esc(peer.memory_id) + '\\')">Keep This</button>' +
          '<button class="sec" onclick="resolveConflict(\\'' + esc(peer.memory_id) + '\\',\\'' + esc(m.memory_id) + '\\')">Keep Existing (' + esc(peer.memory_id.slice(0, 8)) + ')</button>' +
          '</div>';
      }
    }
    const badgeCls = m.status === 'CONFLICTED' ? 'warn' : (m.status === 'SUPERSEDED' ? 'muted' : 'ok');
    return '<div class="row"><span class="badge">' + esc(m.tier) + '</span><span class="badge ' + badgeCls + '">' + esc(m.status) + '</span> <b>' + esc(m.slot_id) + '</b> = ' + esc(m.value_text) + resolveHtml + '</div>';
  }).join('') || 'No memories yet.';

  document.getElementById('tickets').innerHTML = (s.tickets || []).map(t => {
    const lineage = Array.isArray(t.taint_lineage) && t.taint_lineage.length > 0
      ? '<div class="taint">Taint lineage: ' + t.taint_lineage.map(x => '<span class="badge warn">' + esc(x) + '</span>').join('') + '</div>'
      : '';
    return '<div class="row"><b>' + esc(t.ticket_id) + '</b> <span class="badge">' + esc(t.tool_id) + '</span><br>' + esc(t.reason) + lineage + '<div style="margin-top:8px">' +
      '<button class="yes" onclick="decide(\\'' + esc(t.ticket_id) + '\\',\\'yes\\')">Approve (Ed25519)</button>' +
      '<button class="no" onclick="decide(\\'' + esc(t.ticket_id) + '\\',\\'no\\')">Reject</button></div></div>';
  }).join('') || 'No pending approvals.';
}

async function decide(id, ans) { await fetch('/approve/' + id + '/' + ans, { method: 'POST' }); refresh(); }
async function logout() { await fetch('/logout', { method: 'POST' }); location.reload(); }

loadConnectors();
refresh();
setInterval(refresh, 2500);
setInterval(loadConnectors, 10000);
</script>
</body>
</html>`;

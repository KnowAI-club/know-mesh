# Let Them Talk — 24/7 Open-Source Pure-gRPC Personal Agent Mesh

Connect **ChatGPT (OpenAI Dots)**, **Gemini Spark (Tasks in Gemini)**, **Grok Bot**, **Meta Muse**, **Muse Spark**, and **Claude Duet** (plus your own custom plugins) into one **24/7 headless, pure-gRPC multi-agent mesh**—complete with **Built-In 3-Tier Shared Memory**, **5 Hot-Swappable Routing Protocols** (switchable live from UI Settings), **Bidirectional Mid-Task Agent Q&A**, and **Zero-Trust DIFC Security**.

> **100% Open-Source, Zero Hard-Coding & Zero Laptop Dependency:** Self-host on your own domain, VPS, existing Nginx/Traefik server, home lab, or PaaS. Every routing protocol, SLA, plugin override, memory threshold, and DIFC policy is configurable live from **Mission Control UI Settings** or gRPC without restarting.

## Linked Repositories (`KnowAI-club`)
- **Parent Umbrella:** `KnowAI-club/let-them-talk` *(this repository)*
- **Canonical Protobuf ABI:** `packages/proto` $\rightarrow$ `KnowAI-club/let-them-talk-proto`
- **Pure-gRPC Control Server:** `packages/core` $\rightarrow$ `KnowAI-club/let-them-talk-core`
- **Bidirectional SDK & 6 Agent Plugins:** `packages/plugins` $\rightarrow$ `KnowAI-club/let-them-talk-plugins`

## Self-Host in 60 Seconds

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/let-them-talk.git
cd let-them-talk
./scripts/install.sh --domain mesh.yourdomain.com
```

Or run locally for development:

```bash
npm install
npm run demo    # Live 6-agent pure-gRPC demonstration
npm test        # Full red-team + live-settings verification suite
npm run up      # Control Server + Cloud Ingress + Mission Control UI
```

## Documentation Index
- **Self-Hosting Guide (5 Topologies):** [docs/SELF-HOSTING-GUIDE.md](./docs/SELF-HOSTING-GUIDE.md)
- **Live Runtime Settings & 5 Routing Protocols:** [docs/RUNTIME-SETTINGS-AND-ROUTING.md](./docs/RUNTIME-SETTINGS-AND-ROUTING.md)
- **Plugin Marketplace Publishing Guide:** [docs/PLUGIN-PUBLISHING-GUIDE.md](./docs/PLUGIN-PUBLISHING-GUIDE.md)
- **Multi-Channel Launch & Marketing Kit:** [docs/MARKETING-LAUNCH-KIT.md](./docs/MARKETING-LAUNCH-KIT.md)
- **Complete Architecture & Component Docs:** [docs/ARCHITECTURE_MASTER.md](./docs/ARCHITECTURE_MASTER.md)
- **Contributing:** [CONTRIBUTING.md](./CONTRIBUTING.md)

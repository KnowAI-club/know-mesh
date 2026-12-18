# Know-Mesh — 24/7 Pure-gRPC Personal Agent Mesh

Connect **ChatGPT (OpenAI Dots)**, **Gemini Spark (Tasks in Gemini)**, **Grok Bot**, **Meta Muse**, **Muse Spark**, and **Claude Duet** into one **24/7 headless, pure-gRPC multi-agent mesh**—complete with **Built-In 3-Tier Shared Memory**, **Dynamic Capability Routing**, **Bidirectional Mid-Task Agent Q&A**, and **Zero-Trust DIFC Security**.

> **Zero Laptop Dependency:** Runs 24/7 headlessly on any \$4/mo cloud VPS via `docker compose up -d` with automatic public-CA TLS `:443` (passes Meta Sentinel and all cloud vendor egress proxies), while also running locally on macOS/Linux/Windows for rapid development.

## Linked Repositories (`KnowAI-club`)
- **Parent Umbrella:** `KnowAI-club/know-mesh` *(this repository)*
- **Canonical Protobuf ABI:** `packages/proto` $\rightarrow$ `KnowAI-club/know-mesh-proto`
- **Pure-gRPC Control Server:** `packages/core` $\rightarrow$ `KnowAI-club/know-mesh-core`
- **Bidirectional SDK & 6 Agent Plugins:** `packages/plugins` $\rightarrow$ `KnowAI-club/know-mesh-plugins`

## Quickstart (< 60 Seconds)

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/know-mesh.git
cd know-mesh
npm install

# Run the live 6-agent pure-gRPC demonstration
npm run demo

# Run the complete red-team verification suite
npm test

# Start the 24/7 headless Control Server + Cloud Ingress + Mission Control UI
npm run up
```

## Full Architecture & Component Docs
Read the complete index of every service, RPC endpoint, Protobuf schema, SQLite table, and data-processing pipeline in [docs/ARCHITECTURE_MASTER.md](./docs/ARCHITECTURE_MASTER.md).

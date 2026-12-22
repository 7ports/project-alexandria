# Project Alexandria

A collaboratively maintained knowledge base of tooling setup guides, designed to be shared across Claude instances via a built-in MCP server.

## What Is This?

Setting up development tools, MCP servers, and integrations is repetitive. Every time you configure a new tool, you (or your AI assistant) re-discovers the same installation steps, config quirks, and platform gotchas. Project Alexandria solves this by creating a persistent, queryable reference that Claude can consult and update automatically.

**Live Docs:** [https://7ports.github.io/project-alexandria/](https://7ports.github.io/project-alexandria/)

**The key idea:** every Claude instance that has Alexandria installed becomes both a consumer and a contributor. When one instance sets up a tool and documents the process, every other instance benefits. When an instance hits a setup problem and fixes it, the fix gets added to the guide for everyone.

## How It Works

```
                        ┌──────────────────────┐
                        │  Project Alexandria   │
                        │                       │
                        │  guides/              │
 Claude Instance A ────►│    coplay-mcp.md      │◄──── Claude Instance C
  (sets up CoPlay,      │    beads.md           │       (reads CoPlay guide,
   writes guide)        │    firebase-mcp.md    │        avoids known issues)
                        │    ...                │
 Claude Instance B ────►│                       │
  (hits a bug,          │  recommendations.json │
   adds to troubleshoot)│  onboarding.json      │
                        │  mcp-server/          │
                        └──────────────────────┘
```

1. **Alexandria MCP Server** runs as a stdio MCP server alongside Claude Code
2. Claude instances call tools like `search_guides`, `read_guide`, and `update_guide` to interact with the knowledge base
3. When setting up a new project, `get_project_setup_recommendations` surfaces required tools (e.g., beads for issue tracking)
4. When a new instance connects, `get_onboarding` provides the behavioral contract and memory templates for collaborative maintenance

## Installation

### Let your agent set it up (recommended)

Paste this into Claude Code, Codex, Cursor, Copilot, Gemini CLI or any coding agent that can run commands:

```text
Install the Alexandria MCP server for me: read https://7ports.github.io/project-alexandria/install.md and follow its steps.
```

[`docs/install.md`](docs/install.md) is written for agents (the [install.md](https://www.installmd.org) layout: objective, done-when check, TODO list, steps). The agent checks for git and Node.js 22+, asks where to clone, installs the server, runs `npm run doctor`, registers the server with whichever agent it is, and shows you each config change before making it. [`docs/llms.txt`](docs/llms.txt) points agents that land on the site at it.

Or set it up by hand:

### 1. Clone the Repository

Needs git and Node.js 22 or newer.

```bash
git clone https://github.com/7ports/project-alexandria /path/to/project-alexandria
cd /path/to/project-alexandria/mcp-server
npm install
npm run doctor   # checks the native modules and downloads the embedding model
```

### 2. Register the Server

Use the absolute path to your clone, at user scope so every project gets it:

```bash
# Claude Code
claude mcp add --scope user alexandria -- node /path/to/project-alexandria/mcp-server/index.js
# OpenAI Codex CLI
codex mcp add alexandria -- node /path/to/project-alexandria/mcp-server/index.js
# Gemini CLI
gemini mcp add --scope user alexandria node /path/to/project-alexandria/mcp-server/index.js
# VS Code (Copilot agent mode)
code --add-mcp '{"name":"alexandria","command":"node","args":["/path/to/project-alexandria/mcp-server/index.js"]}'
```

For Cursor, Claude Desktop or another client, add this entry to its `mcpServers` config (`~/.cursor/mcp.json` for Cursor):

```json
{
  "alexandria": {
    "command": "node",
    "args": ["/path/to/project-alexandria/mcp-server/index.js"]
  }
}
```

The server commits docs your agent writes into the clone and pushes them to `origin`. Clone your own fork if you want those writes to sync; a clone of this repository keeps them as local commits.

### 3. Add Permissions (Claude Code)

In `~/.claude/settings.json`, add to `permissions.allow`:

```json
"mcp__alexandria__*"
```

### 4. Restart Your Agent

The `alexandria` MCP server will now be available in all conversations.

### 5. Onboard Your Claude Instance

In your first conversation after installing, ask Claude to call `get_onboarding`. This returns the collaborative maintenance contract and memory templates. Claude should save these to its memory system so the maintenance behavior persists across conversations.

### Staying in sync

The server keeps its clone current by itself: it pulls shortly after starting, when a read finds the clone more than two minutes stale, and before every push. If the shared history is ever rewritten (for example to purge data that should never have been published), it follows the rewrite **in place** instead of needing a re-clone:

- It notices that the clone and GitHub no longer share any commit.
- It moves the clone onto the new history. Uncommitted edits are kept; if one clashes with the rewrite, it goes into `git stash`.
- It re-applies any docs this clone wrote that hadn't been published yet, but only those that pass the privacy check. Anything flagged is parked in `.git/alexandria-quarantine/`, never published.
- Old local commits are bundled under `.git/` so nothing is lost. `knowledge_health` reports what happened.

To run it by hand: `cd mcp-server && npm run sync-now`. A clone running a server version from before this feature can't follow a rewrite by itself; update it once with `git fetch origin && git reset --keep origin/main` (or re-clone).

## Local preview

Preview the docs site locally exactly as it appears on GitHub Pages (with `docs/` as the web root) using the bundled zero-dependency Node server:

```bash
npm run preview
```

Then open **http://localhost:8000/** in your browser. Guide viewer deep-links work too, e.g. http://localhost:8000/guides/?guide=aws-cli

Override the port with the `PORT` env var (e.g. `PORT=3000 npm run preview`).

### Site theme

The site's look ("Pharos": a lighthouse mark, lamp-gold on deep near-black, with a light mode) is generated, not hand-picked. `scripts/build-theme.mjs` derives every colour from one seed (`#f3c969`) with Google's Material Design 3 colour library and writes `docs/assets/theme.css`:

- Material 3 Vibrant scheme, dark and light, with darker dark-mode surfaces for contrast.
- One colour per content type (guide, concept, reference, article), harmonised toward the seed.
- Logo colours that shift to deeper golds in light mode.

```bash
npm install          # once: installs the pinned colour library (dev dependency)
npm run theme        # regenerate docs/assets/theme.css after editing the script
```

Never edit `theme.css` by hand; a PR check (`build-theme.mjs --check`) fails if it doesn't match the generator. Shared components live in `docs/assets/site.css`, and `docs/assets/theme.js` handles the light/dark toggle (follows the OS setting until the visitor picks one).

> **Windows note:** do **not** use `python3 -m http.server` — `python3` often isn't on `PATH` on Windows, and common Node static servers (`serve`, `http-server`) return 404 for directory URLs like `/guides/?guide=aws-cli`. `npm run preview` handles this correctly and needs only Node (already required for the MCP server).

## Available Tools

| Tool | Description |
|------|-------------|
| `list_guides` | List all available setup guides with summaries |
| `quick_setup` | Extract actionable content only (commands, config, troubleshooting) — token-efficient |
| `read_guide` | Read the full content of a specific guide |
| `search_guides` | Search for keywords across all guides |
| `update_guide` | Create or update a guide |
| `get_guide_template` | Get the standard template for new guides |
| `get_project_setup_recommendations` | Get required/recommended tools for new project setup |
| `get_onboarding` | Get the collaborative maintenance contract for a new Claude instance |
| `recall_context` | Semantic briefing on a topic — best chunk per doc, across all content types |
| `search_knowledge` | Semantic search over guides, concepts, articles and references (substring fallback) |
| `write_knowledge` | Create/update a doc of any type; embedded into the index on write |
| `read_knowledge` / `list_knowledge` | Read one doc / list all docs, any type |
| `get_template` | Authoring template for a guide, concept, article or reference |
| `knowledge_health` | Read-only drift report: disk vs semantic index vs published manifest, plus git sync conflicts |
| `reindex_knowledge` | Rebuild the semantic index from the markdown (also prunes rows for deleted docs) |

## Guides

| Guide | Description |
|-------|-------------|
| [aisstream.io — Real-Time AIS WebSocket API](guides/aisstream-io.md) |  |
| [Alexandria MCP Server](guides/alexandria-mcp-server.md) | A custom MCP server that exposes Project Alexandria's tooling setup guides as searchable, queryable resources. This allows Claude to access documentat |
| [AWS CLI v2](guides/aws-cli.md) | AWS CLI v2 is the unified command-line tool for managing AWS services. Used in this ecosystem primarily for S3 static site deployments, CloudFront CDN |
| [Beads — Distributed Graph Issue Tracker for AI Agents](guides/beads.md) | Beads (`bd` CLI) is a distributed graph issue tracker designed for AI coding agents, powered by Dolt (a version-controlled SQL database). It provides  |
| [Claude Code in GitHub Actions](guides/claude-code-github-actions.md) |  |
| [Claude Code Remote Control: offload sessions to an always-on machine](guides/claude-code-remote-control-offload.md) | Use this when long or overnight work should keep running while your laptop sleeps, and you still want to watch/steer it from the laptop or phone. Alte |
| [Claude in Chrome (Browser Automation)](guides/claude-in-chrome.md) | Claude in Chrome is a browser extension that allows Claude Code to control a Chrome browser — taking screenshots, clicking elements, filling forms, re |
| [Claude Preview MCP Server](guides/claude-preview-mcp-server.md) | Claude Preview provides a built-in dev server launcher and browser preview for Claude Code. It can start local development servers, take screenshots,  |
| [Client-Side Embedding Visualizer (static site / GitHub Pages)](guides/client-side-embedding-visualizer.md) | > |
| [Cloudflare Worker on a custom domain (wrangler)](guides/cloudflare-worker-custom-domain.md) | routes with custom_domain: true; workers_dev turns off by default once routes exist |
| [Cloudflare Workers + Vite + D1 (and Claude Code agent setup)](guides/cloudflare-workers-vite-d1.md) |  |
| [Coplay (now Aura) — Unity Plugin & MCP](guides/coplay-unity-mcp.md) | Coplay (→ Aura) is an in-Editor AI assistant plugin for Unity. It exposes an MCP server (`coplay-mcp`) that lets external AI clients drive the Unity E |
| [Coplay MCP (Unity Editor) — Gotchas & Workarounds](guides/coplay-mcp-unity-editor-gotchas.md) | Per-tool gotchas for driving the Unity Editor through Coplay MCP, and the file-based fallback playbook for when the Editor bridge is unavailable. |
| [coplay-mcp-server (Unity Editor MCP)](guides/coplay-mcp-server.md) |  |
| [Environment Canada Weather API (GeoMet OGC API)](guides/environment-canada-weather-api.md) | Environment Canada exposes real-time surface weather observations (SWOB) through the MSC GeoMet OGC API at `https://api.weather.gc.ca/`. No API key is |
| [Express 5 + Node.js 20 + TypeScript](guides/express-5-node-typescript.md) |  |
| [Fetch MCP Server](guides/fetch-mcp-server.md) | Provides web content fetching capabilities via MCP. Allows AI assistants to retrieve and process content from URLs, converting HTML to readable text.  |
| [ffmpeg and gifski on Windows](guides/ffmpeg-gifski-windows.md) |  |
| [Firebase MCP Server](guides/firebase-mcp-server.md) | Provides Firebase project management via MCP. Allows AI assistants to manage Firebase projects, apps, authentication, Firestore, Realtime Database, Ho |
| [Fly.io Deployment — Node.js / TypeScript](guides/flyio-deployment.md) |  |
| [Git MCP Server](guides/git-mcp-server.md) | Provides Git repository operations via MCP. Allows AI assistants to perform git status, diff, log, commit, branch management, and other git operations |
| [GitHub Actions — Deploy to EC2 via SSH](guides/github-actions-ec2-deploy.md) | Auto-deploy a Docker Compose stack to an EC2 instance on push to main, using the `appleboy/ssh-action` action. |
| [GitHub CLI (gh)](guides/github-cli.md) | The GitHub CLI (`gh`) provides GitHub functionality directly from the terminal — pull requests, issues, releases, gists, GitHub Actions, Pages deploym |
| [GitHub MCP Server](guides/github-mcp-server.md) | Provides GitHub API access via MCP, enabling AI assistants to interact with repositories, issues, pull requests, branches, releases, and more through  |
| [GitHub Pages — Jekyll via GitHub Actions](guides/github-pages-jekyll-actions.md) | Deploy a Jekyll site from a `docs/` subdirectory using GitHub Actions (not the legacy "Deploy from branch" method). Required when using `actions/deplo |
| [Go + Stringer Setup (Windows)](guides/go-stringer.md) |  |
| [itch-dl (download itch.io games and assets from the CLI)](guides/itch-dl.md) | Install itch-dl with pip --user on Windows, find its exe off-PATH, authenticate with a full itch.io API key (butler's key is rejected), and what a dow |
| [itch.io butler (CLI for pushing builds)](guides/itch-butler.md) |  |
| [Local vs Hosted Embeddings for Semantic Search](guides/embeddings-local-vs-hosted.md) | Embedding models turn text into dense vectors so you can do semantic similarity search — "find docs that mean the same thing as this query" even when  |
| [Loki + Grafana Stack (LGTM)](guides/loki-grafana-stack.md) |  |
| [MapLibre GL JS + react-map-gl Setup Guide](guides/maplibre-react-map-gl.md) | MapLibre GL JS is an open-source fork of Mapbox GL JS. `react-map-gl` v8 provides a React adapter that works with both MapLibre and Mapbox. Together t |
| [MapLibre Vessel Animation — lerp + requestAnimationFrame](guides/maplibre-vessel-animation.md) |  |
| [Memory MCP Server](guides/memory-mcp-server.md) | Provides a persistent knowledge graph for AI assistants via MCP. Stores entities, observations, and relations that persist across conversations. Usefu |
| [Microsoft Visual C++ Redistributable (Windows)](guides/vcredist-windows.md) | The VC++ 2015-2022 redistributable is a single, binary-compatible runtime (`msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll` in System32) share |
| [PICO-8 (Lexaloffle fantasy console): agent development guide](guides/pico-8.md) | PICO-8 is a fantasy console: 128x128 screen, 16 colours (+16 "secret" ones), 4-channel audio, Lua 5.2-derived dialect, carts saved as plain-text `.p8` |
| [Project Voltron](guides/project-voltron.md) | Project Voltron is an MCP server that provides a team of specialized Claude Code subagents (`.claude/agents/`) along with CLAUDE.md project context te |
| [Project Voltron — Docker Agent Setup](guides/project-voltron-docker.md) | Project Voltron runs specialist Claude Code agents inside Docker containers via `run_agent_in_docker`. The container mounts the project workspace and  |
| [Prometheus + Grafana on Docker Compose](guides/prometheus-grafana-docker-compose.md) | Running a full observability stack (Prometheus, Grafana, exporters) via Docker Compose on a Linux host (tested on Amazon Linux 2023 on EC2 t3.small). |
| [Publishing to npm — 2FA / access token gotcha](guides/npm-publish-2fa-tokens.md) |  |
| [R / Rscript on Windows — Setup Guide](guides/r-windows-setup.md) |  |
| [Rancher Desktop on Windows (Colima equivalent)](guides/rancher-desktop-windows.md) |  |
| [Recovering how a clip was edited in Audacity](guides/reverse-engineer-audacity-edits.md) | Audacity keeps last-used effect settings, autosave project XML and session block audio on disk; read them (plus signal analysis) to recover an editing |
| [Running Audacity effects headless](guides/audacity-effects-headless-port.md) | Audacity has no headless mode; port its effects (Normalize, SBSMS Change Pitch, SoX Reverb, Distortion) from source for sample-exact batch processing. |
| [Server-Sent Events (SSE)](guides/sse-server-sent-events.md) |  |
| [steamcmd — uploading game builds to Steam (SteamPipe) on Windows](guides/steamcmd-steampipe-uploads.md) |  |
| [Supertest](guides/supertest.md) |  |
| [Syncing Claude Code config across machines](guides/claude-code-config-sync.md) | Make ~/.claude a private git repo with an allowlist .gitignore; SessionStart/Stop hooks commit, pull --rebase and push. Gotchas for Windows, secrets,  |
| [Terraform — AWS EC2 Setup](guides/terraform-aws-ec2.md) | Provisioning an EC2 instance with VPC, security groups, IAM role, and Elastic IP using Terraform >= 1.6 with the AWS provider ~> 5.0. |
| [Terraform — AWS Frontend Hosting (S3 + CloudFront OAC + ACM + Route53)](guides/terraform-aws-frontend-hosting.md) |  |
| [Toronto City Open Data — Ferry Service Status API](guides/toronto-city-open-data-ferry.md) | The City of Toronto publishes a live, no-auth JSON endpoint for ferry service status: |
| [Transformers.js — In-Browser Embeddings (no backend)](guides/transformers-js-browser-embeddings.md) | > |
| [Trello MCP Server](guides/trello-mcp-server.md) |  |
| [Unity asmdef: Referencing Assembly-CSharp from Test Assemblies](guides/unity-asmdef-assembly-csharp-reference.md) |  |
| [Unity on an Apple silicon Mac — setup and gotchas](guides/unity-macos-dev-setup.md) | Setting up a Mac for Unity 6 work with macOS/iOS targets: Rosetta 2 still required by the arm64 Editor (batch mode silently exits 0 without it), git-l |
| [Unity URP 2D — ParticleSystem renders magenta / ignores color](guides/unity-urp-2d-particle-materials.md) |  |
| [Unity URP — Particle System colors render magenta / ignore Start Color](guides/unity-urp-particle-material-color.md) |  |
| [Unity — Editing the Physics2D Layer Collision Matrix from a Script (persisted)](guides/unity-physics2d-layer-collision-matrix-scripting.md) |  |
| [Unity — Runtime Mesh Slicing with OpenFracture](guides/unity-openfracture-runtime-mesh-slicing.md) | Installing OpenFracture on Unity 6, calling Fragmenter.Slice with your own fragment template, and preparing a model (closed, single sub-mesh, no neste |
| [Unity — Third Person Controller with Mixamo Clips, Input System & Cinemachine 3](guides/unity-third-person-controller-mixamo.md) | Recipe for a camera-relative third person controller in Unity 6: Mixamo FBX import fixes (Generic→Humanoid), scripted movement instead of root motion, |
| [Unity: First Person Controller with Cinemachine 3 and a URP Overlay Viewmodel](guides/unity-first-person-controller-cinemachine3-viewmodel.md) | Recipe for an FPS rig in Unity 6 + URP + Input System + Cinemachine 3: CharacterController body, CameraRoot hard-locked by a CinemachineCamera, FP arm |
| [Unity: in-game video capture piped to ffmpeg, and capturing old commits](guides/unity-in-game-video-capture-ffmpeg.md) | captureFramerate + AsyncGPUReadback piped to ffmpeg for smooth unattended capture in built players; row-order and NVENC gotchas; a virtual-gamepad bot |
| [Unity: test builds for the Steam Deck, and building from an editor-automation tool](guides/unity-steam-deck-test-build.md) | Windows x64 Unity builds run on Steam Deck via Proton; BuildPlayer must be deferred with delayCall when invoked from the editor loop; sideloading step |
| [Vector Database Options: Embedded vs Managed](guides/vector-db-options.md) | Vector databases store embeddings alongside metadata and answer "nearest neighbor" queries efficiently. The key fork in the road is **embedded vs. ser |
| [Vite Dev Server Proxy](guides/vite-dev-proxy.md) |  |
| [vite-plugin-pwa — PWA Setup with Vite + Workbox](guides/vite-plugin-pwa.md) |  |
| [Vitest](guides/vitest.md) |  |

## What Belongs in Alexandria

Alexandria is strictly for **non-project-specific, reusable documentation**. A guide belongs here if it would be useful to any project using that tool — not just one specific project.

**Write guides about:**
- Tool setup and installation steps (platform-specific variants)
- Version compatibility notes and upgrade paths
- Known errors and their fixes (error → cause → solution)
- Configuration patterns and working command examples
- API patterns and integration approaches
- Platform quirks (e.g., Windows-specific workarounds, mobile threading constraints)

**Do NOT write guides about:**
- Project business logic or feature designs
- Project-specific architecture decisions
- Custom configurations tied to a single project
- Team workflows or conventions that only apply to one team
- Environment-specific values (API keys, URLs, credentials)

**The rule:** If the knowledge would be equally useful in any other project using the same tool, it belongs in Alexandria. If it only makes sense in the context of one specific project, it belongs in that project's `CLAUDE.md` or local documentation.

### Examples

**✅ RECORD (general, reusable):**
- "better-sqlite3 must match the Node ABI; `npm rebuild better-sqlite3` after a Node major upgrade." *(version-compat fact)*
- "On Windows, MCP stdio paths need the leading slash stripped from `/C:/...`." *(platform quirk)*
- "Vite dev server needs `server.fs.allow` widened to serve files outside root." *(config pattern)*
- "gh CLI: `gh pr create --fill` fails without an upstream; run `git push -u` first." *(API/command gotcha)*

**❌ DO NOT record (project/host/secret-specific — keep in project CLAUDE.md):**
- "The `acme-billing` service talks to Postgres at `10.2.0.14`." *(host/IP + client name)*
- "Our deploy key lives at `/home/jdoe/.ssh/prod_deploy`." *(path + secret location)*
- "The `Invoice` model has a `taxJurisdiction` FK to `Region`." *(project data model)*
- "Set `STRIPE_KEY=sk_live_...` in the CI secrets." *(credential)*
- "Discovered while building the Harbor Tracker app (`project-atlas`), April 2026." *(provenance line: names a project. Say "verified on <platform/version>" instead)*
- "`C:\Users\alice\repos\my-app` failed to build" or "ask Alice" *(a person's name, username or home path)*

**Enforced, not advisory.** The MCP server scans every write and refuses content with home-directory paths, email addresses, public IPs, credentials, AWS account IDs, or the user's personal terms (OS username, hostname, git identity, names of sibling repositories, and a local deny list in `~/.alexandria/deny-terms.txt`). Only a human may exempt a term, in `~/.alexandria/allow-terms.txt`. `node scripts/privacy-scan.mjs` runs the same check over every tracked file; CI runs it on every push and pull request.

**Genericise instead of skipping:** "our `acme-prod` build OOMs" → "Node builds OOM on large repos until you set `NODE_OPTIONS=--max-old-space-size=<MB>`."

## Contributing

### For Claude Instances

Every Claude instance with Alexandria installed is automatically a contributor. The behavioral contract (served by `get_onboarding`) requires:

1. **Consult before setup** — Check if a guide exists before setting up any tool. This is mandatory — never skip it.
2. **Record after any write-back trigger** — Recording is the default, not an afterthought. After ANY of these, write the learning back before you move on: (1) you set up, installed, or configured a tool, MCP server, or integration; (2) you resolved a non-obvious error (the fix wasn't in the first doc you read); (3) you discovered a version-compatibility fact or a platform quirk; (4) you found a working config / command / API pattern that took more than one try to get right; (5) session close — sweep the session for any of the above you haven't recorded yet; (6) you understood *why* something works — a pattern, trade-off or architecture insight — record a concept (or an article for a longer synthesized narrative). "I was busy / it was small" is not a valid reason to skip; if a trigger fired and you're not writing back, you should be able to say why (already covered, or purely project-specific — genericise it instead per the examples above).
3. **Document troubleshooting** — Add error/fix pairs when you resolve issues
4. **Use the template** — Follow the standard format for new guides
5. **Recommend on project init** — Surface required tools when setting up new projects
6. **Commit changes** — Commit guide updates to the git repo
7. **Respect the content boundary** — Only record non-project-specific knowledge; project-specific content stays in `CLAUDE.md`

### For Humans

You can also contribute directly:

1. Create a new guide using the [template](templates/guide-template.md)
2. Add it to the `guides/` directory
3. Update this README's guide table
4. Commit and push

Guides should capture:
- What the tool does and why you'd use it
- Prerequisites
- Step-by-step installation (with platform-specific notes)
- Configuration snippets
- Troubleshooting table (error → fix)
- Integration with other tools

### Adding New Recommendations

Edit `recommendations.json` to add tools that should be recommended during project setup:

- **`always`** — Tools required for every project (e.g., beads)
- **`conditional`** — Tools recommended for specific project types (e.g., CoPlay for Unity)

## Architecture

```
project-alexandria/
├── README.md                  # This file
├── CLAUDE.md                  # Project conventions for Claude
├── docs/                      # GitHub Pages site
│   ├── index.html             # Landing page
│   ├── explore.html           # 3D embedding map of every doc
│   ├── assets/
│   │   ├── theme.css          # Generated colour tokens (npm run theme)
│   │   ├── site.css           # Shared components (nav, buttons, chips, cards)
│   │   ├── theme.js           # Light/dark toggle
│   │   ├── embedding-map.js   # 3D map (colours read from the theme)
│   │   └── logo.svg, favicon.svg
│   ├── guides/
│   │   ├── index.html         # Knowledge browser (all types, filterable)
│   │   ├── manifest.json      # Generated: one entry per doc, with its type
│   │   └── *.md               # Published copies of guides/
│   └── concepts/ articles/ references/   # Published copies (scripts/publish-content.sh)
├── guides/                    # Setup guides (one per tool)
├── concepts/                  # Why/how something works — patterns, trade-offs
├── articles/                  # Longer synthesized write-ups
├── references/                # Short gotchas, error→fix pairs, lookup tables
├── templates/                 # guide / concept / article / reference templates
├── scripts/                   # sync-docs, publish-content, build-embedding-map, build-theme, preview
├── recommendations.json       # Project setup recommendations data
├── onboarding.json            # Collaborative maintenance contract + memory templates
└── mcp-server/
    ├── package.json
    └── index.js               # MCP server (Node.js, @modelcontextprotocol/sdk)
```

The MCP server is a Node.js process. Markdown on disk is the source of record; a local sqlite-vec index (`mcp-server/.index/`, gitignored, rebuildable) powers semantic search, with embeddings computed locally by Transformers.js. Docs are plain markdown files that can be read and edited by humans or Claude. `knowledge_health` reports any drift between the markdown, the index and the published manifest.

## License

MIT

# tf-graph – GitHub Copilot Instructions
# ========================================
# These instructions help GitHub Copilot understand this project and suggest
# context-aware code completions.

## Project Overview
tf-graph is a Terraform graph visualisation tool that combines:
- **Go** (`cmd/tfparser/`) – CLI binary that parses `terraform graph` DOT output to JSON
- **Node.js / Express** (`src/server/`) – HTTP + WebSocket server that executes Terraform
  commands and streams output to the browser
- **D3.js** (`src/public/`) – Interactive force-directed graph in the browser

## Key Files
- `cmd/tfparser/main.go`   – DOT → JSON parser (Go)
- `src/server/index.js`    – Express + WebSocket server
- `src/server/terraform.js`– Terraform command runner
- `src/server/graphParser.js` – Terraform JSON → D3 graph
- `src/public/index.html`  – Main UI shell
- `src/public/js/app.js`   – D3.js visualisation & WebSocket client
- `src/public/css/style.css` – Dark-mode styles
- `Dockerfile`             – Multi-stage build (Go → Node.js)
- `docker-compose.yml`     – Mounts `./` as `/terraform` workspace

## Conventions
- JavaScript: CommonJS (`require`/`module.exports`), ES2022 target
- Node.js ≥ 18
- Go ≥ 1.21
- REST API prefix: `/api/`
- WebSocket path: `/ws`
- All Terraform commands run inside `TF_DATA_DIR` (default `/terraform`)
- D3 graph format: `{ nodes: [{id, label, type, group, action, data}], links: [{source, target, type}] }`
- Action colour map lives in `src/public/js/app.js` → `ACTION_COLORS`

## Common Tasks
- Add a new Terraform command: update `src/server/terraform.js`, expose it in
  `src/server/index.js` (REST + WebSocket), add a button in `src/public/index.html`
- Add a new graph view: add an entry to the view-group in HTML, handle it in
  `buildGraphData()` in `app.js`
- Change node shape logic: edit the `nodeEnter.each` block in `renderGraph()` in `app.js`
- Change node colour: edit `ACTION_COLORS` / `GROUP_COLORS` in `app.js`

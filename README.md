# tf-graph

> **Interactive Terraform graph visualiser** – plan & state as a live, colourised D3.js force-directed graph running in Docker.

---

## Features

| Feature | Detail |
| --- | --- |
| **State graph** | Visualise existing `terraform.tfstate` resources as an interactive graph |
| **Plan graph** | Run `terraform plan` and see planned changes overlaid in colour |
| **Overlay view** | Show state + plan side-by-side in a single merged graph |
| **Action colours** | 🟢 Create · 🟡 Update · 🔴 Destroy · 🟣 Replace · ⚫ No-op · 🔵 State |
| **Node inspector** | Click any node to see its attributes and trigger targeted actions |
| **Destroy target** | Select a resource and destroy only that Terraform target |
| **Live terminal** | All `terraform` output streams to the in-browser terminal in real time |
| **DOT graph** | Load the raw `terraform graph` dependency graph (Go parser) |
| **Copilot-enabled** | `.github/copilot-instructions.md` included for in-IDE suggestions |

---

## Quick Start

### Docker Compose (recommended)

```bash
# From the directory containing your *.tf files:
git clone https://github.com/abuxton/tf-graph.git
cd tf-graph

# Build and start (mounts the current directory as the Terraform workspace)
docker compose up --build

# Open in browser
open http://localhost:3000
```

The container mounts `.` (current working directory on the host) as `/terraform` inside the container. Point it at any Terraform workspace by running from that directory or by setting `TF_DATA_DIR`:

```bash
TF_DATA_DIR=/path/to/my/tf docker compose up
```

### Custom port

```bash
PORT=8080 docker compose up
```

### Local development (Node.js only)

> Requires: Node ≥ 18, Go ≥ 1.21, Terraform CLI on `$PATH`

```bash
# Build the Go parser binary
go build -o tfparser ./cmd/tfparser/main.go

# Install Node dependencies
npm install

# Run server (listens on http://localhost:3000 by default)
TF_DATA_DIR=/path/to/terraform PORT=3000 npm start
```

### Taskfile workflow (recommended for local automation)

> Requires: [Task](https://taskfile.dev), Node ≥ 18, Go ≥ 1.21, Terraform CLI on `$PATH`

```bash
# Create local environment file
cp .env.example .env

# List available tasks
task

# Install Node dependencies and build the Go parser
task node:install
task go:build-parser

# Start the app locally (defaults: TF_DATA_DIR=/terraform, PORT=3000)
task app:run

# Start with a custom Terraform directory and port
task app:run-with-dir TF_DATA_DIR=example PORT=3001
```

Task automatically loads variables from `.env` (if present). CLI-provided variables still override `.env` values.

### Testing with Taskfile

```bash
# Go unit tests
task go:test

# Verify terraform CLI is available
task terraform:check

# Example smoke test:
# - starts server against ./example
# - checks API endpoints
# - stops server automatically
task test:example-smoke

# Full test path used by this repo
task test:ci
```

### Docker / deploy-style tasks

```bash
# Build local image
task docker:build

# Start compose stack in foreground
task docker:up

# Start compose stack in detached mode (deployment-style)
task docker:deploy

# Stream logs and stop stack
task docker:logs
task docker:down
```

### Formatting and utility tasks

```bash
task go:format
task node:format
task node:lint
task clean
task build:all
```

---

## Architecture

```text
┌─────────────────────────────────────────┐
│  Browser (D3.js)                        │
│  • Force-directed graph                 │
│  • WebSocket terminal                   │
│  • Click-to-action sidebar              │
└──────────────────┬──────────────────────┘
                   │ HTTP / WebSocket
┌──────────────────▼──────────────────────┐
│  Node.js / Express  (src/server/)       │
│  • REST: /api/state /api/plan /api/graph│
│  • WS /ws  – stream tf command output  │
│  • Spawns terraform CLI                 │
└──────────┬───────────────────┬──────────┘
           │ child_process     │ execFile
┌──────────▼──────────┐  ┌────▼──────────┐
│  terraform CLI      │  │  tfparser     │
│  (HashiCorp binary) │  │  (Go binary)  │
│                     │  │  DOT → JSON   │
└──────────┬──────────┘  └───────────────┘
           │
┌──────────▼──────────┐
│  /terraform (mount) │
│  *.tf  *.tfstate    │
└─────────────────────┘
```

---

## UI Walkthrough

1. **Plan** – Clicks `terraform init` then `terraform plan`; the plan graph is rendered in the canvas.
2. **Apply** – Applies the saved plan; state graph refreshes automatically.
3. **Refresh** – Re-reads `terraform show -json` and redraws the state graph.
4. **Overlay** – Toggle shows state nodes (blue) + plan changes overlaid.
5. **DOT graph** – Loads `terraform graph` output parsed by the Go binary.
6. **Click a node** – Sidebar shows resource attributes and action buttons:
   - *Destroy this resource* – runs `terraform destroy -target=<address>`
   - *Apply (this resource)* – triggers apply (uses existing plan)

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `TF_DATA_DIR` | `/terraform` | Terraform workspace directory |
| `TFPARSER_BIN` | `/usr/local/bin/tfparser` | Path to compiled Go parser |

---

## License

[Unlicense](LICENSE) – public domain.

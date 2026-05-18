'use strict';

/**
 * tf-graph server – Express + WebSocket
 *
 * Environment variables:
 *   PORT          HTTP port to listen on (default: 3000)
 *   TF_DATA_DIR   Directory containing Terraform configs (default: /terraform)
 *   TFPARSER_BIN  Path to the compiled tfparser Go binary
 */

const http = require('http');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const { randomUUID } = require('crypto');

const tf = require('./terraform');
const { parseStateToGraph, parsePlanToGraph } = require('./graphParser');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

// ---------------------------------------------------------------------------
// REST API
// ---------------------------------------------------------------------------

/** Health / info */
app.get('/api/info', (req, res) => {
  try {
    const info = tf.checkDataDir();
    res.json({ status: 'ok', ...info });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

/** Get current state as a D3-compatible graph JSON */
app.get('/api/state', async (req, res) => {
  try {
    const raw = await tf.getState();
    if (!raw) {
      return res.json({ nodes: [], links: [], empty: true });
    }
    const graph = parseStateToGraph(raw);
    res.json(graph);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** Get the current plan (if tfgraph.tfplan exists) as a D3-compatible graph JSON */
app.get('/api/plan', async (req, res) => {
  try {
    const raw = await tf.plan(null); // regenerate or re-read
    if (!raw) {
      return res.json({ nodes: [], links: [], empty: true });
    }
    const graph = parsePlanToGraph(raw);
    res.json(graph);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** Get `terraform graph` output converted to D3 JSON via the Go tfparser */
app.get('/api/graph', async (req, res) => {
  const graphType = req.query.type || 'plan';
  try {
    const dot = await tf.getGraph(graphType);
    if (!dot) {
      return res.json({ nodes: [], links: [], empty: true });
    }
    const jsonStr = await tf.dotToJson(dot);
    if (!jsonStr) {
      return res.json({ nodes: [], links: [], raw: dot });
    }
    res.json(JSON.parse(jsonStr));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Terraform command endpoints (fire-and-stream via WebSocket – see below)
// These REST endpoints are kept for headless use / scripting.
// ---------------------------------------------------------------------------

app.post('/api/terraform/init', async (req, res) => {
  try {
    const result = await tf.init(null);
    res.json({ exitCode: result.exitCode, output: result.stdout + result.stderr });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/terraform/plan', async (req, res) => {
  try {
    const raw = await tf.plan(null);
    const graph = raw ? parsePlanToGraph(raw) : { nodes: [], links: [] };
    res.json(graph);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/terraform/apply', async (req, res) => {
  try {
    const result = await tf.apply(null);
    res.json({ exitCode: result.exitCode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/terraform/destroy', async (req, res) => {
  const { target } = req.body || {};
  if (!target) return res.status(400).json({ error: 'target is required' });
  try {
    const result = await tf.destroyTarget(target, null);
    res.json({ exitCode: result.exitCode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// HTTP + WebSocket server
// ---------------------------------------------------------------------------

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

/** Map of sessionId → ws client */
const sessions = new Map();

wss.on('connection', (ws) => {
  const sessionId = randomUUID();
  sessions.set(sessionId, ws);
  ws.send(JSON.stringify({ type: 'connected', sessionId }));

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
      return;
    }

    const { command, target } = msg;

    try {
      switch (command) {
        case 'init':
          await tf.init(ws);
          break;

        case 'plan': {
          const planJson = await tf.plan(ws);
          if (planJson) {
            const graph = parsePlanToGraph(planJson);
            ws.send(JSON.stringify({ type: 'graph', graphType: 'plan', data: graph }));
          }
          break;
        }

        case 'apply':
          await tf.apply(ws);
          // Refresh state after apply
          sendStateGraph(ws);
          break;

        case 'destroy': {
          if (!target) {
            ws.send(JSON.stringify({ type: 'error', message: 'destroy requires target' }));
            break;
          }
          await tf.destroyTarget(target, ws);
          sendStateGraph(ws);
          break;
        }

        case 'refresh_state':
          await sendStateGraph(ws);
          break;

        case 'refresh_plan': {
          const raw2 = await tf.plan(ws);
          if (raw2) {
            const g = parsePlanToGraph(raw2);
            ws.send(JSON.stringify({ type: 'graph', graphType: 'plan', data: g }));
          }
          break;
        }

        case 'get_graph': {
          const dot = await tf.getGraph(msg.graphType || 'plan');
          const jsonStr = await tf.dotToJson(dot);
          if (jsonStr) {
            ws.send(
              JSON.stringify({ type: 'graph', graphType: 'dot', data: JSON.parse(jsonStr) }),
            );
          }
          break;
        }

        default:
          ws.send(JSON.stringify({ type: 'error', message: `Unknown command: ${command}` }));
      }
    } catch (err) {
      ws.send(JSON.stringify({ type: 'error', message: err.message }));
    }
  });

  ws.on('close', () => sessions.delete(sessionId));
  ws.on('error', (err) => console.error('[ws] error:', err.message));
});

async function sendStateGraph(ws) {
  const raw = await tf.getState();
  if (raw) {
    const graph = parseStateToGraph(raw);
    ws.send(JSON.stringify({ type: 'graph', graphType: 'state', data: graph }));
  }
}

server.listen(PORT, () => {
  console.log(`[tf-graph] Server running on http://0.0.0.0:${PORT}`);
  console.log(`[tf-graph] Terraform data dir: ${tf.TF_DATA_DIR}`);
});

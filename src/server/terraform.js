'use strict';

/**
 * terraform.js – Execute Terraform CLI commands and stream output over WebSocket.
 *
 * All functions accept an optional `ws` (WebSocket) argument.  When provided,
 * stdout/stderr lines are broadcast as `{ type: "output", stream: "stdout"|"stderr", data: "…" }`.
 * On completion `{ type: "done", exitCode: N }` is sent.
 */

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const TF_DATA_DIR = process.env.TF_DATA_DIR || '/terraform';
const TFPARSER_BIN = process.env.TFPARSER_BIN || path.join(__dirname, '..', '..', 'tfparser');

/**
 * Send a JSON message to a WebSocket client (if connected).
 * @param {import('ws').WebSocket|null} ws
 * @param {object} msg
 */
function wsSend(ws, msg) {
  if (ws && ws.readyState === 1 /* OPEN */) {
    ws.send(JSON.stringify(msg));
  }
}

/**
 * Run a command, stream output to `ws`, and resolve with { exitCode, stdout, stderr }.
 */
function runCommand(cmd, args, options = {}, ws = null) {
  return new Promise((resolve, reject) => {
    const cwd = options.cwd || TF_DATA_DIR;
    const env = { ...process.env, ...options.env, TF_IN_AUTOMATION: '1' };

    const child = spawn(cmd, args, { cwd, env, shell: false });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      const text = data.toString();
      stdout += text;
      wsSend(ws, { type: 'output', stream: 'stdout', data: text });
    });

    child.stderr.on('data', (data) => {
      const text = data.toString();
      stderr += text;
      wsSend(ws, { type: 'output', stream: 'stderr', data: text });
    });

    child.on('error', (err) => {
      wsSend(ws, { type: 'output', stream: 'stderr', data: `Error: ${err.message}\n` });
      reject(err);
    });

    child.on('close', (exitCode) => {
      wsSend(ws, { type: 'done', exitCode });
      resolve({ exitCode, stdout, stderr });
    });
  });
}

/**
 * Check whether TF_DATA_DIR contains a terraform configuration.
 */
function checkDataDir() {
  if (!fs.existsSync(TF_DATA_DIR)) {
    throw new Error(`TF_DATA_DIR does not exist: ${TF_DATA_DIR}`);
  }
  const tfFiles = fs.readdirSync(TF_DATA_DIR).filter((f) => f.endsWith('.tf'));
  return { exists: true, hasTfFiles: tfFiles.length > 0, dir: TF_DATA_DIR };
}

/**
 * Run `terraform init`.
 */
function init(ws) {
  wsSend(ws, { type: 'output', stream: 'stdout', data: `[tf-graph] Running: terraform init\n` });
  return runCommand('terraform', ['init', '-no-color'], {}, ws);
}

/**
 * Run `terraform plan -json -out=tfgraph.tfplan`.
 * Returns the raw JSON lines emitted to stdout.
 */
async function plan(ws) {
  wsSend(ws, { type: 'output', stream: 'stdout', data: `[tf-graph] Running: terraform plan\n` });
  // Write plan binary so we can also show -json later
  await runCommand('terraform', ['plan', '-no-color', '-out=tfgraph.tfplan'], {}, ws);
  // Show plan as JSON
  const result = await runCommand('terraform', ['show', '-json', 'tfgraph.tfplan'], {}, null);
  return result.stdout;
}

/**
 * Run `terraform apply tfgraph.tfplan`.
 */
function apply(ws) {
  wsSend(ws, { type: 'output', stream: 'stdout', data: `[tf-graph] Running: terraform apply\n` });
  return runCommand('terraform', ['apply', '-no-color', '-auto-approve', 'tfgraph.tfplan'], {}, ws);
}

/**
 * Run `terraform destroy -target=<address>`.
 */
function destroyTarget(address, ws) {
  wsSend(ws, {
    type: 'output',
    stream: 'stdout',
    data: `[tf-graph] Running: terraform destroy -target=${address}\n`,
  });
  return runCommand(
    'terraform',
    ['destroy', '-no-color', '-auto-approve', `-target=${address}`],
    {},
    ws,
  );
}

/**
 * Get current state as JSON string via `terraform show -json`.
 */
async function getState() {
  const result = await runCommand('terraform', ['show', '-json'], {}, null);
  if (result.exitCode !== 0) {
    return null;
  }
  return result.stdout.trim() || null;
}

/**
 * Run `terraform graph` and return the raw DOT output.
 */
async function getGraph(type = 'plan') {
  const result = await runCommand('terraform', ['graph', `-type=${type}`], {}, null);
  if (result.exitCode !== 0) {
    return null;
  }
  return result.stdout.trim() || null;
}

/**
 * Parse DOT output through the Go tfparser binary.
 * Returns parsed JSON string or null on error.
 */
async function dotToJson(dot) {
  if (!dot) return null;
  return new Promise((resolve) => {
    const child = spawn(TFPARSER_BIN, [], { shell: false });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => {
      if (code !== 0) {
        console.error('[tfparser] error:', err);
        resolve(null);
      } else {
        resolve(out);
      }
    });
    child.on('error', () => resolve(null));
    child.stdin.write(dot);
    child.stdin.end();
  });
}

module.exports = {
  TF_DATA_DIR,
  wsSend,
  checkDataDir,
  init,
  plan,
  apply,
  destroyTarget,
  getState,
  getGraph,
  dotToJson,
};

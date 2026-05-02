'use strict';

/**
 * tf-graph – D3.js graph visualization & WebSocket terminal
 */

// ---------------------------------------------------------------------------
// Constants & colour maps
// ---------------------------------------------------------------------------
const ACTION_COLORS = {
  state:   '#58a6ff',
  create:  '#3fb950',
  update:  '#d29922',
  delete:  '#f85149',
  destroy: '#f85149',
  replace: '#a371f7',
  read:    '#79c0ff',
  'no-op': '#8b949e',
};

const GROUP_COLORS = {
  provider: '#f0883e',
  module:   '#bc8cff',
  variable: '#79c0ff',
  output:   '#56d364',
  data:     '#39d353',
  resource: null, // use action colour
  local:    '#8b949e',
};

const LINK_COLORS = {
  create:  '#3fb95066',
  delete:  '#f8514966',
  update:  '#d2992266',
  replace: '#a371f766',
  default: '#8b949e55',
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let wsClient = null;
let currentView = 'state'; // 'state' | 'plan' | 'overlay'
let stateGraph = { nodes: [], links: [] };
let planGraph  = { nodes: [], links: [] };
let selectedNode = null;

// D3 simulation refs
let simulation = null;
let svgRoot    = null;
let zoomBehavior = null;
let nodeElements = null;
let linkElements = null;

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const statusBadge    = document.getElementById('status-badge');
const terminalOutput = document.getElementById('terminal-output');
const nodeDetails    = document.getElementById('node-details');
const nodePlaceholder= document.getElementById('node-placeholder');
const nodeIdEl       = document.getElementById('node-id');
const nodeTypeEl     = document.getElementById('node-type');
const nodeActionPill = document.getElementById('node-action-pill');
const nodeAttrsEl    = document.getElementById('node-attrs');
const nodeActionsEl  = document.getElementById('node-actions');
const emptyState     = document.getElementById('empty-state');
const tooltip        = document.getElementById('tooltip');

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url   = `${proto}//${location.host}/ws`;
  wsClient    = new WebSocket(url);

  wsClient.addEventListener('open', () => {
    setStatus('Connected', 'success');
    logLine('info', '[tf-graph] WebSocket connected');
  });

  wsClient.addEventListener('close', () => {
    setStatus('Disconnected', 'error');
    logLine('error', '[tf-graph] WebSocket disconnected – reconnecting in 3s…');
    setTimeout(connectWS, 3000);
  });

  wsClient.addEventListener('message', (evt) => {
    let msg;
    try { msg = JSON.parse(evt.data); } catch { return; }
    handleWSMessage(msg);
  });

  wsClient.addEventListener('error', () => {
    setStatus('Error', 'error');
  });
}

function wsSend(obj) {
  if (wsClient && wsClient.readyState === WebSocket.OPEN) {
    wsClient.send(JSON.stringify(obj));
  }
}

function handleWSMessage(msg) {
  switch (msg.type) {
    case 'connected':
      logLine('info', `[tf-graph] Session: ${msg.sessionId}`);
      loadInitialData();
      break;

    case 'output':
      logLine(msg.stream === 'stderr' ? 'stderr' : 'stdout', msg.data);
      break;

    case 'done':
      setStatus(msg.exitCode === 0 ? 'Done ✓' : `Exit ${msg.exitCode}`, msg.exitCode === 0 ? 'success' : 'error');
      enableButtons();
      break;

    case 'graph':
      if (msg.graphType === 'state') {
        stateGraph = msg.data || { nodes: [], links: [] };
        if (currentView === 'state' || currentView === 'overlay') renderGraph();
      } else if (msg.graphType === 'plan' || msg.graphType === 'dot') {
        planGraph = msg.data || { nodes: [], links: [] };
        if (currentView === 'plan' || currentView === 'overlay') renderGraph();
      }
      break;

    case 'error':
      logLine('error', `[tf-graph] Error: ${msg.message}`);
      setStatus('Error', 'error');
      enableButtons();
      break;
  }
}

// ---------------------------------------------------------------------------
// Load initial data (via REST so we don't need to wait for a command)
// ---------------------------------------------------------------------------
async function loadInitialData() {
  // State
  try {
    const res = await fetch('/api/state');
    if (res.ok) {
      stateGraph = await res.json();
      if (currentView === 'state' || currentView === 'overlay') renderGraph();
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// D3 graph rendering
// ---------------------------------------------------------------------------
function initSVG() {
  const canvas = document.getElementById('canvas');
  const { width, height } = canvas.getBoundingClientRect();

  const svg = d3.select('#canvas')
    .append('svg')
    .attr('width', '100%')
    .attr('height', '100%');

  // Arrow marker definition
  const defs = svg.append('defs');
  ['default','create','delete','update','replace'].forEach((type) => {
    defs.append('marker')
      .attr('id', `arrow-${type}`)
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 22)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', type === 'default' ? '#8b949e55' : (LINK_COLORS[type] || '#8b949e55'));
  });

  zoomBehavior = d3.zoom()
    .scaleExtent([0.1, 4])
    .on('zoom', (event) => svgRoot.attr('transform', event.transform));

  svg.call(zoomBehavior);
  svg.on('click', () => deselectNode());

  svgRoot = svg.append('g').attr('class', 'zoom-root');
  svgRoot.append('g').attr('class', 'links');
  svgRoot.append('g').attr('class', 'nodes');

  svgRoot = svg.select('g.zoom-root'); // re-select for clarity

  // Fit to canvas
  svg.call(
    zoomBehavior.transform,
    d3.zoomIdentity.translate(width / 2, height / 2),
  );

  return svg;
}

function buildGraphData() {
  if (currentView === 'state') return mergeForRender(stateGraph, null);
  if (currentView === 'plan')  return mergeForRender(null, planGraph);
  // overlay
  return mergeForRender(stateGraph, planGraph);
}

/**
 * Merge state + plan into a single D3 graph for rendering.
 * Plan nodes take precedence for action colour.
 */
function mergeForRender(sg, pg) {
  const nodeMap = new Map();
  const links   = [];

  if (sg) {
    sg.nodes.forEach((n) => nodeMap.set(n.id, { ...n, source: 'state' }));
    sg.links.forEach((l) => links.push({ ...l, source: l.source, target: l.target, action: 'state' }));
  }

  if (pg) {
    pg.nodes.forEach((n) => {
      if (nodeMap.has(n.id)) {
        // Overlay: update action colour from plan
        const existing = nodeMap.get(n.id);
        nodeMap.set(n.id, { ...existing, action: n.action, planData: n });
      } else {
        nodeMap.set(n.id, { ...n, source: 'plan' });
      }
    });
    pg.links.forEach((l) => links.push({ ...l, source: l.source, target: l.target, action: l.action || 'plan' }));
  }

  const nodes = [...nodeMap.values()];
  return { nodes, links };
}

function renderGraph() {
  const { nodes, links } = buildGraphData();

  // Show/hide empty state
  emptyState.classList.toggle('hidden', nodes.length > 0);

  const canvas  = document.getElementById('canvas');
  const { width, height } = canvas.getBoundingClientRect();

  if (!svgRoot) initSVG();

  // Give each node an initial position so they don't all start at (0,0)
  nodes.forEach((n, i) => {
    if (!n.x) n.x = width  / 2 + (Math.random() - 0.5) * 200;
    if (!n.y) n.y = height / 2 + (Math.random() - 0.5) * 200;
  });

  // Build lookup
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Resolve link source/target to objects
  const resolvedLinks = links
    .map((l) => ({
      ...l,
      source: nodeById.get(l.source) || l.source,
      target: nodeById.get(l.target) || l.target,
    }))
    .filter((l) => typeof l.source === 'object' && typeof l.target === 'object');

  // --- Links ---
  const linkSel = svgRoot.select('.links')
    .selectAll('.link')
    .data(resolvedLinks, (d) => `${d.source.id}→${d.target.id}`);

  linkSel.exit().remove();

  const linkEnter = linkSel.enter()
    .append('line')
    .attr('class', (d) => `link ${d.action || ''}`)
    .style('stroke', (d) => LINK_COLORS[d.action] || LINK_COLORS.default)
    .style('stroke-opacity', 0.7)
    .style('stroke-width', 1.5)
    .attr('marker-end', (d) => `url(#arrow-${d.action || 'default'})`);

  linkElements = linkEnter.merge(linkSel);

  // --- Nodes ---
  const nodeSel = svgRoot.select('.nodes')
    .selectAll('.node')
    .data(nodes, (d) => d.id);

  nodeSel.exit().remove();

  const nodeEnter = nodeSel.enter()
    .append('g')
    .attr('class', 'node')
    .call(
      d3.drag()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.3).restart();
          d.fx = d.x; d.fy = d.y;
        })
        .on('drag', (event, d) => { d.fx = event.x; d.fy = event.y; })
        .on('end',  (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null; d.fy = null;
        }),
    )
    .on('click', (event, d) => { event.stopPropagation(); selectNode(d); })
    .on('mouseover', (event, d) => showTooltip(event, d))
    .on('mousemove', (event) => moveTooltip(event))
    .on('mouseout', hideTooltip);

  // Shape based on group
  nodeEnter.each(function (d) {
    const g = d3.select(this);
    const col = nodeColor(d);
    if (d.group === 'provider') {
      g.append('polygon')
        .attr('points', '-16,0 0,-16 16,0 0,16')
        .style('fill', `${col}33`)
        .style('stroke', col);
    } else if (d.group === 'module') {
      g.append('rect')
        .attr('x', -22).attr('y', -12)
        .attr('width', 44).attr('height', 24)
        .attr('rx', 4)
        .style('fill', `${col}33`)
        .style('stroke', col);
    } else {
      g.append('circle')
        .attr('r', 18)
        .style('fill', `${col}33`)
        .style('stroke', col);
    }
    g.append('text')
      .attr('dy', '0.35em')
      .text(shortLabel(d.label));
  });

  nodeElements = nodeEnter.merge(nodeSel);

  // Update colours on re-render
  nodeElements.each(function (d) {
    const col = nodeColor(d);
    d3.select(this).select('circle, rect, polygon')
      .style('fill', `${col}33`)
      .style('stroke', col);
    d3.select(this).select('text').text(shortLabel(d.label));
  });

  // --- Simulation ---
  if (simulation) simulation.stop();

  simulation = d3.forceSimulation(nodes)
    .force('link',      d3.forceLink(resolvedLinks).id((d) => d.id).distance(120).strength(0.5))
    .force('charge',    d3.forceManyBody().strength(-350))
    .force('center',    d3.forceCenter(width / 2, height / 2))
    .force('collision', d3.forceCollide().radius(32))
    .on('tick', () => {
      if (linkElements) {
        linkElements
          .attr('x1', (d) => d.source.x)
          .attr('y1', (d) => d.source.y)
          .attr('x2', (d) => d.target.x)
          .attr('y2', (d) => d.target.y);
      }
      if (nodeElements) {
        nodeElements.attr('transform', (d) => `translate(${d.x},${d.y})`);
      }
    });
}

// ---------------------------------------------------------------------------
// Node colour
// ---------------------------------------------------------------------------
function nodeColor(d) {
  if (d.group && GROUP_COLORS[d.group]) return GROUP_COLORS[d.group];
  return ACTION_COLORS[d.action] || ACTION_COLORS['no-op'];
}

// ---------------------------------------------------------------------------
// Label helpers
// ---------------------------------------------------------------------------
function shortLabel(label) {
  if (!label) return '';
  // Strip module prefix for brevity
  const parts = label.split('.');
  if (parts.length > 2) return parts.slice(-2).join('.');
  return label.length > 20 ? label.slice(-18) + '…' : label;
}

// ---------------------------------------------------------------------------
// Node selection / sidebar
// ---------------------------------------------------------------------------
function selectNode(d) {
  selectedNode = d;

  // Highlight
  svgRoot.select('.nodes').selectAll('.node')
    .classed('selected', (n) => n.id === d.id);

  // Fill sidebar
  nodePlaceholder.style.display = 'none';
  nodeDetails.classList.add('visible');

  nodeIdEl.textContent   = d.id;
  nodeTypeEl.textContent = `Type: ${d.type || 'unknown'}  |  Group: ${d.group || 'resource'}`;

  nodeActionPill.textContent  = d.action || 'state';
  nodeActionPill.className    = `action-pill ${d.action || 'state'}`;

  // Attributes / data
  const dataToShow = d.data || d.before || d.after || {};
  try {
    nodeAttrsEl.textContent = JSON.stringify(dataToShow, null, 2);
  } catch {
    nodeAttrsEl.textContent = String(dataToShow);
  }

  // Action buttons
  nodeActionsEl.innerHTML = '';
  buildNodeActionButtons(d);
}

function deselectNode() {
  selectedNode = null;
  svgRoot && svgRoot.select('.nodes').selectAll('.node').classed('selected', false);
  nodeDetails.classList.remove('visible');
  nodePlaceholder.style.display = '';
}

function buildNodeActionButtons(d) {
  // Always: show in terminal
  const btnDestroy = document.createElement('button');
  btnDestroy.className = 'btn btn-destroy';
  btnDestroy.textContent = `⊘ Destroy ${shortLabel(d.label)}`;
  btnDestroy.addEventListener('click', () => actionDestroyTarget(d.id));
  nodeActionsEl.appendChild(btnDestroy);

  if (d.action === 'create' || d.action === 'update' || d.action === 'replace') {
    const btnApply = document.createElement('button');
    btnApply.className = 'btn btn-apply';
    btnApply.textContent = `▶ Apply (this resource)`;
    btnApply.addEventListener('click', () => actionApply());
    nodeActionsEl.appendChild(btnApply);
  }
}

// ---------------------------------------------------------------------------
// Toolbar button actions
// ---------------------------------------------------------------------------
function disableButtons() {
  document.querySelectorAll('.btn[data-action]').forEach((b) => (b.disabled = true));
}
function enableButtons() {
  document.querySelectorAll('.btn[data-action]').forEach((b) => (b.disabled = false));
}

function actionPlan() {
  disableButtons();
  setStatus('Planning…', 'running');
  logLine('info', '\n[tf-graph] Requesting terraform plan…');
  wsSend({ command: 'plan' });
}

function actionApply() {
  if (!confirm('Apply the current plan?')) return;
  disableButtons();
  setStatus('Applying…', 'running');
  logLine('info', '\n[tf-graph] Applying plan…');
  wsSend({ command: 'apply' });
}

function actionInit() {
  disableButtons();
  setStatus('Initialising…', 'running');
  logLine('info', '\n[tf-graph] Running terraform init…');
  wsSend({ command: 'init' });
}

function actionDestroyTarget(address) {
  if (!confirm(`Destroy ${address}?`)) return;
  disableButtons();
  setStatus('Destroying…', 'running');
  logLine('info', `\n[tf-graph] Destroying target: ${address}`);
  wsSend({ command: 'destroy', target: address });
}

function actionRefreshState() {
  setStatus('Refreshing…', 'running');
  fetch('/api/state')
    .then((r) => r.json())
    .then((g) => {
      stateGraph = g;
      renderGraph();
      setStatus('Done ✓', 'success');
    })
    .catch(() => setStatus('Error', 'error'));
}

function setView(view) {
  currentView = view;
  document.querySelectorAll('.view-group .btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  renderGraph();
}

// ---------------------------------------------------------------------------
// Terminal helpers
// ---------------------------------------------------------------------------
function logLine(type, text) {
  // Split on newlines so each line is a separate span
  const lines = text.split(/\r?\n/);
  lines.forEach((line) => {
    if (line === '') return;
    const span = document.createElement('div');
    span.className = `line-${type}`;
    span.textContent = line;
    terminalOutput.appendChild(span);
  });
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
}

function clearTerminal() {
  terminalOutput.innerHTML = '';
}

// ---------------------------------------------------------------------------
// Status badge
// ---------------------------------------------------------------------------
function setStatus(text, cls = '') {
  statusBadge.textContent = text;
  statusBadge.className   = cls ? `${cls}` : '';
  // Keep the element id
  statusBadge.id = 'status-badge';
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
function showTooltip(event, d) {
  tooltip.style.display = 'block';
  tooltip.textContent   = d.id;
  moveTooltip(event);
}
function moveTooltip(event) {
  const canvas = document.getElementById('canvas');
  const rect   = canvas.getBoundingClientRect();
  tooltip.style.left = `${event.clientX - rect.left + 12}px`;
  tooltip.style.top  = `${event.clientY - rect.top  - 10}px`;
}
function hideTooltip() {
  tooltip.style.display = 'none';
}

// ---------------------------------------------------------------------------
// Toolbar button wiring (done in HTML via onclick, duplicated here for safety)
// ---------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  initSVG();
  connectWS();

  // View toggles
  document.querySelectorAll('.view-group .btn').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  // Default: state view active
  setView('state');

  // Window resize: re-render
  window.addEventListener('resize', () => {
    if (svgRoot) {
      renderGraph();
    }
  });
});

'use strict';

/**
 * graphParser.js – Convert Terraform state/plan JSON into D3.js graph format.
 *
 * D3 graph format:
 *   { nodes: [ { id, label, type, group, action, data } ],
 *     links: [ { source, target, type } ] }
 *
 * Action values (for plan):  "create" | "update" | "delete" | "replace" | "no-op" | "read"
 */

/**
 * Parse the JSON output of `terraform show -json` into a D3 graph.
 * @param {string} rawJson
 * @returns {{ nodes: object[], links: object[] }}
 */
function parseStateToGraph(rawJson) {
  let state;
  try {
    state = JSON.parse(rawJson);
  } catch {
    return { nodes: [], links: [] };
  }

  const nodes = [];
  const links = [];
  const seen = new Set();

  function addNode(address, type, name, values) {
    if (seen.has(address)) return;
    seen.add(address);
    nodes.push({
      id: address,
      label: address,
      type: type || 'unknown',
      group: groupFromAddress(address),
      action: 'state',
      data: values || {},
    });
  }

  function walkModule(module, prefix = '') {
    if (!module) return;

    // Resources
    const resources = module.resources || [];
    resources.forEach((r) => {
      addNode(r.address, r.type, r.name, r.values || {});

      // Dependencies
      (r.depends_on || r.dependencies || []).forEach((dep) => {
        links.push({ source: r.address, target: dep, type: 'dependency' });
        // Ensure target node exists (may be added later)
      });
    });

    // Child modules
    const childModules = module.child_modules || [];
    childModules.forEach((child) => walkModule(child));
  }

  // Root values
  if (state.values) {
    walkModule(state.values.root_module);
  }

  // Ensure all link targets/sources have a node
  links.forEach((l) => {
    if (!seen.has(l.target)) {
      seen.add(l.target);
      nodes.push({
        id: l.target,
        label: l.target,
        type: extractType(l.target),
        group: groupFromAddress(l.target),
        action: 'state',
        data: {},
      });
    }
  });

  return { nodes, links };
}

/**
 * Parse the JSON output of `terraform show -json <planfile>` (or `terraform plan -json`)
 * into a D3 graph.
 * @param {string} rawJson
 * @returns {{ nodes: object[], links: object[] }}
 */
function parsePlanToGraph(rawJson) {
  let plan;
  try {
    plan = JSON.parse(rawJson);
  } catch {
    return { nodes: [], links: [] };
  }

  const nodes = [];
  const links = [];
  const seen = new Set();

  // resource_changes contains all planned changes
  const changes = plan.resource_changes || [];
  changes.forEach((rc) => {
    const action = normaliseAction(rc.change && rc.change.actions);
    if (seen.has(rc.address)) return;
    seen.add(rc.address);

    nodes.push({
      id: rc.address,
      label: rc.address,
      type: rc.type || extractType(rc.address),
      group: groupFromAddress(rc.address),
      action,
      before: rc.change && rc.change.before,
      after: rc.change && rc.change.after,
      data: rc,
    });
  });

  // configuration.root_module.resources carries dependency expressions
  const cfg = (plan.configuration && plan.configuration.root_module) || {};
  const cfgResources = cfg.resources || [];
  cfgResources.forEach((r) => {
    // Add node if not already present (e.g. no-op resources may be absent)
    if (!seen.has(r.address)) {
      seen.add(r.address);
      nodes.push({
        id: r.address,
        label: r.address,
        type: r.type || extractType(r.address),
        group: groupFromAddress(r.address),
        action: 'no-op',
        data: r,
      });
    }

    // Expressions can contain references
    const refs = collectRefs(r.expressions || {});
    refs.forEach((ref) => {
      links.push({ source: r.address, target: ref, type: 'dependency' });
    });
  });

  // Deduplicate links and ensure all targets exist
  const linkSet = new Set();
  const dedupedLinks = [];
  links.forEach((l) => {
    const key = `${l.source}→${l.target}`;
    if (!linkSet.has(key)) {
      linkSet.add(key);
      dedupedLinks.push(l);
      if (!seen.has(l.target)) {
        seen.add(l.target);
        nodes.push({
          id: l.target,
          label: l.target,
          type: extractType(l.target),
          group: groupFromAddress(l.target),
          action: 'no-op',
          data: {},
        });
      }
    }
  });

  return { nodes, links: dedupedLinks };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise the `actions` array from a plan change to a single string.
 * e.g. ["create"] → "create", ["delete","create"] → "replace"
 */
function normaliseAction(actions) {
  if (!actions || actions.length === 0) return 'no-op';
  if (actions.includes('delete') && actions.includes('create')) return 'replace';
  return actions[0]; // "create" | "update" | "delete" | "read" | "no-op"
}

/**
 * Extract a resource type from an address string.
 * e.g. "aws_instance.example" → "aws_instance"
 *      "module.vpc.aws_subnet.public" → "aws_subnet"
 */
function extractType(address) {
  if (!address) return 'unknown';
  // Strip module prefixes
  const parts = address.split('.');
  if (parts.length >= 2) {
    // Walk past "module.name" prefixes
    let i = 0;
    while (i < parts.length - 1 && parts[i] === 'module') {
      i += 2;
    }
    return parts[i] || 'unknown';
  }
  return parts[0] || 'unknown';
}

/**
 * Return a group label for UI grouping / coloring.
 */
function groupFromAddress(address) {
  if (!address) return 'resource';
  if (address.startsWith('var.')) return 'variable';
  if (address.startsWith('local.')) return 'local';
  if (address.startsWith('output.')) return 'output';
  if (address.startsWith('module.')) return 'module';
  if (address.startsWith('data.')) return 'data';
  return 'resource';
}

/**
 * Recursively collect Terraform reference strings from an expressions object.
 * References look like { "references": ["aws_vpc.main.id", "aws_vpc.main"] }
 */
function collectRefs(expressions, acc = []) {
  if (!expressions || typeof expressions !== 'object') return acc;
  if (Array.isArray(expressions.references)) {
    expressions.references.forEach((ref) => {
      // Keep only resource-like refs (skip "var.", "local.", "path.", "each.", "self")
      if (!ref.startsWith('var.') && !ref.startsWith('local.') && !ref.startsWith('path.') &&
          ref !== 'each.key' && ref !== 'each.value' && ref !== 'self') {
        // Use the shortest form (strip attribute access)
        const base = ref.split('.').slice(0, 2).join('.');
        if (!acc.includes(base)) acc.push(base);
      }
    });
  }
  Object.values(expressions).forEach((v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      collectRefs(v, acc);
    }
  });
  return acc;
}

module.exports = { parseStateToGraph, parsePlanToGraph };

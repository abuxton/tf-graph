// Package main implements a DOT graph parser that converts the output of
// `terraform graph` into a D3.js-compatible JSON format.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
)

// Node represents a graph node (terraform resource / provider / meta-node).
type Node struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Type  string `json:"type"`
	Group string `json:"group"`
	Shape string `json:"shape,omitempty"`
}

// Link represents a directed edge between two nodes.
type Link struct {
	Source string `json:"source"`
	Target string `json:"target"`
}

// Graph is the top-level structure returned as JSON.
type Graph struct {
	Nodes []Node `json:"nodes"`
	Links []Link `json:"links"`
}

var (
	// Matches:  "node-id" [label = "some label", shape = "box"]
	// Handles escaped quotes inside node IDs (e.g. provider["registry…"])
	nodeLineRe = regexp.MustCompile(`^\s*"((?:[^"\\]|\\.)*)"\s*\[([^\]]*)\]`)
	// Matches:  "source-id" -> "target-id"
	edgeLineRe = regexp.MustCompile(`^\s*"((?:[^"\\]|\\.)*)"\s*->\s*"((?:[^"\\]|\\.)*)"`)
	// Matches:  label = "value"  or  shape = "value"
	attrRe = regexp.MustCompile(`(\w+)\s*=\s*"((?:[^"\\]|\\.)*)"`)
)

func main() {
	var input *os.File
	if len(os.Args) > 1 {
		f, err := os.Open(os.Args[1])
		if err != nil {
			fmt.Fprintf(os.Stderr, "error opening file: %v\n", err)
			os.Exit(1)
		}
		defer f.Close()
		input = f
	} else {
		input = os.Stdin
	}

	graph := parseDOT(input)

	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(graph); err != nil {
		fmt.Fprintf(os.Stderr, "error encoding JSON: %v\n", err)
		os.Exit(1)
	}
}

func parseDOT(r *os.File) Graph {
	nodeMap := make(map[string]Node)
	var links []Link

	scanner := bufio.NewScanner(r)
	for scanner.Scan() {
		line := scanner.Text()

		if matches := nodeLineRe.FindStringSubmatch(line); len(matches) >= 3 {
			id := matches[1]
			attrs := parseAttrs(matches[2])
			label := attrs["label"]
			if label == "" {
				label = cleanNodeID(id)
			}
			shape := attrs["shape"]
			nodeMap[id] = Node{
				ID:    id,
				Label: label,
				Type:  extractResourceType(label),
				Group: extractGroup(label),
				Shape: shape,
			}
		} else if matches := edgeLineRe.FindStringSubmatch(line); len(matches) >= 3 {
			links = append(links, Link{
				Source: matches[1],
				Target: matches[2],
			})
		}
	}

	// Ensure every node referenced in an edge exists.
	for _, l := range links {
		if _, ok := nodeMap[l.Source]; !ok {
			lbl := cleanNodeID(l.Source)
			nodeMap[l.Source] = Node{
				ID:    l.Source,
				Label: lbl,
				Type:  extractResourceType(lbl),
				Group: extractGroup(lbl),
			}
		}
		if _, ok := nodeMap[l.Target]; !ok {
			lbl := cleanNodeID(l.Target)
			nodeMap[l.Target] = Node{
				ID:    l.Target,
				Label: lbl,
				Type:  extractResourceType(lbl),
				Group: extractGroup(lbl),
			}
		}
	}

	nodes := make([]Node, 0, len(nodeMap))
	for _, n := range nodeMap {
		nodes = append(nodes, n)
	}

	return Graph{Nodes: nodes, Links: links}
}

// parseAttrs extracts key="value" pairs from a DOT attribute string.
func parseAttrs(s string) map[string]string {
	result := make(map[string]string)
	for _, m := range attrRe.FindAllStringSubmatch(s, -1) {
		result[m[1]] = m[2]
	}
	return result
}

// cleanNodeID strips terraform's DOT decoration from a node ID.
// e.g. "[root] aws_instance.example (expand)" → "aws_instance.example"
var cleanRe = regexp.MustCompile(`^\[root\]\s*|\s*\(expand\)|\s*\(close\)|\s*\(meta\)|\s*\(orphan\)`)

func cleanNodeID(id string) string {
	return strings.TrimSpace(cleanRe.ReplaceAllString(id, ""))
}

// extractResourceType returns the Terraform resource type (first two dot-segments).
// e.g. "aws_instance.example" → "aws_instance"
func extractResourceType(label string) string {
	// Provider nodes
	if strings.HasPrefix(label, "provider[") {
		return "provider"
	}
	// Meta nodes
	for _, m := range []string{"root", "var.", "local.", "output.", "module."} {
		if strings.HasPrefix(label, m) {
			return m
		}
	}
	parts := strings.SplitN(label, ".", 2)
	if len(parts) >= 1 {
		return parts[0]
	}
	return "unknown"
}

// extractGroup returns a high-level grouping for the node.
func extractGroup(label string) string {
	switch {
	case strings.HasPrefix(label, "provider["):
		return "provider"
	case strings.HasPrefix(label, "var."):
		return "variable"
	case strings.HasPrefix(label, "local."):
		return "local"
	case strings.HasPrefix(label, "output."):
		return "output"
	case strings.HasPrefix(label, "module."):
		return "module"
	default:
		return "resource"
	}
}

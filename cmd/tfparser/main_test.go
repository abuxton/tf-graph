package main

import (
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"
)

const sampleDOT = `digraph {
  compound = "true"
  newrank = "true"
  subgraph "root" {
    "[root] null_resource.vpc (expand)" [label = "null_resource.vpc", shape = "box"]
    "[root] null_resource.subnet_public (expand)" [label = "null_resource.subnet_public", shape = "box"]
    "[root] provider[\"registry.terraform.io/hashicorp/null\"]" [label = "provider[\"registry.terraform.io/hashicorp/null\"]", shape = "diamond"]
    "[root] null_resource.subnet_public (expand)" -> "[root] null_resource.vpc (expand)"
    "[root] null_resource.vpc (expand)" -> "[root] provider[\"registry.terraform.io/hashicorp/null\"]"
  }
}`

func TestParseDOT_Nodes(t *testing.T) {
	r := strings.NewReader(sampleDOT)
	f, err := createTempFile(r)
	if err != nil {
		t.Fatal(err)
	}

	graph := parseDOT(f)
	f.Close()

	if len(graph.Nodes) < 2 {
		t.Errorf("expected at least 2 nodes, got %d", len(graph.Nodes))
	}

	nodeIDs := make(map[string]bool)
	for _, n := range graph.Nodes {
		nodeIDs[n.ID] = true
		if n.Label == "" {
			t.Errorf("node %q has empty label", n.ID)
		}
	}

	vpc := "[root] null_resource.vpc (expand)"
	if !nodeIDs[vpc] {
		t.Errorf("expected node %q to be present", vpc)
	}
}

func TestParseDOT_Links(t *testing.T) {
	r := strings.NewReader(sampleDOT)
	f, err := createTempFile(r)
	if err != nil {
		t.Fatal(err)
	}

	graph := parseDOT(f)
	f.Close()

	if len(graph.Links) < 2 {
		t.Errorf("expected at least 2 links, got %d", len(graph.Links))
	}
}

func TestParseDOT_ProviderNode(t *testing.T) {
	r := strings.NewReader(sampleDOT)
	f, err := createTempFile(r)
	if err != nil {
		t.Fatal(err)
	}

	graph := parseDOT(f)
	f.Close()

	for _, n := range graph.Nodes {
		if n.Group == "provider" {
			// Found a provider node
			if n.Type != "provider" {
				t.Errorf("provider node type should be 'provider', got %q", n.Type)
			}
			return
		}
	}
	t.Error("expected a provider group node")
}

func TestParseDOT_JSONOutput(t *testing.T) {
	r := strings.NewReader(sampleDOT)
	f, err := createTempFile(r)
	if err != nil {
		t.Fatal(err)
	}

	graph := parseDOT(f)
	f.Close()

	b, err := json.Marshal(graph)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}

	var decoded Graph
	if err := json.Unmarshal(b, &decoded); err != nil {
		t.Fatalf("json.Unmarshal failed: %v", err)
	}

	if len(decoded.Nodes) != len(graph.Nodes) {
		t.Errorf("node count mismatch after JSON round-trip")
	}
}

func TestExtractResourceType(t *testing.T) {
	cases := []struct {
		label string
		want  string
	}{
		{"aws_instance.example", "aws_instance"},
		{"null_resource.vpc", "null_resource"},
		{"provider[\"registry.terraform.io/hashicorp/aws\"]", "provider"},
		{"var.environment", "var."},
		{"output.vpc_id", "output."},
		{"module.vpc", "module."},
	}

	for _, c := range cases {
		got := extractResourceType(c.label)
		if got != c.want {
			t.Errorf("extractResourceType(%q) = %q, want %q", c.label, got, c.want)
		}
	}
}

func TestCleanNodeID(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"[root] aws_instance.example (expand)", "aws_instance.example"},
		{"[root] null_resource.vpc (close)", "null_resource.vpc"},
		{"[root] provider (meta)", "provider"},
		{"aws_instance.example", "aws_instance.example"},
	}

	for _, c := range cases {
		got := cleanNodeID(c.input)
		if got != c.want {
			t.Errorf("cleanNodeID(%q) = %q, want %q", c.input, got, c.want)
		}
	}
}

// createTempFile writes the string reader to a temp os.File for parseDOT.
func createTempFile(r *strings.Reader) (*os.File, error) {
	f, err := os.CreateTemp("", "tfparser-test-*.dot")
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		os.Remove(f.Name())
		return nil, err
	}
	if _, err := f.Seek(0, 0); err != nil {
		f.Close()
		os.Remove(f.Name())
		return nil, err
	}
	return f, nil
}

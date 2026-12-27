import { outputPorts, topologicalOrder, buildGraph } from "./graph";
import type { NodeRegistry } from "./registry";
import type { FlowDefinition } from "./types";

/** A readable picture of an automation for the owner: numbered steps and a Mermaid diagram. */

function mermaidId(name: string, index: number) {
  return `n${index}`;
}

function mermaidLabel(text: string) {
  return text.replace(/["\n]/g, " ").slice(0, 60);
}

export function describeFlow(definition: FlowDefinition, registry: NodeRegistry) {
  const graph = buildGraph(definition);
  const { order, cyclic } = topologicalOrder(graph);
  const sequence = [...order, ...cyclic];
  const lines: string[] = [];
  sequence.forEach((name, index) => {
    const node = graph.nodes.get(name);
    if (!node) return;
    const type = registry.get(node.type);
    const out = (graph.outgoing.get(name) ?? []).map((edge) => {
      const ports = outputPorts(node, registry);
      const label = ports.length > 1 ? ` (${edge.output ?? ports[0]})` : "";
      return `${edge.to}${label}`;
    });
    const disabled = node.settings?.disabled ? " [disabled]" : "";
    lines.push(`${index + 1}. ${name} — ${type?.label ?? node.type}${disabled}${out.length ? `  →  ${out.join(", ")}` : ""}`);
  });

  const ids = new Map(sequence.map((name, index) => [name, mermaidId(name, index)]));
  const mermaid = [
    "flowchart TD",
    ...sequence.map((name) => {
      const node = graph.nodes.get(name);
      const label = `${name}${node ? `\\n${node.type}` : ""}`;
      return `  ${ids.get(name)}["${mermaidLabel(label).replace("\\n", "<br/>")}"]`;
    }),
    ...definition.connections.map((edge) => {
      const ports = outputPorts(graph.nodes.get(edge.from) ?? { name: edge.from, type: "", parameters: {} }, registry);
      const label = ports.length > 1 && edge.output ? `|${mermaidLabel(edge.output)}|` : "";
      return `  ${ids.get(edge.from)} -->${label} ${ids.get(edge.to)}`;
    }),
  ].join("\n");

  return { steps: lines, mermaid };
}

import type { NodeTypeDef } from "./node-types";

export interface NodeRegistry {
  get(type: string): NodeTypeDef | undefined;
  list(): NodeTypeDef[];
}

export class MapNodeRegistry implements NodeRegistry {
  private readonly nodes = new Map<string, NodeTypeDef>();

  constructor(definitions: NodeTypeDef[] = []) {
    definitions.forEach((definition) => this.register(definition));
  }

  register(definition: NodeTypeDef) {
    if (this.nodes.has(definition.type)) {
      throw new Error(`Node type '${definition.type}' is registered twice.`);
    }
    this.nodes.set(definition.type, definition);
    return this;
  }

  get(type: string) {
    return this.nodes.get(type);
  }

  list() {
    return Array.from(this.nodes.values());
  }
}

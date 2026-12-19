import type { DiscoveryCatalog, DiscoveryNamespace, DiscoveryTool } from "@earendil-works/pi-codemode/discovery";
import { mcpNamespace } from "./mcp/naming";
import type { ToolDefinition } from "./registry";

type CatalogEntry = Pick<ToolDefinition,
  "name" | "description" | "input_schema" | "connectorName" | "connectorDescription" | "connectorInstructions"
> & Pick<DiscoveryTool, "outputSchema">;

/** Callers select the visible tools first. A namespace exists only if it has a visible member. */
export function createDiscoveryCatalog(entries: readonly CatalogEntry[]): DiscoveryCatalog {
  const namespaces = new Map<string, DiscoveryNamespace>();
  const tools = entries.map(entry => {
    const server = entry.connectorName;
    const namespace = server ? mcpNamespace(server) : undefined;
    if (server && namespace && !namespaces.has(namespace)) {
      namespaces.set(namespace, {
        name: namespace, aliases: [server],
        ...(entry.connectorDescription && { description: entry.connectorDescription }),
        ...(entry.connectorInstructions && { instructions: entry.connectorInstructions }),
      });
    }
    return {
      name: entry.name, description: entry.description, inputSchema: entry.input_schema,
      ...(namespace && { namespace }),
      ...(entry.outputSchema !== undefined && { outputSchema: entry.outputSchema }),
    };
  });
  return { tools, namespaces: [...namespaces.values()] };
}

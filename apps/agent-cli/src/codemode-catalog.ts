import type { CodemodeJsonSchema, CodemodeTool } from "@earendil-works/pi-codemode";
import { describeToolOutput, renderToolSample, toCodemodeIdentifier } from "@earendil-works/pi-codemode/declarations";
import { discover, DISCOVERY_GLOBALS } from "@earendil-works/pi-codemode/discovery";
import type { JsonObject } from "@lxe/protocol";
import { createDiscoveryCatalog, type NormalizedToolDefinition, type ToolExecutionResult, type ToolExposureState, type ToolSchema } from "@lxe/runtime";

/*!
 * MCP result schema adapted from Pi.
 * MIT License
 *
 * Copyright (c) 2025 Mario Zechner
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
const CONTENT_BLOCK_SCHEMA = {
  title: "McpContent",
  type: "object",
  properties: {
    type: { enum: ["text", "image", "audio", "resource_link", "resource"] },
    text: { type: "string" },
    data: { type: "string" },
    mimeType: { type: "string" },
  },
  required: ["type"],
  additionalProperties: true,
};

/** Keywords whose values are data, so a `$ref` key in them is not a reference. */
const SCHEMA_DATA_KEYWORDS: ReadonlySet<string> = new Set(["const", "enum", "default", "examples"]);
/** Keywords whose values map names to schemas, so their keys are names, not keywords. */
const SCHEMA_MAP_KEYWORDS: ReadonlySet<string> = new Set([
  "properties",
  "patternProperties",
  "dependentSchemas",
  "dependencies",
  "$defs",
  "definitions",
]);

/**
 * `schema` as a subschema at the JSON pointer `pointer` (`#/properties/structuredContent`) of
 * another schema: its local references (`#`, `#/$defs/Item`) are rewritten to point below
 * `pointer`, so they resolve to the same subschemas as before.
 */
function relocateSchema(schema: unknown, pointer: string): unknown {
  if (Array.isArray(schema)) return schema.map((item) => relocateSchema(item, pointer));
  if (typeof schema !== "object" || schema === null) return schema;
  const relocated: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "$ref" && typeof value === "string" && (value === "#" || value.startsWith("#/"))) {
      relocated[key] = `${pointer}${value.slice(1)}`;
    } else if (SCHEMA_DATA_KEYWORDS.has(key)) {
      relocated[key] = value;
    } else if (SCHEMA_MAP_KEYWORDS.has(key) && typeof value === "object" && value !== null && !Array.isArray(value)) {
      relocated[key] = Object.fromEntries(
        Object.entries(value).map(([name, subschema]) => [name, relocateSchema(subschema, pointer)]),
      );
    } else {
      relocated[key] = relocateSchema(value, pointer);
    }
  }
  return relocated;
}

/**
 * The MCP result a script receives, with the server's output schema nested under structuredContent.
 */
function createMcpResultSchema(structuredContentSchema: JsonObject | undefined): CodemodeJsonSchema {
  return {
    type: "object",
    properties: {
      content: { type: "array", items: CONTENT_BLOCK_SCHEMA },
      // Servers may send structured content without declaring a schema for it, and it may be any JSON value.
      structuredContent: structuredContentSchema
        ? relocateSchema(structuredContentSchema, "#/properties/structuredContent")
        : {},
      isError: { type: "boolean" },
    },
    required: ["content"],
    // Fields newer protocol versions add.
    additionalProperties: true,
  };
}

const textSchema = { type: "string" };
const readSchema = { anyOf: [textSchema, {
  type: "object", properties: {
    type: { const: "image" }, data: textSchema, mimeType: textSchema, note: textSchema,
  }, required: ["type", "data", "mimeType", "note"], additionalProperties: false,
}] };

function scriptResultSchema(tool: NormalizedToolDefinition) {
  if (tool.source === "mcp") return createMcpResultSchema(tool.outputSchema);
  if (typeof tool.codemodeResult === "object") return tool.codemodeResult;
  return tool.codemodeResult === "text-or-image" ? readSchema : textSchema;
}

export function toScriptValue(tool: NormalizedToolDefinition, result: ToolExecutionResult) {
  if (tool.source === "mcp") return result;
  if (typeof tool.codemodeResult === "object") {
    if (result.structuredContent === undefined) throw new TypeError(`${tool.name} returned no structured result`);
    return result.structuredContent;
  }
  const text = result.content.filter(block => block.type === "text").map(block => block.text).join("\n");
  if (tool.codemodeResult === "text-or-image") {
    const block = result.content.find(block => block.type === "image");
    if (block) {
      const source = block.source;
      if (!source || typeof source !== "object" || Array.isArray(source) || source.type !== "base64"
        || typeof source.data !== "string" || typeof source.media_type !== "string") {
        throw new TypeError(`${tool.name} returned an invalid image block`);
      }
      return { type: "image", data: source.data, mimeType: source.media_type, note: text };
    }
  }
  return text;
}

function scriptToolNames(callable: NormalizedToolDefinition[]) {
  const aliasCounts = new Map<string, number>();
  for (const tool of callable) {
    const alias = toCodemodeIdentifier(tool.name);
    aliasCounts.set(alias, (aliasCounts.get(alias) ?? 0) + 1);
  }
  return callable.map(tool => {
    const alias = toCodemodeIdentifier(tool.name);
    // Non-MCP tools can still have names that need a distinct JavaScript alias.
    const jsName = alias !== tool.name && aliasCounts.get(alias)! > 1
      ? tool.name.replaceAll("-", "$") : alias;
    return { tool, jsName };
  });
}

export function describeCodemodeCalls(schemas: readonly ToolSchema[], exposure: ToolExposureState): void {
  const declared = new Map(schemas.map(schema => [schema.name, schema]));
  for (const { tool, jsName } of scriptToolNames(exposure.forCodemode().callableTools())) {
    const schema = declared.get(tool.name);
    if (!schema) continue;
    // Keep server-specific structured content in the on-demand declaration.
    const result = tool.source === "mcp" ? createMcpResultSchema(undefined) : scriptResultSchema(tool);
    const summary = describeToolOutput(jsName, result) ?? "a string";
    schema.description = `${schema.description.trimEnd()}\n\nCodemode: \`tools.${jsName}(args)\` resolves to ${summary}.`;
  }
}

/** One snapshot of the tools permitted in this script. Discovery never activates a tool. */
export function createCodemodeCatalog(callable: NormalizedToolDefinition[]) {
  const named = scriptToolNames(callable);
  const catalog = createDiscoveryCatalog(named.map(({ tool, jsName }) => ({
    ...tool, name: jsName, outputSchema: scriptResultSchema(tool),
  })));
  const entries = named.map(({ tool, jsName }, index) => ({
    tool, jsName, description: renderToolSample(catalog.tools[index]!),
  }));
  // Resolve raw native names before Pi normalizes them (my-tool and my_tool may both exist).
  const aliases = new Map(named.filter(({ tool, jsName }) => tool.name !== jsName).map(({ tool, jsName }) => [tool.name, jsName]));
  const resolveName = (arg: unknown) => typeof arg === "string" ? aliases.get(arg) ?? arg : arg;
  const globals: CodemodeTool[] = DISCOVERY_GLOBALS.map(name => ({
    name, spread: true,
    execute(args) {
      const params = args as unknown[];
      if (aliases.size && name === "api") {
        return discover(catalog, name, params.map(arg => Array.isArray(arg) ? arg.map(resolveName) : resolveName(arg)));
      }
      if (name === "describeTool") return discover(catalog, name, [resolveName(params[0])]);
      return discover(catalog, name, params);
    },
  }));
  return { entries, globals };
}

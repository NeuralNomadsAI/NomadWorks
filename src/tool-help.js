import fs from "node:fs";
import YAML from "yaml";

export function readHelp(url) {
  return YAML.parse(fs.readFileSync(url, "utf8"));
}

// Copy each property separately: schemas such as `text` and `idField` are
// shared across arguments, but their descriptions belong to the call site.
export function describeTools(definitions, help) {
  const tools = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const entry = help[name];
    if (!entry?.description?.trim()) throw new Error(`Missing tool help: ${name}`);
    const parameters = new Map(Object.entries(entry.parameters ?? {}));
    function describeObject(schema, prefix = "") {
      const properties = {};
      for (const [key, value] of Object.entries(schema.properties)) {
        const field = prefix + key;
        const description = parameters.get(field);
        if (!description?.trim()) throw new Error(`Missing parameter help: ${name}.${field}`);
        parameters.delete(field);
        const property = value.properties ? describeObject(value, `${field}.`) : { ...value };
        if (value.items?.properties) property.items = describeObject(value.items, `${field}[].`);
        properties[key] = { ...property, description };
      }
      return { ...schema, properties };
    }
    tools[name] = { ...definition, description: entry.description, input: describeObject(definition.input) };
    if (parameters.size) throw new Error(`Unknown parameter help for ${name}: ${[...parameters.keys()].join(", ")}`);
  }
  for (const name of Object.keys(help)) {
    if (!Object.hasOwn(tools, name)) throw new Error(`Unknown tool help: ${name}`);
  }
  return tools;
}

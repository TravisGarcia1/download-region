import { readFileSync } from "node:fs";

// The "/*" rule of Netlify's _headers file, read the way Netlify reads it: # lines are comments,
// a path line starts the next rule, and a repeated name joins its values with ", ".
export function pageHeaders(
  text = readFileSync("public/_headers", "utf8"),
): Record<string, string> {
  const lines = text.split("\n").map((line) => line.trim());
  const headers: Record<string, string> = {};
  for (const line of lines.slice(lines.indexOf("/*") + 1)) {
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("/")) break;
    const header = /^([\w-]+):\s*(.+)$/.exec(line);
    if (!header?.[1] || !header[2]) throw new Error(`Unreadable _headers line: ${line}`);
    const name = header[1];
    headers[name] = headers[name] ? `${headers[name]}, ${header[2]}` : header[2];
  }
  return headers;
}

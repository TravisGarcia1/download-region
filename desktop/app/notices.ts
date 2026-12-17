import { z } from "zod/mini";

export const cargoMetadata = z.object({
  packages: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      version: z.string(),
      license: z.nullable(z.string()),
      manifest_path: z.string(),
    }),
  ),
  workspace_members: z.array(z.string()),
});

export type CargoMetadata = z.infer<typeof cargoMetadata>;
export type Crate = CargoMetadata["packages"][number];

export interface Notice {
  title: string;
  text: string;
}

// Crates name their license files LICENSE, LICENSE-MIT, LICENSE_MIT, license-mit, COPYING and
// so on. LICENSE.spdx is a machine-readable summary, not a license text.
export function isLicenseFile(name: string): boolean {
  return /^(licen[cs]e|copying|copyright|notice)/i.test(name) && !/\.spdx$/i.test(name);
}

// `cargo tree --prefix none --format {p}` prints one crate per line as "name vX.Y.Z", followed
// by "(*)", "(proc-macro)" or a path for some of them.
export function treeCrates(tree: string): Set<string> {
  const crates = new Set<string>();
  for (const line of tree.split("\n")) {
    const [name, version] = line.trim().split(" ");
    if (name && version?.startsWith("v")) crates.add(`${name} ${version.slice(1)}`);
  }
  return crates;
}

// Our own crates are left out: the notices are for other people's code.
export function shippedCrates(metadata: CargoMetadata, compiled: Set<string>): Crate[] {
  const ours = new Set(metadata.workspace_members);
  return metadata.packages
    .filter((crate) => compiled.has(`${crate.name} ${crate.version}`) && !ours.has(crate.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

// Many crates ship byte-identical license files (every windows-* crate, every tauri-* crate), so
// each distinct text appears once, under the list of packages that use it.
export function renderNotices(header: string, notices: Notice[]): string {
  const byText = new Map<string, string[]>();
  for (const { title, text } of notices) {
    const key = text.trimEnd();
    byText.set(key, [...(byText.get(key) ?? []), title]);
  }
  const rule = "-".repeat(80);
  const sections = [...byText].map(
    ([text, titles]) => `${rule}\n${titles.join("\n")}\n\n${text}\n`,
  );
  return `${header.trimEnd()}\n\n${sections.join("\n")}`;
}

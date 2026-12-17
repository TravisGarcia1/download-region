// Writes desktop/target/THIRD-PARTY-NOTICES.txt: our own license, then the license files of every
// Rust crate built into the Windows app, then those of the npm packages and the font its window
// bundles. pack.ps1 and the installer (tauri.notices.conf.json) put it next to the app.
// Run from the repo root after `npm ci`: node desktop/app/write-notices.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod/mini";

import {
  cargoMetadata,
  isLicenseFile,
  type Notice,
  renderNotices,
  shippedCrates,
  treeCrates,
} from "./notices.ts";

const out = "desktop/target/THIRD-PARTY-NOTICES.txt";
// License texts for crates published without any license file, copied from each crate's
// repository at its published commit. selectors' repository has none either, so its file is
// the MPL-2.0 text, which carries no copyright line.
const missingFiles = "desktop/app/notices";
const windowPackages = ["zod", "tailwindcss"];

const cargo = (...args: string[]) =>
  execFileSync("cargo", [...args, "--locked", "--manifest-path=desktop/Cargo.toml"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
const target = "x86_64-pc-windows-msvc";
const metadata = cargoMetadata.parse(
  JSON.parse(cargo("metadata", "--format-version=1", `--filter-platform=${target}`)),
);
// cargo tree, unlike the metadata's resolve graph, leaves out crates that only a build script or
// an unused feature would pull in.
const compiled = treeCrates(
  cargo(
    "tree",
    "-e",
    "normal",
    `--target=${target}`,
    "--workspace",
    "--prefix=none",
    "--format={p}",
  ),
);

const read = (path: string) => readFileSync(path, "utf8");

const crateNotices: Notice[] = shippedCrates(metadata, compiled).map((crate) => {
  const title = `${crate.name} ${crate.version} (${crate.license ?? "no license field"})`;
  const dir = dirname(crate.manifest_path);
  const files = readdirSync(dir).filter(isLicenseFile).sort();
  const fallback = join(missingFiles, `${crate.name}.txt`);
  if (files.length > 0) {
    return { title, text: files.map((file) => read(join(dir, file)).trimEnd()).join("\n\n") };
  }
  if (existsSync(fallback)) return { title, text: read(fallback) };
  throw new Error(`${crate.name} ${crate.version} ships no license file. Add ${fallback}.`);
});

const packageJson = z.object({ version: z.string(), license: z.string() });
const windowNotices: Notice[] = windowPackages.map((name) => {
  const { version, license } = packageJson.parse(
    JSON.parse(read(`node_modules/${name}/package.json`)),
  );
  return { title: `${name} ${version} (${license})`, text: read(`node_modules/${name}/LICENSE`) };
});
windowNotices.push({ title: "Archivo font (OFL-1.1)", text: read("src/fonts/OFL.txt") });

const header = `Download Region license and third-party notices

Download Region is made by Plainworks and is free software under the GNU General Public License,
version 3 only. Its source code: https://github.com/TravisGarcia1/download-region

The full text of that license comes first. After it come the Rust packages built into the app
and the npm packages and font in its window, each with its license and copyright notices exactly
as the package ships them. The source code of each Rust package is on crates.io, at
https://crates.io/crates/<name>/<version>.`;

mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  renderNotices(header, [
    { title: "Download Region (GPL-3.0-only)", text: read("LICENSE") },
    ...crateNotices,
    ...windowNotices,
  ]),
);
console.log(
  `Wrote ${out}: ${String(crateNotices.length)} Rust packages, ${String(windowNotices.length)} window packages.`,
);

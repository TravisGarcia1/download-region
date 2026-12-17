import { describe, expect, it } from "vitest";

import {
  type CargoMetadata,
  isLicenseFile,
  renderNotices,
  shippedCrates,
  treeCrates,
} from "./notices";

describe("isLicenseFile", () => {
  it("accepts the names crates use for license files", () => {
    for (const name of [
      "LICENSE",
      "LICENSE-MIT",
      "LICENSE_APACHE-2.0",
      "license-mit",
      "COPYING",
      "NOTICE",
    ]) {
      expect(isLicenseFile(name), name).toBe(true);
    }
  });

  it("rejects sources, readmes and SPDX summaries", () => {
    for (const name of ["Cargo.toml", "README.md", "src", "LICENSE.spdx", "build.rs"]) {
      expect(isLicenseFile(name), name).toBe(false);
    }
  });
});

describe("treeCrates", () => {
  it("reads every crate cargo tree prints, once", () => {
    const tree = [
      "downloadregion-app v1.0.0 (/repo/desktop/app)",
      "serde v1.0.228",
      "serde_derive v1.0.228 (proc-macro)",
      "serde v1.0.228 (*)",
      "",
    ].join("\n");
    expect([...treeCrates(tree)]).toEqual([
      "downloadregion-app 1.0.0",
      "serde 1.0.228",
      "serde_derive 1.0.228",
    ]);
  });
});

describe("shippedCrates", () => {
  const crate = (name: string, version: string) => ({
    id: `${name}@${version}`,
    name,
    version,
    license: "MIT",
    manifest_path: `/registry/${name}-${version}/Cargo.toml`,
  });
  const metadata: CargoMetadata = {
    packages: [
      crate("zeta", "1.0.0"),
      crate("ours", "1.0.0"),
      crate("alpha", "2.0.0"),
      crate("built-only", "1.0.0"),
    ],
    workspace_members: ["ours@1.0.0"],
  };

  it("keeps compiled crates other than our own, sorted by name", () => {
    const compiled = new Set(["zeta 1.0.0", "ours 1.0.0", "alpha 2.0.0"]);
    expect(shippedCrates(metadata, compiled).map((c) => c.name)).toEqual(["alpha", "zeta"]);
  });

  it("matches the version too", () => {
    expect(shippedCrates(metadata, new Set(["alpha 1.0.0"]))).toEqual([]);
  });
});

describe("renderNotices", () => {
  it("prints each distinct text once, under every package that ships it", () => {
    const text = renderNotices("Header", [
      { title: "a 1.0.0 (MIT)", text: "MIT text\n" },
      { title: "b 1.0.0 (ISC)", text: "ISC text" },
      { title: "c 1.0.0 (MIT)", text: "MIT text" },
    ]);
    const rule = "-".repeat(80);
    expect(text).toBe(
      `Header\n\n${rule}\na 1.0.0 (MIT)\nc 1.0.0 (MIT)\n\nMIT text\n\n${rule}\nb 1.0.0 (ISC)\n\nISC text\n`,
    );
  });
});

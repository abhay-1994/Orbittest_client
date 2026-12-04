import { describe, expect, it } from "vitest";
// @ts-expect-error - main-process CommonJS module, no type declarations
import { buildGitTree } from "../../electron/lib/import-export.cjs";

type TreeFile = { path: string; content: string };

const baseWorkspace = {
  version: 3,
  activeEnvironmentId: "env-1",
  globals: [{ id: "g1", key: "base", value: "https://x", enabled: true }],
  environments: [{ id: "env-1", name: "Local", variables: [] }],
  history: [{ id: "h1", requestId: "r1", url: "https://x", status: 200 }],
  collections: [
    { id: "c1", name: "Beta", requests: [] },
    { id: "c2", name: "Alpha", requests: [] }
  ]
};

function find(tree: TreeFile[], path: string) {
  return tree.find((f) => f.path === path);
}

describe("buildGitTree", () => {
  it("emits one file per collection plus the shared files", () => {
    const tree: TreeFile[] = buildGitTree(baseWorkspace);
    const paths = tree.map((f) => f.path);
    expect(paths).toContain("collections/alpha.json");
    expect(paths).toContain("collections/beta.json");
    expect(paths).toContain("environments.json");
    expect(paths).toContain("globals.json");
    expect(paths).toContain("orbittest.json");
    expect(paths).toContain("README.md");
    expect(paths).toContain(".gitignore");
  });

  it("orders collection files deterministically regardless of input order", () => {
    const tree: TreeFile[] = buildGitTree(baseWorkspace);
    const collectionPaths = tree.map((f) => f.path).filter((p) => p.startsWith("collections/"));
    expect(collectionPaths).toEqual([...collectionPaths].sort());
  });

  it("never serializes request history", () => {
    const tree: TreeFile[] = buildGitTree(baseWorkspace);
    for (const file of tree) {
      expect(file.content).not.toContain('"history"');
      expect(file.content).not.toContain("r1");
    }
  });

  it("de-duplicates collection filenames that collide", () => {
    const tree: TreeFile[] = buildGitTree({
      ...baseWorkspace,
      collections: [
        { id: "a", name: "Same Name", requests: [] },
        { id: "b", name: "Same Name", requests: [] }
      ]
    });
    const paths = tree.map((f) => f.path);
    expect(paths).toContain("collections/same-name.json");
    expect(paths).toContain("collections/same-name-2.json");
  });

  it("strips secret variable values from shared files and collections", () => {
    const tree: TreeFile[] = buildGitTree({
      ...baseWorkspace,
      globals: [{ id: "g1", key: "token", value: "super-secret", enabled: true, secret: true }],
      environments: [
        {
          id: "env-1",
          name: "Local",
          variables: [{ id: "e1", key: "pw", value: "env-secret", secret: true }]
        }
      ],
      collections: [
        {
          id: "c1",
          name: "Beta",
          variables: [{ id: "cv1", key: "key", value: "col-secret", secret: true }],
          requests: []
        }
      ]
    });
    for (const file of tree) {
      expect(file.content).not.toContain("super-secret");
      expect(file.content).not.toContain("env-secret");
      expect(file.content).not.toContain("col-secret");
    }
    // the key is kept (value blanked), so the consumer still sees the var exists
    expect(find(tree, "globals.json")!.content).toContain('"token"');
  });

  it("produces stable, sorted-key JSON output", () => {
    const tree: TreeFile[] = buildGitTree(baseWorkspace);
    const orbit = find(tree, "orbittest.json")!;
    // collections index lists each collection's file by name
    expect(orbit.content).toContain('"collections"');
    expect(orbit.content.endsWith("\n")).toBe(true);
    // re-running yields byte-identical output
    expect(find(buildGitTree(baseWorkspace), "orbittest.json")!.content).toEqual(orbit.content);
  });
});

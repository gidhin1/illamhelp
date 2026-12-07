import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("Expo extracts a filtered template, renames entries and hashes the original archive", async () => {
  const fromExpo = createRequire(createRequire(__filename).resolve("expo/package.json"));
  const fromCli = createRequire(fromExpo.resolve("@expo/cli/package.json"));
  const { extractLocalNpmTarballAsync } = fromCli("./build/src/utils/npm.js");
  const tar = fromCli("tar");
  const root = await mkdtemp(join(tmpdir(), "illamhelp-expo-template-"));
  try {
    const template = join(root, "package");
    const archive = join(root, "template.tgz");
    const output = join(root, "output");
    await mkdir(template);
    await writeFile(join(template, "gitignore"), "dist/");
    await writeFile(join(template, "HelloWorld.txt"), "template content");
    await writeFile(join(template, "excluded.txt"), "omit");
    await tar.create({ cwd: root, file: archive, gzip: true }, ["package"]);

    const checksum = await extractLocalNpmTarballAsync(archive, {
      cwd: output, name: "Example", checksumAlgorithm: "sha256",
      filter: (path: string) => !path.endsWith("excluded.txt")
    });
    expect(checksum).toBe(createHash("sha256").update(await readFile(archive)).digest("hex"));
    expect((await readdir(output)).sort()).toEqual([".gitignore", "Example.txt"]);
    expect(await readFile(join(output, "Example.txt"), "utf8")).toBe("template content");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

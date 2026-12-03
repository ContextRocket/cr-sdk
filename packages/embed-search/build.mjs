#!/usr/bin/env node
/** Build the standalone website-search IIFE. */

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const directory = dirname(fileURLToPath(import.meta.url));
const output = resolve(directory, "dist/search.js");
mkdirSync(dirname(output), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(directory, "src/index.ts")],
  outfile: output,
  bundle: true,
  format: "iife",
  globalName: "ContextRocketSearchBundle",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
});

console.log(`Wrote ${output}`);

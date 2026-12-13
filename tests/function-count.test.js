import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
test("api/ stays within Vercel Hobby's 12 serverless functions", () => {
  const files = readdirSync(new URL("../api/", import.meta.url)).filter(f => /\.(js|mjs|ts)$/.test(f));
  assert.ok(files.length <= 12, `api/ has ${files.length} functions: ${files.join(", ")}`);
});

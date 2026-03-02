#!/usr/bin/env node
/**
 * Generates config.json from .env (if present).
 * Run: node scripts/build-config.js
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const envPath = join(root, ".env");
const configPath = join(root, "config.json");

let config = {};
if (existsSync(configPath)) {
  config = JSON.parse(readFileSync(configPath, "utf8"));
}

if (existsSync(envPath)) {
  const env = readFileSync(envPath, "utf8");
  for (const line of env.split("\n")) {
    const m = line.match(/^\s*PERAPOLE_URL\s*=\s*(.+?)\s*$/);
    if (m) {
      config.perapoleUrl = m[1].replace(/^["']|["']$/g, "").trim();
      break;
    }
  }
}

if (!config.perapoleUrl) {
  console.error("Error: perapoleUrl required. Set in config.json or PERAPOLE_URL in .env");
  process.exit(1);
}

writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
console.log("config.json written:", config);

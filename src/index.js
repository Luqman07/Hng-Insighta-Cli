#!/usr/bin/env node
"use strict";

const { Command } = require("commander");
const chalk = require("chalk");
const Table = require("cli-table3");
const fetch = require("node-fetch");
const open = require("open");
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const CREDS_DIR = path.join(os.homedir(), ".insighta");
const CREDS_FILE = path.join(CREDS_DIR, "credentials.json");
const API_BASE = process.env.INSIGHTA_API || "http://localhost:3000/api/v1";

// ── Credential helpers ───────────────────────────────────────────────────────
function loadCreds() {
  try {
    return JSON.parse(fs.readFileSync(CREDS_FILE, "utf-8"));
  } catch {
    return null;
  }
}

function saveCreds(data) {
  fs.mkdirSync(CREDS_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CREDS_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function clearCreds() {
  try { fs.unlinkSync(CREDS_FILE); } catch {}
}

// ── API helpers ──────────────────────────────────────────────────────────────
async function refreshIfNeeded(creds) {
  if (!creds) return null;
  // Check if access token is close to expiry (within 60s)
  try {
    const payload = JSON.parse(Buffer.from(creds.access_token.split(".")[1], "base64").toString());
    if (payload.exp * 1000 - Date.now() > 60000) return creds;
  } catch {}

  // Refresh
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: creds.refresh_token }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const updated = { ...creds, access_token: data.access_token, refresh_token: data.refresh_token };
  saveCreds(updated);
  return updated;
}

async function api(method, path, body, creds) {
  const headers = { "Content-Type": "application/json" };
  if (creds) headers["Authorization"] = `Bearer ${creds.access_token}`;
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${API_BASE}${path}`, opts);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { status: "error", message: text }; }
  return { ok: res.ok, status: res.status, data: json };
}

function requireAuth() {
  const creds = loadCreds();
  if (!creds) {
    console.error(chalk.red("Not logged in. Run: insighta login"));
    process.exit(1);
  }
  return creds;
}

// ── Table renderer ───────────────────────────────────────────────────────────
function renderProfiles(profiles) {
  if (!profiles.length) { console.log(chalk.yellow("No profiles found.")); return; }
  const table = new Table({
    head: ["Name", "Gender", "Age", "Age Group", "Country", "Created"].map((h) => chalk.cyan(h)),
    style: { compact: true },
  });
  for (const p of profiles) {
    table.push([p.name, p.gender, p.age, p.age_group, `${p.country_id} (${(p.country_probability * 100).toFixed(0)}%)`, p.created_at.slice(0, 10)]);
  }
  console.log(table.toString());
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const program = new Command();
program.name("insighta").description("Insighta Labs+ CLI").version("1.0.0");

// login
program.command("login")
  .description("Authenticate via GitHub OAuth")
  .action(async () => {
    // Start local callback server
    let resolve;
    const done = new Promise((r) => (resolve = r));

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://localhost:9876");
      if (url.pathname !== "/callback") { res.end(); return; }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");

      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body><h2>Login successful! You can close this tab.</h2></body></html>");
      server.close();

      // Exchange code via backend
      const callbackRes = await fetch(
        `${API_BASE}/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`
      );
      const data = await callbackRes.json();
      if (data.access_token) {
        saveCreds({ access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
        resolve({ ok: true, user: data.user });
      } else {
        resolve({ ok: false, error: data.message });
      }
    });

    server.listen(9876, async () => {
      const redirectUri = "http://localhost:9876/callback";
      const initRes = await fetch(`${API_BASE}/auth/github?interface=cli&redirect_uri=${encodeURIComponent(redirectUri)}`);
      const { url } = await initRes.json();
      console.log(chalk.blue("Opening browser for GitHub login..."));
      await open(url);
    });

    const result = await done;
    if (result.ok) {
      console.log(chalk.green(`✓ Logged in as ${result.user.username} (${result.user.role})`));
    } else {
      console.error(chalk.red(`Login failed: ${result.error}`));
      process.exit(1);
    }
  });

// logout
program.command("logout")
  .description("Log out and clear stored credentials")
  .action(async () => {
    const creds = loadCreds();
    if (creds) {
      await api("POST", "/auth/logout", { refresh_token: creds.refresh_token }, creds).catch(() => {});
    }
    clearCreds();
    console.log(chalk.green("✓ Logged out"));
  });

// whoami
program.command("whoami")
  .description("Show current user")
  .action(async () => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const { ok, data } = await api("GET", "/auth/me", null, creds);
    if (!ok) { console.error(chalk.red(data.message)); process.exit(1); }
    console.log(chalk.cyan(`Username: ${data.data.username}`));
    console.log(chalk.cyan(`Role:     ${data.data.role}`));
  });

// profiles list
const profiles = program.command("profiles").description("Manage profiles");

profiles.command("list")
  .description("List profiles with optional filters")
  .option("--gender <gender>")
  .option("--age-group <group>")
  .option("--country <id>")
  .option("--min-age <n>")
  .option("--max-age <n>")
  .option("--sort-by <field>")
  .option("--order <asc|desc>")
  .option("--page <n>", "Page number", "1")
  .option("--limit <n>", "Results per page", "10")
  .action(async (opts) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);

    const params = new URLSearchParams();
    if (opts.gender) params.set("gender", opts.gender);
    if (opts.ageGroup) params.set("age_group", opts.ageGroup);
    if (opts.country) params.set("country_id", opts.country);
    if (opts.minAge) params.set("min_age", opts.minAge);
    if (opts.maxAge) params.set("max_age", opts.maxAge);
    if (opts.sortBy) params.set("sort_by", opts.sortBy);
    if (opts.order) params.set("order", opts.order);
    params.set("page", opts.page);
    params.set("limit", opts.limit);

    const { ok, data } = await api("GET", `/profiles?${params}`, null, creds);
    if (!ok) { console.error(chalk.red(data.message)); process.exit(1); }

    console.log(chalk.gray(`Page ${data.page}/${data.total_pages} — ${data.total} total`));
    renderProfiles(data.data);
  });

profiles.command("search <query>")
  .description("Natural language search")
  .option("--page <n>", "Page number", "1")
  .option("--limit <n>", "Results per page", "10")
  .action(async (query, opts) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const params = new URLSearchParams({ q: query, page: opts.page, limit: opts.limit });
    const { ok, data } = await api("GET", `/profiles/search?${params}`, null, creds);
    if (!ok) { console.error(chalk.red(data.message)); process.exit(1); }
    console.log(chalk.gray(`Page ${data.page}/${data.total_pages} — ${data.total} total`));
    renderProfiles(data.data);
  });

profiles.command("add <name>")
  .description("Create a new profile")
  .action(async (name) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const { ok, data } = await api("POST", "/profiles", { name }, creds);
    if (!ok) { console.error(chalk.red(data.message)); process.exit(1); }
    console.log(chalk.green("✓ Profile saved"));
    renderProfiles([data.data]);
  });

profiles.command("get <id>")
  .description("Get a profile by ID")
  .action(async (id) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const { ok, data } = await api("GET", `/profiles/${id}`, null, creds);
    if (!ok) { console.error(chalk.red(data.message)); process.exit(1); }
    renderProfiles([data.data]);
  });

profiles.command("delete <id>")
  .description("Delete a profile (admin only)")
  .action(async (id) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const { ok, status, data } = await api("DELETE", `/profiles/${id}`, null, creds);
    if (status === 204 || ok) { console.log(chalk.green("✓ Deleted")); return; }
    console.error(chalk.red(data.message));
    process.exit(1);
  });

profiles.command("export")
  .description("Export profiles as CSV (admin only)")
  .option("-o, --output <file>", "Output file", "profiles.csv")
  .action(async (opts) => {
    let creds = requireAuth();
    creds = await refreshIfNeeded(creds);
    const res = await fetch(`${API_BASE}/profiles/export`, {
      headers: { Authorization: `Bearer ${creds.access_token}` },
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      console.error(chalk.red(d.message || "Export failed"));
      process.exit(1);
    }
    const csv = await res.text();
    fs.writeFileSync(opts.output, csv);
    console.log(chalk.green(`✓ Exported to ${opts.output}`));
  });

program.parse(process.argv);

// Starts the Robot Rage game server together with a temporary Cloudflare Quick Tunnel
// in one lifecycle so Ctrl+C / SIGTERM stops both cleanly and restarting `npm start`
// brings both back up.
//
//   npm start                     game server (:8080) + temporary *.trycloudflare.com tunnel
//   $env:PORT = "8091"; npm start game server (:8091) + temporary *.trycloudflare.com tunnel
//   TUNNEL=0 npm start            game server only (no cloudflared tunnel)
//   TUNNEL_VERBOSE=1 npm start    also forward cloudflared informational logs

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PORT = process.env.PORT || "8080";
const TUNNEL_ENABLED = (process.env.TUNNEL ?? "1").trim() !== "0";
const TUNNEL_VERBOSE = (process.env.TUNNEL_VERBOSE ?? "").trim() === "1";

const serverEnv = { ...process.env, PORT };
if (TUNNEL_ENABLED) {
  serverEnv.TRUST_PROXY ??= "cloudflare";
  const distDir = join(ROOT, "port", "web", "dist");
  if (serverEnv.APP_DIR === undefined && serverEnv.PUBLIC_DIR === undefined && existsSync(join(distDir, "game.html"))) {
    serverEnv.APP_DIR = distDir;
    serverEnv.IRC_REQUIRE_SESSION ??= "1";
    serverEnv.MAP_REQUIRE_SESSION ??= "1";
  }
}

let shuttingDown = false;
let serverProc = null;
let tunnelProc = null;
let restartTimer = null;
let tempConfigDir = "";

function cleanupTempDir() {
  if (!tempConfigDir) return;
  try {
    rmSync(tempConfigDir, { recursive: true, force: true });
  } catch {
    // Best effort cleanup on exit.
  }
  tempConfigDir = "";
}

function killChild(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill(signal);
  } catch {
    // Child may have already exited.
  }
}

function shutdown(exitCode = 0, signal = "SIGTERM") {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(restartTimer);
  killChild(tunnelProc, signal);
  killChild(serverProc, signal);

  const done = () => {
    const tunnelDone = !tunnelProc || tunnelProc.exitCode !== null || tunnelProc.signalCode !== null;
    const serverDone = !serverProc || serverProc.exitCode !== null || serverProc.signalCode !== null;
    if (tunnelDone && serverDone) {
      cleanupTempDir();
      process.exit(exitCode);
    }
  };

  tunnelProc?.once("exit", done);
  serverProc?.once("exit", done);
  done();

  setTimeout(() => {
    killChild(tunnelProc, "SIGKILL");
    killChild(serverProc, "SIGKILL");
    cleanupTempDir();
    process.exit(exitCode);
  }, 2000).unref();
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => shutdown(0, sig));
}

async function waitForServer(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (!shuttingDown && Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function resolveCloudflaredCandidates() {
  if (process.env.CLOUDFLARED_BIN) return [process.env.CLOUDFLARED_BIN];
  const list = ["cloudflared"];
  if (process.platform === "win32") {
    for (const candidate of [
      "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
      "C:\\Program Files\\cloudflared\\cloudflared.exe",
    ]) {
      if (existsSync(candidate)) list.push(candidate);
    }
  }
  return list;
}

function createEmptyTunnelConfig() {
  if (!tempConfigDir) {
    tempConfigDir = mkdtempSync(join(tmpdir(), "rr-cloudflared-"));
  }
  const configPath = join(tempConfigDir, "empty.yml");
  // Empty YAML prevents cloudflared from reading ~/.cloudflared/config.yml, which would
  // override quick-tunnel ingress routing with 404s.
  writeFileSync(configPath, "# empty quick-tunnel config\n", "utf8");
  return configPath;
}

function startTunnel(candidateIndex = 0) {
  if (shuttingDown || !TUNNEL_ENABLED) return;
  const candidates = resolveCloudflaredCandidates();
  const bin = candidates[candidateIndex];
  if (!bin) {
    console.error("[tunnel] cloudflared not found; install cloudflared or set CLOUDFLARED_BIN");
    return;
  }

  const configPath = createEmptyTunnelConfig();
  const args = [
    "tunnel",
    "--config",
    configPath,
    "--url",
    `http://127.0.0.1:${PORT}`,
    "--protocol",
    "http2",
    "--no-autoupdate",
  ];

  const proc = spawn(bin, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
  tunnelProc = proc;

  let pendingUrl = "";
  let printedUrl = false;
  let urlFallbackTimer = null;
  const printUrl = () => {
    if (printedUrl || !pendingUrl) return;
    printedUrl = true;
    clearTimeout(urlFallbackTimer);
    console.log(`[tunnel] Temporary URL: ${pendingUrl}`);
  };
  const attachReader = (stream) => {
    let buffer = "";
    const processLine = (rawLine) => {
      const line = rawLine.trimEnd();
      if (!line) return;
      if (!pendingUrl) {
        const match = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (match) {
          pendingUrl = match[0];
          // Wait briefly for the edge connection to register before printing the URL
          // so opening it immediately does not hit negative DNS caching.
          urlFallbackTimer = setTimeout(printUrl, 3000);
          urlFallbackTimer.unref();
        }
      } else if (!printedUrl && /Registered tunnel connection/i.test(line)) {
        printUrl();
      }
      if (TUNNEL_VERBOSE || (/\bERR\b/.test(line) && !/Configuration file .* was empty/.test(line))) {
        console.error(`[tunnel] ${line}`);
      }
    };
    stream.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    });
    stream.on("end", () => {
      if (buffer) processLine(buffer);
      buffer = "";
    });
  };

  attachReader(proc.stdout);
  attachReader(proc.stderr);

  proc.on("error", (err) => {
    if (err.code === "ENOENT" && candidateIndex + 1 < candidates.length) {
      startTunnel(candidateIndex + 1);
      return;
    }
    console.error(`[tunnel] failed to start (${bin}): ${err.message}`);
  });

  proc.on("exit", (code, signal) => {
    clearTimeout(urlFallbackTimer);
    if (tunnelProc === proc) tunnelProc = null;
    if (shuttingDown) return;
    console.error(`[tunnel] exited (${signal || `code ${code}`}), restarting in 3s...`);
    restartTimer = setTimeout(() => startTunnel(0), 3000);
  });
}

serverProc = spawn(process.execPath, [join(ROOT, "server", "index.mjs")], {
  cwd: ROOT,
  env: serverEnv,
  stdio: "inherit",
});

serverProc.on("exit", (code, signal) => {
  const exitCode = code ?? (signal ? 1 : 0);
  shutdown(exitCode);
});

if (TUNNEL_ENABLED) {
  waitForServer(`http://127.0.0.1:${PORT}/game/main.ini`).then((ready) => {
    if (ready && !shuttingDown) startTunnel(0);
  });
}

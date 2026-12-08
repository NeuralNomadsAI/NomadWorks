import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { openSync, closeSync, writeFileSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const model = { providerID: "opencode-go", id: process.env.WORKFLOW_GO_MODEL ?? "deepseek-v4.1-flash" };
export const modelName = `${model.providerID}/${model.id}`;

async function availablePort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

export async function startService(t, project, artifacts, signal) {
  const port = await availablePort();
  const url = `http://127.0.0.1:${port}`;
  const password = randomBytes(24).toString("hex");
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  // Drop the calling session's service/config overrides. Keep the user's
  // credential store when using a saved login; an environment key needs none.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("OPENCODE_")));
  // The fixture's own `node --test` invocations are independent test runs.
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  env.OPENCODE_PASSWORD = password;
  for (const kind of ["CONFIG", "STATE", "CACHE"]) env[`XDG_${kind}_HOME`] = path.join(artifacts, kind.toLowerCase());
  if (process.env.OPENCODE_API_KEY) {
    env.OPENCODE_API_KEY = process.env.OPENCODE_API_KEY;
    env.XDG_DATA_HOME = path.join(artifacts, "data");
  }
  const log = openSync(path.join(artifacts, "service.log"), "w", 0o600);
  const child = spawn(process.env.OPENCODE_BIN || "opencode", ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: project, env, stdio: ["ignore", log, log], detached: process.platform !== "win32"
  });
  closeSync(log);
  let startupError;
  child.on("error", error => { startupError = error; });
  const stopped = new Promise(resolve => child.once("close", resolve));
  function terminate(sig) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, sig); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  const emergencyStop = () => terminate("SIGKILL");
  process.once("exit", emergencyStop);
  // A manually cancelled node:test worker may not reach its after hooks.
  const interrupt = () => { emergencyStop(); process.exit(130); };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  t.after(async () => {
    terminate("SIGTERM");
    await Promise.race([stopped, delay(3000, undefined, { ref: false })]);
    terminate("SIGKILL");
    await stopped;
    process.removeListener("exit", emergencyStop);
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  });

  async function api(route, body) {
    const response = await fetch(`${url}/api/${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
    });
    if (!response.ok) throw new Error(`${route}: HTTP ${response.status}: ${(await response.text()).slice(0, 600)}`);
    const text = await response.text();
    return text && JSON.parse(text);
  }

  const deadline = Date.now() + 45000;
  for (;;) {
    if (startupError) throw startupError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("OpenCode exited; see service.log");
    try { await api("info"); break; }
    catch (error) {
      if (Date.now() >= deadline || signal.aborted) throw error;
      await delay(250, undefined, { signal });
    }
  }

  const passwordFile = path.join(artifacts, "web-password");
  writeFileSync(passwordFile, `${password}\n`, { mode: 0o600, flag: "wx" });
  t.after(() => rmSync(passwordFile, { force: true }));
  console.info(`OpenCode web UI: ${url}/\nUsername: opencode\nPassword: ${password}\nPassword file: ${passwordFile}`);

  // Cursors preserve their query. Drain every page so a late child or an
  // early approval cannot disappear from a long workflow trace.
  async function pages(route, filters) {
    const result = [];
    let query = new URLSearchParams({ ...filters, limit: "100" });
    for (;;) {
      const page = await api(`${route}?${query}`);
      result.push(...page.data);
      if (!page.cursor?.next) return result;
      query = new URLSearchParams({ cursor: page.cursor.next, limit: "100" });
    }
  }
  return { api, pages };
}

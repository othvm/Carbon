import { spawn } from "node:child_process";

/**
 * Starts `ollama serve` when the user asked Carbon to do it, and only for a
 * local URL that nothing answers on yet: an Ollama the user started by hand
 * stays theirs, and a detached child outlives a core restart.
 */

const loopback = (url: string): boolean =>
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(url);

async function reachable(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/tags`, {
      signal: AbortSignal.timeout(1200),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function ensureOllama(baseUrl: string): Promise<void> {
  if (!loopback(baseUrl) || (await reachable(baseUrl))) return;
  const proc = spawn(process.env.CARBON_OLLAMA || "ollama", ["serve"], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  proc.on("error", (error) => {
    console.error(`[carbon-core] could not start Ollama: ${error.message}`);
  });
  proc.unref();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await sleep(500);
    if (await reachable(baseUrl)) {
      console.log(`[carbon-core] ollama ready (pid ${proc.pid})`);
      return;
    }
  }
  console.log("[carbon-core] ollama is slow to start; it may still be loading models");
}

#!/usr/bin/env node
/**
 * Inspects the live model catalogs of every configured brain provider and
 * reports free / cheapest candidates so the brain can use working models.
 *
 *   node scripts/sync-models.mjs
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const file = path.join(process.env.CARBON_DATA_DIR ?? path.join(homedir(), ".carbon"), "brain.json");
const brain = JSON.parse(readFileSync(file, "utf8"));

const get = async (url, headers) => {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (error) {
    return { ok: false, status: 0, text: String(error) };
  }
};

for (const provider of brain.providers) {
  if (!provider.baseUrl || provider.keys.length === 0) {
    console.log(`\n## ${provider.id} — skipped (${provider.baseUrl ? "no key" : "no base URL"})`);
    continue;
  }
  const headers =
    provider.api === "anthropic"
      ? { "x-api-key": provider.keys[0], "anthropic-version": "2023-06-01" }
      : { authorization: `Bearer ${provider.keys[0]}` };
  const result = await get(`${provider.baseUrl}/models`, headers);
  console.log(`\n## ${provider.id} (${provider.baseUrl}) → HTTP ${result.status}`);
  if (!result.ok) {
    console.log(result.text.slice(0, 300));
    continue;
  }
  let data;
  try {
    data = JSON.parse(result.text);
  } catch {
    console.log("non-JSON catalog");
    continue;
  }
  const items = data.data ?? data.models ?? data;
  if (!Array.isArray(items)) {
    console.log(Object.keys(data).join(", "));
    continue;
  }
  const rows = items.map((item) =>
    typeof item === "string"
      ? { id: item, free: false }
      : {
          id: item.id ?? item.name ?? item.slug ?? "",
          free:
            item.pricing?.prompt === "0" ||
            item.pricing?.completion === "0" ||
            item.free === true ||
            /:free$/.test(item.id ?? ""),
          tier: item.tier ?? item.plan ?? "",
        },
  );
  const free = rows.filter((row) => row.free);
  console.log(`total=${rows.length} free=${free.length}`);
  const sample = (free.length > 0 ? free : rows).slice(0, 30).map((row) => row.id + (row.tier ? ` [${row.tier}]` : ""));
  console.log(sample.join("\n"));
}

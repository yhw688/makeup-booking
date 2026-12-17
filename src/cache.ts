import { createClient } from "redis";
import { z } from "zod";
import { Store, sql } from "./store";
import { available } from "./scheduling";
import { SERVICES, validDate, fail } from "./domain";

const slots = z.array(
  z.object({
    starts_at: z.string().datetime(),
    label: z.string(),
    ends_at: z.number().int(),
  }),
);
type Slots = z.infer<typeof slots>;
export interface AvailabilityCache {
  lookup(
    db: Store,
    date: unknown,
    service: unknown,
    now: number,
  ): Promise<Slots>;
}
export function redisCache(url: string) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 100,
    socket: {
      connectTimeout: 500,
      reconnectStrategy: (retries) => Math.min(2000, 100 * (retries + 1)),
    },
    commandOptions: { timeout: 100, rejectInFlight: true },
  });
  let online = false;
  client.on("error", () => {
    if (online) console.warn(JSON.stringify({ event: "cache_offline" }));
    online = false;
  });
  client.on("ready", () => {
    online = true;
    console.info(JSON.stringify({ event: "cache_ready" }));
  });
  void client.connect().catch(() => {
    online = false;
  });
  const stats = { hits: 0, misses: 0, bypasses: 0, errors: 0 };
  async function lookup(
    db: Store,
    date: unknown,
    service: unknown,
    now: number,
  ): Promise<Slots> {
    if (
      !validDate(date) ||
      typeof service !== "string" ||
      !SERVICES.includes(service)
    )
      fail("Invalid date or service.");
    const fresh = () => available(db, date, service, now);
    if (!client.isReady || !("pool" in db)) {
      stats.bypasses++;
      return fresh();
    }
    // Read the committed namespace before Redis. A slow fill can only write its old namespace.
    const row = await sql<{ version: string }>(
      db,
      "SELECT version FROM calendar_version WHERE singleton",
    ).get();
    if (!row) throw Error("Missing calendar version");
    const key = ["studio", "slots", "v1", row.version, date, service].join(":");
    try {
      const saved = await client.get(key);
      if (saved !== null) {
        const parsed = slots.parse(JSON.parse(saved));
        stats.hits++;
        return parsed.filter((s) => Date.parse(s.starts_at) > now);
      }
    } catch {
      stats.errors++;
      return fresh();
    }
    stats.misses++;
    const result = await fresh();
    try {
      await client.set(key, JSON.stringify(result), { EX: 30 });
    } catch {
      stats.errors++;
    }
    return result;
  }
  return {
    lookup,
    stats,
    ready: () => client.isReady,
    close: () => {
      if (client.isOpen) client.destroy();
    },
  };
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readyClient } from "./fake";

test("choose Blossom servers, at start and later", async () => {
  const { client, bot } = await readyClient({ blossomServers: ["https://files.example"] });
  const set = bot.calls.find((c) => c.method === "blossom_set")!;
  assert.deepEqual(set.args, { urls: ["https://files.example"], keep_defaults: false });

  bot.handlers["blossom_add"] = (a: any) => a.url;
  bot.handlers["blossom_set"] = (a: any) => [...a.urls, ...(a.keep_defaults ? ["https://magnitude.vectorapp.io"] : [])];
  assert.equal(await client.addBlossomServer("https://more.example"), "https://more.example");
  assert.deepEqual(await client.setBlossomServers(["https://a.example"], { keepDefaults: true }), ["https://a.example", "https://magnitude.vectorapp.io"]);
  await client.resetBlossomServers();
  assert.ok(bot.calls.some((c) => c.method === "blossom_reset"));
  await client.destroy();
});

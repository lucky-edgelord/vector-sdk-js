// Live check of vector-sdk-js main: stereo music, camera video and Blossom server choice.
const { Client, Events } = require(process.env.SDK_DIR);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SECS = Number(process.env.PHASE_SECS || 60);

(async () => {
  const client = new Client({ invitePolicy: "manual" });
  const ready = new Promise((r) => client.once(Events.ClientReady ?? "ready", r));
  await client.login(process.env.VECTOR_NSEC);
  await ready;
  console.log("JS: logged in as", client.user.id);
  let radio, botTest;
  for (let i = 0; i < 90 && !(radio && botTest); i++) {
    for (const g of client.guilds.cache.values())
      for (const ch of g.channels.cache.values()) {
        const n = String(ch.name || "").toLowerCase();
        if (n.includes("radio") && ch.isVoiceBased?.()) radio = ch;
        if (n.includes("bot test")) botTest = ch;
      }
    if (!(radio && botTest)) await sleep(1000);
  }
  if (!radio || !botTest) throw new Error(`channels not found: radio=${!!radio} botTest=${!!botTest}`);
  console.log("JS: found", radio.name, "and", botTest.name);

  // 1. Blossom: default servers, then a chosen one
  console.log("JS: blossom enabled by default:", await client.enabledBlossomServers());
  let m = await botTest.send({ content: "JS live test: file on the default Blossom servers", files: ["live/hello.txt"] });
  console.log("JS: default upload ->", [...(m.attachments?.values?.() ?? [])].map((a) => a.url));
  await client.setBlossomServers(["https://blossom.ditto.pub"]);
  console.log("JS: blossom now:", await client.enabledBlossomServers());
  try {
    m = await botTest.send({ content: "JS live test: file on a chosen Blossom server (blossom.ditto.pub)", files: ["live/hello.txt"] });
    console.log("JS: chosen upload ->", [...(m.attachments?.values?.() ?? [])].map((a) => a.url));
  } catch (e) {
    console.log("JS: chosen upload FAILED:", e.message);
  }
  console.log("JS: reset ->", await client.resetBlossomServers());

  // 2. Music: stereo at 128 kbit/s
  const conn = await radio.join();
  console.log("JS: joined voice; bitrate before =", await conn.bitrate());
  await botTest.send("🎵 JS live test: music via connection.play() for " + SECS + "s (should be stereo, 128 kbit/s)");
  await conn.play("video-live-test/shanty.mp4");
  console.log("JS: playing; bitrate now =", await conn.bitrate());
  await sleep(SECS * 1000);
  conn.stop();

  // 3. Video as a camera
  await botTest.send("🎬 JS live test: connection.playVideo() as a camera for " + SECS + "s");
  const video = await conn.playVideo("video-live-test/shanty.mp4");
  await sleep(SECS * 1000);
  console.log("JS: video", await video.status());
  await video.stop();
  await conn.disconnect();
  await botTest.send("✅ JS live test done");
  await client.destroy();
  process.exit(0);
})().catch((e) => {
  console.error("JS FAILED:", e);
  process.exit(1);
});

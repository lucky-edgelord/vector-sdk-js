import { test } from "node:test";
import assert from "node:assert/strict";
import { readyClient, COMMUNITY, CHANNEL } from "./fake";
import { VoiceConnection, VideoStream, Camera } from "../src/index";

test("playVideo, shareScreen and startCamera reach the native layer", async () => {
  const { client, bot } = await readyClient();
  bot.handlers["channel_join_voice"] = () => ({ call: 7, channel_id: CHANNEL });
  let next = 100;
  bot.handlers["voice_play_video"] = () => ({ video: next++ });
  bot.handlers["voice_start_camera"] = () => ({ video: next++ });
  bot.handlers["video_status"] = () => ({ ended: true, frames_sent: 42 });
  bot.handlers["video_push"] = () => true;
  const channel = client.guilds.cache.get(COMMUNITY)!.channels.cache.get(CHANNEL)!;
  const connection = await VoiceConnection.join(channel as any);

  const video = await connection.playVideo("movie.mp4", { loop: true });
  assert.ok(video instanceof VideoStream);
  let c = bot.calls.find((x) => x.method === "voice_play_video")!;
  assert.deepEqual([c.args.handle, c.args.source, c.args.loop, c.args.screen], [7, "movie.mp4", true, undefined]);
  assert.deepEqual(await video.status(), { ended: true, framesSent: 42 });
  await video.ended();

  await connection.shareScreen(":99");
  c = bot.calls.filter((x) => x.method === "voice_play_video")[1];
  assert.deepEqual([c.args.source, c.args.screen], [":99", true]);

  const camera = await connection.startCamera(640, 360);
  assert.ok(camera instanceof Camera);
  assert.equal(await camera.push(Buffer.alloc(640 * 360 * 4)), true);
  const push = bot.calls.find((x) => x.method === "video_push")!;
  assert.deepEqual([push.args.format, push.data!.length], ["rgba", 640 * 360 * 4]);
  await camera.stop();
  assert.ok(bot.calls.some((x) => x.method === "video_stop"));
  await client.destroy();
});

test("files play in stereo at a music bitrate; raw PCM stays mono", async () => {
  const { client, bot } = await readyClient();
  bot.handlers["channel_join_voice"] = () => ({ call: 9, channel_id: CHANNEL });
  bot.handlers["voice_set_bitrate"] = (a: any) => a.kbps;
  const channel = client.guilds.cache.get(COMMUNITY)!.channels.cache.get(CHANNEL)!;
  const connection = await VoiceConnection.join(channel as any);

  await connection.play("song.mp3");
  const names = bot.calls.map((c) => c.method);
  assert.deepEqual(bot.calls.find((c) => c.method === "voice_decode")!.args, { path: "song.mp3", stereo: true });
  assert.equal(bot.calls.find((c) => c.method === "voice_set_bitrate")!.args.kbps, 128);
  assert.ok(names.indexOf("voice_set_bitrate") < names.indexOf("voice_say_stereo"));

  await connection.play(Buffer.alloc(1920));
  assert.ok(bot.calls.some((c) => c.method === "voice_say"));
  assert.equal(bot.calls.filter((c) => c.method === "voice_set_bitrate").length, 1);

  assert.equal(await connection.setBitrate(256), 256);
  await connection.play("other.flac");
  assert.equal(bot.calls.filter((c) => c.method === "voice_set_bitrate").length, 2, "a chosen bitrate is kept");
  await client.destroy();
});

test("the visualizer starts with play() and follows its presets", async () => {
  const { client, bot } = await readyClient();
  bot.handlers["channel_join_voice"] = () => ({ call: 11, channel_id: CHANNEL });
  bot.handlers["voice_start_visualizer"] = (a: any) => ({ preset: a.preset ?? "Neon Bloom" });
  bot.handlers["visualizer_preset"] = (a: any) => (a.set ? a.set : a.step === "next" ? "Purple Haze" : "Sunrise");
  bot.handlers["voice_set_bitrate"] = (a: any) => a.kbps;
  const channel = client.guilds.cache.get(COMMUNITY)!.channels.cache.get(CHANNEL)!;
  const connection = await VoiceConnection.join(channel as any);
  await connection.play("song.mp3", { visualizer: { preset: "Vortex" } });
  const start = bot.calls.find((c) => c.method === "voice_start_visualizer")!;
  assert.deepEqual([start.args.handle, start.args.preset], [11, "Vortex"]);
  const names = bot.calls.map((c) => c.method);
  assert.ok(names.indexOf("voice_start_visualizer") < names.indexOf("voice_say_stereo"), "the picture is up before the audio goes out");
  const viz = connection.currentVisualizer!;
  assert.equal(viz.preset, "Vortex");
  assert.equal(await viz.nextPreset(), "Purple Haze");
  assert.equal(await viz.setPreset("Heartbeat"), "Heartbeat");
  await connection.play("next.mp3", { visualizer: true });
  assert.equal(bot.calls.filter((c) => c.method === "voice_start_visualizer").length, 1, "one visualizer per call");
  bot.handlers["visualizer_stop"] = () => null;
  await viz.stop();
  assert.equal(connection.currentVisualizer, null, "a stopped visualizer is forgotten");
  await client.destroy();
});

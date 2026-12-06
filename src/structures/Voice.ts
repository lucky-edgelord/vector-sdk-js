/**
 * Voice calls. Audio is 48 kHz signed 16-bit PCM (little-endian Buffers; one 20 ms mono frame = 960 samples = 1920
 * bytes, stereo interleaves left and right and is twice that). What the bot hears is mono per speaker; what it plays
 * from a file is stereo at 128 kbit/s unless you say otherwise. The shape follows `@discordjs/voice`: `createAudioResource()` + `connection.play()`, plus Vector extras:
 * bots can *hear* (`for await (const speech of connection.listen())`).
 *
 * Video goes out as the bot's camera (smooth motion) or a shared screen (sharp text):
 * `connection.playVideo("movie.mp4")`, `connection.shareScreen(":99")`, or draw it yourself with
 * `connection.startCamera(640, 360)` and `camera.push(rgba)`. Needs `ffmpeg` on PATH for sources.
 */
import { EventEmitter } from "node:events";
import { call, value } from "../native";
import type { VoiceChannel } from "./Channel";
import type { Client } from "../client/Client";

export const SAMPLE_RATE = 48_000;
export const FRAME_SAMPLES = 960;
export const FRAME_BYTES = FRAME_SAMPLES * 2;
export const STEREO_FRAME_BYTES = FRAME_BYTES * 2;
/** Opus bitrates a call accepts, in kbit/s. A call starts at 64 (fine for speech); music wants 128 or more. */
export const MIN_BITRATE = 8;
export const MAX_BITRATE = 320;
/** What `play()` sets when nothing else has: enough for music. */
export const MUSIC_BITRATE = 128;

export enum VoiceConnectionStatus { Signalling = "signalling", Connecting = "connecting", Ready = "ready", Disconnected = "disconnected", Destroyed = "destroyed" }
export enum AudioPlayerStatus { Idle = "idle", Buffering = "buffering", Playing = "playing", Paused = "paused", AutoPaused = "autopaused" }

/**
 * Something to play: raw PCM, or a file path decoded with ffmpeg (needs `ffmpeg` on PATH). Files decode in stereo;
 * raw PCM is mono unless `{ stereo: true }` (interleaved left/right).
 */
export class AudioResource {
  private pcm: Buffer | null;
  public readonly stereo: boolean;
  constructor(public readonly input: Buffer | string, public readonly metadata: unknown = null, stereo?: boolean) {
    this.pcm = Buffer.isBuffer(input) ? input : null;
    this.stereo = stereo ?? !Buffer.isBuffer(input);
  }
  /** @internal */
  async _pcm(client: Client): Promise<Buffer> {
    if (!this.pcm) this.pcm = (await call(client._native(), "voice_decode", { path: String(this.input), stereo: this.stereo })).bytes ?? Buffer.alloc(0);
    return this.pcm;
  }
  get playbackDuration(): number {
    return this.pcm ? Math.round((this.pcm.length / (this.stereo ? 4 : 2) / SAMPLE_RATE) * 1000) : 0;
  }
}

export function createAudioResource(input: Buffer | string, options: { metadata?: unknown; stereo?: boolean } = {}): AudioResource {
  return new AudioResource(input, options.metadata ?? null, options.stereo);
}

export interface VideoOptions {
  /** Start a file over when it ends. Default false. */
  loop?: boolean;
  /** Play the source's sound as the bot's voice. Default: on for files and streams, off for displays. */
  audio?: boolean;
}

/** A video being sent into the call. */
export class VideoStream {
  /** @internal */
  constructor(protected readonly connection: VoiceConnection, protected readonly handle: number) {}
  /** @internal */
  protected v(method: string, args: Record<string, unknown> = {}, data?: Buffer) {
    return call(this.connection.channel.client._native(), method, { handle: this.handle, ...args }, data);
  }
  /** Whether the source has finished (a file ended, a stream dropped), and how many frames went out. */
  async status(): Promise<{ ended: boolean; framesSent: number }> {
    const r = (await this.v("video_status")).value;
    return { ended: r.ended, framesSent: r.frames_sent };
  }
  /** Resolves when the source ends or the video is stopped. */
  async ended(): Promise<void> {
    while (!(await this.status().catch(() => ({ ended: true }))).ended) await new Promise((r) => setTimeout(r, 1000));
  }
  /** Stop sending. */
  async stop(): Promise<void> {
    await this.v("video_stop").catch(() => undefined);
  }
}

/** A camera the program draws: `push()` each picture, at whatever rate it renders (up to 30 a second). */
export class Camera extends VideoStream {
  /** @internal */
  constructor(connection: VoiceConnection, handle: number, public readonly width: number, public readonly height: number) {
    super(connection, handle);
  }
  /** Send one picture: RGBA (4 bytes a pixel, row by row) by default, or I420. False once stopped. */
  async push(picture: Buffer | Uint8Array, format: "rgba" | "i420" = "rgba"): Promise<boolean> {
    return (await this.v("video_push", { format }, Buffer.from(picture.buffer, picture.byteOffset, picture.byteLength))).value;
  }
}

export interface VisualizerOptions {
  /** Picture size; even numbers. Default 640x360. */
  width?: number;
  height?: number;
  /** A preset name (e.g. "Vortex") or number. Default "Neon Bloom". */
  preset?: string | number;
  /** Share it as a screen instead of a camera. */
  screen?: boolean;
}

/**
 * A MilkDrop-style visualizer shown as the bot's camera. It draws whatever the connection plays,
 * in time with what listeners hear. Presets: `Visualizer.presets()`.
 */
export class Visualizer {
  /** @internal */
  constructor(private readonly connection: VoiceConnection, private readonly handle: number, private name: string) {}
  private v(method: string, args: Record<string, unknown> = {}) {
    return call(this.connection.channel.client._native(), method, { handle: this.handle, ...args });
  }
  /** Every preset's name, in order. */
  static async presets(client: Client): Promise<string[]> {
    return (await call(client._native(), "visualizer_presets", {})).value;
  }
  /** The preset showing (or morphing in). */
  get preset(): string {
    return this.name;
  }
  /** Morph to a preset, by name or number. */
  async setPreset(preset: string | number): Promise<string> {
    return (this.name = (await this.v("visualizer_preset", { set: String(preset) })).value);
  }
  async nextPreset(): Promise<string> {
    return (this.name = (await this.v("visualizer_preset", { step: "next" })).value);
  }
  async previousPreset(): Promise<string> {
    return (this.name = (await this.v("visualizer_preset", { step: "previous" })).value);
  }
  async stop(): Promise<void> {
    await this.v("visualizer_stop").catch(() => undefined);
    this.connection._visualizerStopped(this);
  }
}

/** One speaker's audio frames. */
export interface Speech {
  userId: string;
  pcm: Buffer;
}

export class VoiceConnection extends EventEmitter {
  status = VoiceConnectionStatus.Ready;
  private constructor(public readonly channel: VoiceChannel, private readonly handle: number) {
    super();
  }
  /** @internal: use `voiceChannel.join()` or `joinVoiceChannel()`. */
  static async join(channel: VoiceChannel): Promise<VoiceConnection> {
    const r = await value(channel.client._native(), "channel_join_voice", { id: channel.id });
    return new VoiceConnection(channel, r.call);
  }
  private get client() {
    return this.channel.client;
  }
  private v(method: string, args: Record<string, unknown> = {}, data?: Buffer) {
    return call(this.client._native(), method, { handle: this.handle, ...args }, data);
  }
  get joinConfig() {
    return { channelId: this.channel.id, guildId: this.channel.guild.id, selfDeaf: false, selfMute: false };
  }

  private bitrateSet = false;
  /** Before the first stereo playback, raise the bitrate to suit music, unless `setBitrate` chose one. */
  private async forMusic(r: AudioResource): Promise<void> {
    if (r.stereo && !this.bitrateSet) await this.setBitrate(MUSIC_BITRATE);
  }

  /**
   * Queue audio. Resolves when it's queued; `await connection.finished()` to wait for playback.
   * `{ visualizer: true }` (or visualizer options) shows a MilkDrop-style visualizer while it plays.
   */
  async play(resource: AudioResource | Buffer | string, options: { visualizer?: boolean | VisualizerOptions } = {}): Promise<void> {
    const r = resource instanceof AudioResource ? resource : createAudioResource(resource);
    if (options.visualizer && !this.visualizer) await this.startVisualizer(options.visualizer === true ? {} : options.visualizer);
    const pcm = await r._pcm(this.client);
    await this.forMusic(r);
    await this.v(r.stereo ? "voice_say_stereo" : "voice_say", {}, pcm);
    this.emit(AudioPlayerStatus.Playing, r);
  }
  /** Play and wait until it has been heard. */
  async playAndWait(resource: AudioResource | Buffer | string): Promise<void> {
    const r = resource instanceof AudioResource ? resource : createAudioResource(resource);
    const pcm = await r._pcm(this.client);
    await this.forMusic(r);
    await this.v(r.stereo ? "voice_say_stereo_and_wait" : "voice_say_and_wait", {}, pcm);
    this.emit(AudioPlayerStatus.Idle, r);
  }
  /** Queue raw stereo PCM (interleaved left/right). */
  async sayStereo(pcm: Buffer): Promise<void> {
    await this.v("voice_say_stereo", {}, pcm);
  }
  /** Set the Opus bitrate in kbit/s (8 to 320). Resolves to the rate set. */
  async setBitrate(kbps: number): Promise<number> {
    this.bitrateSet = true;
    return (await this.v("voice_set_bitrate", { kbps: Math.round(kbps) })).value;
  }
  /** The Opus bitrate in kbit/s. */
  async bitrate(): Promise<number> {
    return (await this.v("voice_bitrate")).value;
  }
  /** Wait for the queue to drain. */
  async finished(): Promise<void> {
    await this.v("voice_finished");
  }
  /** Stop playback and drop the queue. */
  stop(): void {
    void this.v("voice_hush").catch(() => undefined);
  }
  async fetchStatus(): Promise<{ ended: boolean; queued: number; connected: boolean; moved_to: string | null; state: unknown }> {
    return (await this.v("voice_status")).value;
  }
  async setMuted(on = true): Promise<void> {
    await this.v("voice_set_muted", { on });
  }
  async setDeafened(on = true): Promise<void> {
    await this.v("voice_set_deafened", { on });
  }
  /**
   * Play a video as the bot's camera, with its sound. `source` is a file path, a stream URL
   * (`srt://`, `rtmp://`, `rtsp://`, an HLS `.m3u8`), or an X display such as an Xvfb screen (`":99"`).
   */
  async playVideo(source: string, options: VideoOptions = {}): Promise<VideoStream> {
    const r = await this.v("voice_play_video", { source, loop: options.loop ?? false, audio: options.audio });
    return new VideoStream(this, r.value.video);
  }
  /** Like `playVideo`, but as a shared screen: sharper text, fewer frames. Good for a desktop or code. */
  async shareScreen(source: string, options: VideoOptions = {}): Promise<VideoStream> {
    const r = await this.v("voice_play_video", { source, screen: true, loop: options.loop ?? false, audio: options.audio });
    return new VideoStream(this, r.value.video);
  }
  /** A camera you draw yourself (an avatar, a game, a renderer): `camera.push(rgba)` for each picture. Width and height must be even. */
  async startCamera(width: number, height: number, options: { screen?: boolean } = {}): Promise<Camera> {
    const r = await this.v("voice_start_camera", { width, height, screen: options.screen ?? false });
    return new Camera(this, r.value.video, width, height);
  }

  private visualizer: Visualizer | null = null;
  /**
   * Show a MilkDrop-style visualizer as the bot's camera. From then on, whatever the connection plays
   * (`play`, `sayStereo`, ...) drives it, in time with what listeners hear.
   */
  async startVisualizer(options: VisualizerOptions = {}): Promise<Visualizer> {
    const r = await this.v("voice_start_visualizer", { width: options.width, height: options.height, preset: options.preset === undefined ? undefined : String(options.preset), screen: options.screen });
    return (this.visualizer = new Visualizer(this, this.handle, r.value.preset));
  }
  /** The running visualizer, if any. */
  get currentVisualizer(): Visualizer | null {
    return this.visualizer;
  }
  /** @internal */
  _visualizerStopped(v: Visualizer): void {
    if (this.visualizer === v) this.visualizer = null;
  }

  /** Hear the call: yields each speaker's PCM as it arrives. */
  async *listen(): AsyncGenerator<Speech> {
    for (;;) {
      const r = await this.v("voice_listen");
      if (!r.value) return;
      yield { userId: r.value.npub, pcm: r.bytes ?? Buffer.alloc(0) };
    }
  }
  async disconnect(): Promise<void> {
    await this.v("voice_leave").catch(() => undefined);
    this.status = VoiceConnectionStatus.Disconnected;
    this.emit(VoiceConnectionStatus.Disconnected);
  }
  destroy(): void {
    void this.disconnect().then(() => {
      this.status = VoiceConnectionStatus.Destroyed;
      this.emit(VoiceConnectionStatus.Destroyed);
    });
  }
}

/** `@discordjs/voice`'s entry point. `adapterCreator` and `guildId` are accepted and ignored. */
export async function joinVoiceChannel(options: { channel?: VoiceChannel; channelId?: string; guildId?: string; client?: Client; [k: string]: unknown }): Promise<VoiceConnection> {
  let ch = options.channel;
  if (!ch && options.client && options.channelId) ch = options.client.channels.resolve(options.channelId) as VoiceChannel;
  if (!ch) throw new TypeError("joinVoiceChannel needs { channel } (or { client, channelId })");
  return VoiceConnection.join(ch);
}

/** A sine tone as PCM. */
export async function tone(client: Client, hz: number, ms: number): Promise<Buffer> {
  return (await call(client._native(), "voice_tone", { hz, ms })).bytes ?? Buffer.alloc(0);
}
/** Loudness of a PCM buffer, 0–1. */
export async function level(client: Client, pcm: Buffer): Promise<number> {
  return (await call(client._native(), "voice_level", {}, pcm)).value;
}

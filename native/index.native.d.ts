
/**
 * Which binding artifact the generated loader actually loaded: `'native'` for
 * a native addon, otherwise the `platformArchABI` of the WASI flavor. Every
 * flavor napi-rs can build is listed, because `NAPI_RS_NATIVE_LIBRARY_PATH`
 * can point the loader at a WASI artifact this package does not build itself.
 */
export declare const __napiBindingTarget: 'native' | 'wasm32-wasi' | 'wasm32-wasip1'

export declare class NativeBot {
  /**
   * Build (log in) a bot. Options mirror `VectorBotBuilder`: `nsec`, `mnemonic`, `password`, `data_dir`,
   * `invite_policy` ("manual" | "public"), `whitelist`, `catch_up` ("inline" | "external"), `clearnet`,
   * `tor`, `tor_bridges`, `i2p`, `i2p_sam_port`, `xdc_download_limit`.
   */
  static build(options: any): Promise<NativeBot>
  get npub(): string
  /** Start the SDK listener; resolves when the bot disconnects. Events go to `nextEvent()`. */
  start(): Promise<void>
  /** The next inbound event, or `null` once the queue is closed. */
  nextEvent(): Promise<any | null>
  /** Stop the listener started by `start()` (without logging out). */
  stop(): void
  /** Stop listening, disconnect from relays and close the database. */
  logout(): Promise<void>
  /**
   * Register a native slash command. `args`: `[{name, type, description, required, choices}]` with type
   * `string|int|number|flag|user|choice`. Invocations arrive as `{type: "command", ...}` events.
   */
  registerCommand(name: string, description: string, args: any): void
  /**
   * Register a Mini App handler. Sessions arrive as `{type: "xdc_session", handler, app, session}` where
   * `session` is a handle for the `xdc_*` calls.
   */
  registerXdc(options: any): number
  /** Run one SDK operation. See `src/native.ts` for the typed list of methods. */
  call(method: string, args?: any | undefined | null, data?: Buffer | undefined | null): Promise<CallResult>
}

/** Let Mini App sessions join even over Tor/I2P (peers can see the bot's IP). */
export declare function allowOutsideTransport(on: boolean): void

/** What a call returns: a JSON value, plus bytes for binary results. */
export interface CallResult {
  value: any
  bytes?: Buffer
}

/** Which optional features this build has. */
export declare function features(): Array<string>

/** Mint a fresh `nsec1…` secret key. */
export declare function generateNsec(): string

export declare function sdkVersion(): string

import { Loader, type LoadingManager } from "three";

/**
 * Lightweight DRACOLoader shim used when avatars load standard uncompressed .glb
 * files (dracoEnabled: false). Prevents Vite from statically bundling ~1.31 MB
 * of unused draco_decoder.js / .wasm / wrapper assets into dist/assets/.
 */
export class DRACOLoader extends Loader {
  private decoderPath = "https://www.gstatic.com/draco/v1/decoders/";

  constructor(manager?: LoadingManager) {
    super(manager);
  }

  public setDecoderPath(path: string): this {
    this.decoderPath = path;
    return this;
  }

  public setDecoderConfig(_config: Record<string, unknown>): this {
    return this;
  }

  public setWorkerLimit(_workerLimit: number): this {
    return this;
  }

  public preload(): this {
    return this;
  }

  public decodeDracoFile(
    _buffer: ArrayBuffer,
    _callback: (geometry: unknown) => void
  ): void {
    throw new Error(
      `Draco mesh compression is disabled in lightweight mode (decoderPath: ${this.decoderPath}). Re-export the .glb without Draco compression.`
    );
  }

  public dispose(): this {
    return this;
  }
}

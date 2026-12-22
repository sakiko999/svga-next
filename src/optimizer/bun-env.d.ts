/**
 * Minimal ambient declarations for Bun runtime APIs used by the optimizer.
 * Keeps typecheck clean without adding @types/bun or @types/node.
 */

declare global {
  interface BunFileLike {
    arrayBuffer(): Promise<ArrayBuffer>
  }

  interface CryptoHasherLike {
    update(data: Uint8Array): CryptoHasherLike
    digest(encoding: 'hex'): string
  }

  const Bun: {
    inflateSync(data: Uint8Array, options?: { windowBits?: number }): Uint8Array
    deflateSync(data: Uint8Array, options?: { level?: number }): Uint8Array
    CryptoHasher: new (algorithm: 'sha1') => CryptoHasherLike
    file(path: string): BunFileLike
    write(path: string, data: Uint8Array): Promise<number>
  }
}

export {}

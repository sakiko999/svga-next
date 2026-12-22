/**
 * IndexedDB cache for raw .svga binary payloads (ArrayBuffer).
 * Storing compressed bytes keeps entries small, Structured-Clone safe, and
 * decoupled from internal engine schema changes across releases.
 */

import { CacheOptions } from './types'

export class SvgaCache {
  private readonly name: string
  private readonly storeName: string
  private dbPromise: Promise<IDBDatabase> | null = null
  private dbInstance: IDBDatabase | null = null

  static isSupported(): boolean {
    return typeof indexedDB !== 'undefined'
  }

  constructor(options?: CacheOptions) {
    this.name = options?.name ?? 'svga-next'
    this.storeName = options?.storeName ?? 'svga_assets'
  }

  get(key: string): Promise<ArrayBuffer | undefined> {
    return this.tx('readonly', (store) => store.get(key))
  }

  set(key: string, data: ArrayBuffer): Promise<void> {
    return this.tx('readwrite', (store) => store.put(data, key), true)
  }

  delete(key: string): Promise<void> {
    return this.tx('readwrite', (store) => store.delete(key), true)
  }

  clear(): Promise<void> {
    return this.tx('readwrite', (store) => store.clear(), true)
  }

  close(): void {
    this.dbInstance?.close()
    this.dbInstance = null
    this.dbPromise = null
  }

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (!SvgaCache.isSupported()) {
        this.dbPromise = null
        reject(new Error('[svga-next.SvgaCache] IndexedDB is not supported'))
        return
      }
      const req = indexedDB.open(this.name, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName)
        }
      }
      req.onsuccess = () => {
        this.dbInstance = req.result
        resolve(req.result)
      }
      req.onerror = () => {
        this.dbPromise = null
        reject(
          req.error ??
            new Error('[svga-next.SvgaCache] Failed to open IndexedDB'),
        )
      }
    })
    return this.dbPromise
  }

  private tx<T>(
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest,
    voidResult = false,
  ): Promise<T> {
    return this.open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const transaction = db.transaction([this.storeName], mode)
          const req = op(transaction.objectStore(this.storeName))
          transaction.onerror = () => reject(transaction.error)
          transaction.onabort = () => reject(transaction.error)
          if (voidResult) {
            transaction.oncomplete = () => resolve(undefined as T)
          } else {
            req.onsuccess = () => resolve(req.result as T)
          }
        }),
    )
  }
}

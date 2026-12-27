import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { UniverseStationId } from './FlightUniverseTimeline'

export const INITIAL_PRELOAD_TARGET_RATIO = 0.25

export interface UniverseManifestEntry {
  bytes: number
  essential?: boolean
}

/**
 * Byte-weighted asset manifest matching actual disk sizes in /public/assets/.
 * Essential assets sum to ~30% (> 25% initial entry threshold) so the Phoenix,
 * particle opening, Home origin, and immediate Gateway approach are ready
 * before the loading screen dismisses.
 */
export const UNIVERSE_ASSET_MANIFEST: Record<string, UniverseManifestEntry> = {
  // Core Phoenix character
  '/assets/phoenix/phoenix_v2.glb': { bytes: 504400, essential: true },

  // Priority 0: 2D skies, mountains, mist & volcanic ground
  '/assets/universe/2d/sky_cosmos_ridge.webp': { bytes: 224552, essential: true },
  '/assets/universe/2d/layer_tripura_mountains.webp': { bytes: 29826, essential: true },
  '/assets/universe/2d/layer_amber_mist.webp': { bytes: 171846, essential: true },
  '/assets/world/2.5d/ash_ground.webp': { bytes: 433588, essential: true },

  // Priority 0: Home origin + immediate Gateway of Culture & passage silhouettes
  '/assets/universe/blender/moksha_basalt_pedestal.glb': { bytes: 54872, essential: true },
  '/assets/universe/blender/moksha_gateway_banner_frame.glb': { bytes: 71224, essential: true },
  '/assets/universe/sourced/ph_cliff_rock.glb': { bytes: 240092, essential: true },
  '/assets/universe/sourced/ph_boulder.glb': { bytes: 121108, essential: true },
  '/assets/universe/sourced/ph_wooden_lantern.glb': { bytes: 305724, essential: true },
  '/assets/universe/sourced/ph_lion_guardian.glb': { bytes: 299116, essential: true },

  // Background ~70%: distant 2D horizons & remaining station environments
  '/assets/universe/2d/sky_twilight_silhouettes.webp': { bytes: 102658 },
  '/assets/universe/2d/sky_golden_horizon.webp': { bytes: 21510 },
  '/assets/universe/2d/layer_festival_silhouette.webp': { bytes: 259050 },
  '/assets/universe/blender/moksha_festival_stage.glb': { bytes: 126572 },
  '/assets/universe/blender/moksha_artist_monolith.glb': { bytes: 72988 },
  '/assets/universe/blender/moksha_archive_stele.glb': { bytes: 94836 },
  '/assets/universe/blender/moksha_gallery_pavilion.glb': { bytes: 141972 },
  '/assets/universe/blender/moksha_sanctuary_pavilion.glb': { bytes: 245328 },
  '/assets/universe/blender/moksha_horizon_arch.glb': { bytes: 62812 },
  '/assets/universe/blender/moksha_passage_arch.glb': { bytes: 256396 },
  '/assets/universe/sourced/ph_fort_kit.glb': { bytes: 805832 },
  '/assets/universe/sourced/ph_iron_gate.glb': { bytes: 1017920 },
  '/assets/universe/sourced/ph_stone_fire_pit.glb': { bytes: 216320 },
  '/assets/universe/sourced/ph_monument_statue.glb': { bytes: 550768 },
  '/assets/universe/sourced/ph_marble_bust.glb': { bytes: 214344 },
  '/assets/universe/sourced/ph_brass_candelabra.glb': { bytes: 350900 },
  '/assets/universe/sourced/ph_horse_statue.glb': { bytes: 459180 },
  '/assets/universe/sourced/ph_brass_diya.glb': { bytes: 363496 },
}

export interface StationDiagnostics {
  required: number
  loaded: number
  failed: number
  ready: boolean
}

export const STATION_ASSET_MANIFEST: Record<UniverseStationId, readonly string[]> = {
  home: [
    '/assets/universe/2d/sky_cosmos_ridge.webp',
    '/assets/universe/2d/layer_tripura_mountains.webp',
    '/assets/universe/2d/layer_amber_mist.webp',
    '/assets/world/2.5d/ash_ground.webp',
    '/assets/universe/sourced/ph_cliff_rock.glb',
    '/assets/universe/sourced/ph_boulder.glb',
    '/assets/universe/sourced/ph_wooden_lantern.glb',
    '/assets/universe/sourced/ph_lion_guardian.glb',
    '/assets/universe/blender/moksha_basalt_pedestal.glb',
    '/assets/universe/blender/moksha_gateway_banner_frame.glb',
  ],
  about: [
    '/assets/universe/sourced/ph_fort_kit.glb',
    '/assets/universe/sourced/ph_lion_guardian.glb',
    '/assets/universe/sourced/ph_wooden_lantern.glb',
    '/assets/universe/sourced/ph_cliff_rock.glb',
    '/assets/universe/sourced/ph_iron_gate.glb',
    '/assets/universe/blender/moksha_basalt_pedestal.glb',
    '/assets/universe/blender/moksha_gateway_banner_frame.glb',
  ],
  events: [
    '/assets/universe/blender/moksha_festival_stage.glb',
    '/assets/universe/sourced/ph_stone_fire_pit.glb',
    '/assets/universe/sourced/ph_cliff_rock.glb',
  ],
  artists: [
    '/assets/universe/blender/moksha_artist_monolith.glb',
    '/assets/universe/sourced/ph_monument_statue.glb',
    '/assets/universe/sourced/ph_marble_bust.glb',
  ],
  legacy: [
    '/assets/universe/blender/moksha_archive_stele.glb',
    '/assets/universe/sourced/ph_brass_candelabra.glb',
    '/assets/universe/sourced/ph_fort_kit.glb',
    '/assets/universe/sourced/ph_lion_guardian.glb',
    '/assets/universe/sourced/ph_horse_statue.glb',
    '/assets/universe/blender/moksha_basalt_pedestal.glb',
  ],
  gallery: [
    '/assets/universe/blender/moksha_gallery_pavilion.glb',
    '/assets/universe/sourced/ph_marble_bust.glb',
    '/assets/universe/sourced/ph_boulder.glb',
    '/assets/universe/blender/moksha_basalt_pedestal.glb',
  ],
  visit: [
    '/assets/universe/blender/moksha_sanctuary_pavilion.glb',
    '/assets/universe/blender/moksha_horizon_arch.glb',
    '/assets/universe/sourced/ph_wooden_lantern.glb',
  ],
  closing: [
    '/assets/universe/blender/moksha_horizon_arch.glb',
  ],
}

export interface UniverseAssetProgress {
  loadedBytes: number
  totalBytes: number
  /** Byte-weighted percentage 0..100 of the full universe asset library */
  universePercent: number
  /** Byte-weighted percentage 0..100 toward the 25% initial entry threshold */
  entryPercent: number
  essentialReady: boolean
  failedEssential: string[]
}

export interface StationLoadState {
  essentialReady: boolean
  loading: boolean
  failed: boolean
}

interface QueuedTask<T> {
  key: string
  priority: number
  run: () => Promise<T>
  resolve: (value: T) => void
}

/**
 * Controlled asynchronous asset manager for the MOKSHA X 3D Flight Universe.
 * - Deduplicates all GLB, Texture, and Image downloads via shared promise caches.
 * - Enforces bounded concurrency so the WebGL render loop never stalls.
 * - Supports priority boosting for upcoming stations (both forward & reverse flight).
 * - Never evicts already-loaded stations so reverse scrolling is instantaneous.
 */
export class UniverseAssetManager {
  private readonly gltfLoader = new GLTFLoader()
  private readonly textureLoader = new THREE.TextureLoader()

  private readonly gltfPromises = new Map<string, Promise<THREE.Group | null>>()
  private readonly texturePromises = new Map<string, Promise<THREE.Texture | null>>()
  private readonly imagePromises = new Map<string, Promise<HTMLImageElement | null>>()

  private readonly createdTextures = new Set<THREE.Texture>()
  private readonly loadedModels = new Set<THREE.Group>()
  private readonly loadedUrls = new Set<string>()
  private readonly failedUrls = new Set<string>()
  private readonly progressListeners = new Set<(progress: UniverseAssetProgress) => void>()
  private readonly totalManifestBytes: number
  private readonly essentialUrls: string[]

  private readonly queue: Array<QueuedTask<unknown>> = []
  private activeCount = 0
  private readonly maxConcurrency: number
  private readonly pendingGpuUploads: Array<{ renderer: THREE.WebGLRenderer; tex: THREE.Texture }> = []
  private gpuUploadRaf = 0
  private disposed = false

  constructor(maxConcurrency = 4) {
    this.maxConcurrency = Math.max(1, maxConcurrency)
    let total = 0
    const essentials: string[] = []
    for (const [url, meta] of Object.entries(UNIVERSE_ASSET_MANIFEST)) {
      total += meta.bytes
      if (meta.essential) essentials.push(url)
    }
    this.totalManifestBytes = Math.max(1, total)
    this.essentialUrls = essentials
  }

  public recordExternalAsset(url: string, ok: boolean): void {
    if (ok) {
      this.loadedUrls.add(url)
      this.failedUrls.delete(url)
    } else if (!this.loadedUrls.has(url)) {
      this.failedUrls.add(url)
    }
    this.emitProgress()
  }

  public getProgress(): UniverseAssetProgress {
    let loadedBytes = 0
    for (const url of this.loadedUrls) {
      const entry = UNIVERSE_ASSET_MANIFEST[url]
      if (entry) loadedBytes += entry.bytes
    }
    const universePercent = Math.min(100, Math.round((loadedBytes / this.totalManifestBytes) * 100))
    const targetBytes = this.totalManifestBytes * INITIAL_PRELOAD_TARGET_RATIO
    const entryPercent = Math.min(100, Math.round((loadedBytes / Math.max(1, targetBytes)) * 100))
    const failedEssential = this.essentialUrls.filter((u) => this.failedUrls.has(u))
    const essentialReady = loadedBytes >= targetBytes && failedEssential.length === 0
    return {
      loadedBytes,
      totalBytes: this.totalManifestBytes,
      universePercent,
      entryPercent,
      essentialReady,
      failedEssential,
    }
  }

  public subscribeProgress(listener: (progress: UniverseAssetProgress) => void): () => void {
    this.progressListeners.add(listener)
    listener(this.getProgress())
    return () => {
      this.progressListeners.delete(listener)
    }
  }

  private emitProgress(): void {
    if (this.progressListeners.size === 0) return
    const snapshot = this.getProgress()
    for (const cb of this.progressListeners) {
      cb(snapshot)
    }
  }

  private markLoaded(url: string): void {
    this.loadedUrls.add(url)
    this.failedUrls.delete(url)
    this.emitProgress()
  }

  private markFailed(url: string): void {
    if (!this.loadedUrls.has(url)) {
      this.failedUrls.add(url)
      this.emitProgress()
    }
  }

  private isEssential(url: string): boolean {
    return Boolean(UNIVERSE_ASSET_MANIFEST[url]?.essential)
  }

  public getStationStatus(stationId: UniverseStationId): StationDiagnostics {
    const requiredUrls = STATION_ASSET_MANIFEST[stationId] ?? []
    let loaded = 0
    let failed = 0
    for (const url of requiredUrls) {
      if (this.loadedUrls.has(url)) loaded++
      else if (this.failedUrls.has(url)) failed++
    }
    return {
      required: requiredUrls.length,
      loaded,
      failed,
      ready: requiredUrls.length === 0 || loaded + failed >= requiredUrls.length,
    }
  }

  public boostStation(stationId: UniverseStationId, priority: number): void {
    const requiredUrls = STATION_ASSET_MANIFEST[stationId]
    if (!requiredUrls) return
    let changed = false
    for (const item of this.queue) {
      if (requiredUrls.some((url) => item.key.includes(url)) && priority < item.priority) {
        item.priority = priority
        changed = true
      }
    }
    if (changed) this.sortQueue()
  }

  private enqueue<T>(key: string, priority: number, run: () => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.resolve(null as unknown as T)
    return new Promise<T>((resolve) => {
      const existing = this.queue.find((item) => item.key === key)
      if (existing) {
        if (priority < existing.priority) {
          existing.priority = priority
          this.sortQueue()
        }
        const prevResolve = existing.resolve as (v: T) => void
        existing.resolve = ((val: unknown) => {
          prevResolve(val as T)
          resolve(val as T)
        }) as (v: unknown) => void
        return
      }
      this.queue.push({
        key,
        priority,
        run,
        resolve: resolve as (v: unknown) => void,
      })
      this.sortQueue()
      this.pump()
    })
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => a.priority - b.priority)
  }

  private pump(): void {
    if (this.disposed) return
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()
      if (!task) break
      this.activeCount++
      task
        .run()
        .then((res) => task.resolve(res))
        .catch(() => task.resolve(null))
        .finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1)
          this.pump()
        })
    }
  }

  public boostKey(key: string, priority: number): void {
    const item = this.queue.find((q) => q.key === key)
    if (item && priority < item.priority) {
      item.priority = priority
      this.sortQueue()
    }
  }

  public loadTexture(
    url: string,
    options?: {
      priority?: number
      repeatX?: number
      colorSpace?: THREE.ColorSpace
      renderer?: THREE.WebGLRenderer | null
    }
  ): Promise<THREE.Texture | null> {
    const repeatX = options?.repeatX ?? 1
    const colorSpace = options?.colorSpace ?? THREE.SRGBColorSpace
    const cacheKey = `tex:${url}|rx:${repeatX}|cs:${colorSpace}`
    const existing = this.texturePromises.get(cacheKey)
    if (existing) {
      this.boostKey(cacheKey, options?.priority ?? 5)
      return existing
    }

    const promise = this.enqueue<THREE.Texture | null>(
      cacheKey,
      options?.priority ?? 5,
      () =>
        new Promise((resolve) => {
          if (this.disposed) {
            resolve(null)
            return
          }
          const attempt = (retriesLeft: number) => {
            this.textureLoader.load(
              url,
              (tex) => {
                if (this.disposed) {
                  tex.dispose()
                  resolve(null)
                  return
                }
                tex.colorSpace = colorSpace
                tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
                tex.wrapT = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
                if (repeatX > 1) tex.repeat.set(repeatX, 1)
                tex.anisotropy = 4
                tex.needsUpdate = true
                this.createdTextures.add(tex)

                const img = tex.image as HTMLImageElement | ImageBitmap | undefined
                if (img && 'decode' in img && typeof img.decode === 'function') {
                  img
                    .decode()
                    .catch(() => {})
                    .finally(() => {
                      if (!this.disposed && options?.renderer) {
                        try {
                          options.renderer.initTexture(tex)
                        } catch {
                          // Ignore non-fatal pre-init errors
                        }
                      }
                      if (!this.disposed) this.markLoaded(url)
                      resolve(this.disposed ? null : tex)
                    })
                } else {
                  if (options?.renderer) {
                    try {
                      options.renderer.initTexture(tex)
                    } catch {
                      // Ignore non-fatal pre-init errors
                    }
                  }
                  this.markLoaded(url)
                  resolve(tex)
                }
              },
              undefined,
              (err) => {
                if (retriesLeft > 0 && !this.disposed) {
                  window.setTimeout(() => attempt(retriesLeft - 1), 350)
                  return
                }
                console.warn(`[UniverseAssetManager] Texture load failed (${url}):`, err)
                this.markFailed(url)
                resolve(null)
              }
            )
          }
          attempt(this.isEssential(url) ? 1 : 0)
        })
    )

    this.texturePromises.set(cacheKey, promise)
    return promise
  }

  public loadGltf(url: string, priority = 5): Promise<THREE.Group | null> {
    const cacheKey = `glb:${url}`
    const existing = this.gltfPromises.get(cacheKey)
    if (existing) {
      this.boostKey(cacheKey, priority)
      return existing.then((root) => (root && !this.disposed ? root.clone() : null))
    }

    const promise = this.enqueue<THREE.Group | null>(
      cacheKey,
      priority,
      () =>
        new Promise((resolve) => {
          if (this.disposed) {
            resolve(null)
            return
          }
          const attempt = (retriesLeft: number) => {
            this.gltfLoader.load(
              url,
              (gltf) => {
                if (this.disposed) {
                  resolve(null)
                  return
                }
                const root = gltf.scene
                root.traverse((obj) => {
                  if ((obj as THREE.Mesh).isMesh) {
                    const m = obj as THREE.Mesh
                    m.frustumCulled = !(obj as THREE.SkinnedMesh).isSkinnedMesh
                  }
                })
                this.loadedModels.add(root)
                this.markLoaded(url)
                resolve(root)
              },
              undefined,
              (err) => {
                if (retriesLeft > 0 && !this.disposed) {
                  window.setTimeout(() => attempt(retriesLeft - 1), 350)
                  return
                }
                console.warn(`[UniverseAssetManager] GLB load failed (${url}):`, err)
                this.markFailed(url)
                resolve(null)
              }
            )
          }
          attempt(this.isEssential(url) ? 1 : 0)
        })
    )

    this.gltfPromises.set(cacheKey, promise)
    return promise.then((root) => (root && !this.disposed ? root.clone() : null))
  }

  public loadHtmlImage(url: string, priority = 6): Promise<HTMLImageElement | null> {
    const cacheKey = `img:${url}`
    const existing = this.imagePromises.get(cacheKey)
    if (existing) {
      this.boostKey(cacheKey, priority)
      return existing
    }

    const promise = this.enqueue<HTMLImageElement | null>(
      cacheKey,
      priority,
      () =>
        new Promise((resolve) => {
          if (this.disposed) {
            resolve(null)
            return
          }
          const img = new Image()
          img.crossOrigin = 'anonymous'
          img.onload = () => {
            if (this.disposed) {
              resolve(null)
              return
            }
            if (typeof img.decode === 'function') {
              img
                .decode()
                .catch(() => {})
                .finally(() => {
                  if (!this.disposed) this.markLoaded(url)
                  resolve(this.disposed ? null : img)
                })
            } else {
              this.markLoaded(url)
              resolve(img)
            }
          }
          img.onerror = () => {
            this.markFailed(url)
            resolve(null)
          }
          img.src = url
        })
    )

    this.imagePromises.set(cacheKey, promise)
    return promise
  }

  public preinitTexture(renderer: THREE.WebGLRenderer | null | undefined, tex: THREE.Texture): void {
    if (this.disposed || !renderer) return
    this.pendingGpuUploads.push({ renderer, tex })
    if (this.gpuUploadRaf === 0 && typeof window !== 'undefined' && window.requestAnimationFrame) {
      const drain = () => {
        this.gpuUploadRaf = 0
        if (this.disposed) {
          this.pendingGpuUploads.length = 0
          return
        }
        const next = this.pendingGpuUploads.shift()
        if (next) {
          try {
            next.renderer.initTexture(next.tex)
          } catch {
            // Ignore non-fatal GPU pre-upload errors
          }
        }
        if (this.pendingGpuUploads.length > 0) {
          this.gpuUploadRaf = window.requestAnimationFrame(drain)
        }
      }
      this.gpuUploadRaf = window.requestAnimationFrame(drain)
    }
  }

  public dispose(): void {
    this.disposed = true
    if (this.gpuUploadRaf !== 0 && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.gpuUploadRaf)
      this.gpuUploadRaf = 0
    }
    this.pendingGpuUploads.length = 0
    while (this.queue.length > 0) {
      const task = this.queue.shift()
      task?.resolve(null)
    }
    for (const tex of this.createdTextures) {
      tex.dispose()
    }
    this.createdTextures.clear()

    const seenGeos = new Set<THREE.BufferGeometry>()
    const seenMats = new Set<THREE.Material>()
    for (const root of this.loadedModels) {
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh
          if (m.geometry && !seenGeos.has(m.geometry)) {
            seenGeos.add(m.geometry)
            m.geometry.dispose()
          }
          const mats = Array.isArray(m.material) ? m.material : [m.material]
          for (const mat of mats) {
            if (!mat || seenMats.has(mat)) continue
            seenMats.add(mat)
            const std = mat as THREE.MeshStandardMaterial
            for (const t of [
              std.map,
              std.emissiveMap,
              std.normalMap,
              std.roughnessMap,
              std.metalnessMap,
              std.aoMap,
            ]) {
              if (t) t.dispose()
            }
            mat.dispose()
          }
        }
      })
    }
    this.loadedModels.clear()
    this.gltfPromises.clear()
    this.texturePromises.clear()
    this.imagePromises.clear()
  }
}

export const STATION_ORDER: readonly UniverseStationId[] = [
  'home',
  'about',
  'events',
  'artists',
  'legacy',
  'gallery',
  'visit',
  'closing',
]

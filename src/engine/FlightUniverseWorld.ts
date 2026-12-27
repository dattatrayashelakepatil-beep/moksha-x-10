import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { QualityTier, ViewportTier } from './types'
import {
  getUniverseSplinePoint,
  getUniverseSplineTangent,
  UNIVERSE_STATIONS,
  type UniverseEnvWeights,
  type UniverseStationId,
} from './FlightUniverseTimeline'
import {
  STATION_ORDER,
  UniverseAssetManager,
  type UniverseAssetProgress,
} from './UniverseAssetManager'
import { HISTORICAL_ARTISTS, type PortraitTreatment } from '../config/historicalArtistsData'
import { GALLERY_PHOTOS } from '../config/galleryData'

function createRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const SPLINE_DUST_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute float aSeed;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uIntensity;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec3 pos = position;
    pos.y += sin(uTime * 0.55 + aSeed * 20.0) * 0.16;
    pos.x += cos(uTime * 0.42 + aSeed * 15.0) * 0.12;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float dist = -mv.z;
    float distFade = smoothstep(2.5, 8.0, dist) * (1.0 - smoothstep(52.0, 96.0, dist));
    vAlpha = distFade * (0.28 + 0.36 * sin(uTime * 1.1 + aSeed * 24.0)) * uIntensity;
    vSeed = aSeed;

    gl_PointSize = clamp(aSize * uPixelRatio * (16.0 / max(dist, 1.0)), 1.4, 11.0);
  }
`

const SPLINE_DUST_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying float vSeed;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.08, d);
    vec3 col = mix(vec3(0.85, 0.42, 0.12), vec3(1.0, 0.82, 0.48), vSeed);
    gl_FragColor = vec4(col, soft * vAlpha);
  }
`

const TERRAIN_VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vViewDist;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mv = viewMatrix * wp;
    vViewDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`

const TERRAIN_FRAGMENT = /* glsl */ `
  uniform sampler2D uGroundTex;
  uniform float uHasGroundTex;
  uniform float uDawnBlend;

  varying vec3 vWorldPos;
  varying vec2 vUv;
  varying float vViewDist;

  void main() {
    vec2 tileUv = vWorldPos.xz * 0.055;
    // Procedural strata micro-variation so ground has physical relief even without a texture
    float rockStrata = 0.85 + 0.15 * sin(vWorldPos.x * 0.23 + cos(vWorldPos.z * 0.14) * 1.7)
                        * cos(vWorldPos.z * 0.19 - sin(vWorldPos.x * 0.11) * 1.4);
    vec3 rock = vec3(0.056, 0.040, 0.028) * rockStrata;
    if (uHasGroundTex > 0.5) {
      vec3 texCol = texture2D(uGroundTex, tileUv).rgb;
      // Calibrated volcanic obsidian/charcoal stone response so monuments read grounded
      vec3 linTex = pow(max(texCol, vec3(0.001)), vec3(2.2));
      rock = linTex * vec3(0.75, 0.56, 0.42) + vec3(0.042, 0.031, 0.024) * rockStrata;
    }

    // Ceremonial volcanic basalt promenade: subtle carved slab joints + gilded bronze border inlay
    float onPromenade = 1.0 - smoothstep(10.0, 12.2, abs(vWorldPos.x));
    float seamX = 1.0 - smoothstep(0.0, 0.09, abs(fract(vWorldPos.x * 0.28 + 0.5) - 0.5));
    float seamZ = 1.0 - smoothstep(0.0, 0.09, abs(fract(vWorldPos.z * 0.20 + 0.5) - 0.5));
    float slabMortar = max(seamX, seamZ) * onPromenade;
    rock *= (1.0 - slabMortar * 0.34);

    float inlayMask = (1.0 - smoothstep(0.03, 0.14, abs(abs(vWorldPos.x) - 8.5))) *
                      (1.0 - smoothstep(12.0, 75.0, vViewDist));
    float uplightPool = (0.5 + 0.5 * cos(vWorldPos.z * 0.085)) * exp(-abs(vWorldPos.x - 0.0) * 0.068) * 0.055;
    float centerGlow = exp(-abs(vWorldPos.x) * 0.050) * 0.082;
    float edgeSheen = smoothstep(4.0, 18.0, abs(vWorldPos.x)) * (1.0 - smoothstep(18.0, 42.0, abs(vWorldPos.x))) * 0.028;
    vec3 col = rock
             + vec3(0.42, 0.20, 0.072) * (centerGlow + edgeSheen + uplightPool + uDawnBlend * 0.048)
             + vec3(0.68, 0.46, 0.18) * (inlayMask * 0.28);

    // Distance fog dissolves floor smoothly into obsidian-amber horizon mist matching 2D mountain rings
    float fog = smoothstep(28.0, 102.0, vViewDist);
    vec3 horizonFog = mix(vec3(0.055, 0.032, 0.018), vec3(0.14, 0.075, 0.032), uDawnBlend);
    col = mix(col, horizonFog, fog);

    float alpha = 1.0 - smoothstep(92.0, 148.0, vViewDist);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

const PASSAGE_VEIL_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const PASSAGE_VEIL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;

  varying vec2 vUv;

  void main() {
    // Elliptical radial vignette fades all 4 plane edges to zero — zero visible sky rectangles
    vec2 p = (vUv - 0.5) * vec2(1.0, 1.15);
    float radial = smoothstep(0.50, 0.08, length(p));
    float vertical = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
    float drift = 0.78 + 0.22 * sin(vUv.x * 9.0 + uTime * 0.24) * cos(vUv.y * 6.0 - uTime * 0.18);
    float alpha = radial * vertical * drift * uOpacity;
    if (alpha < 0.004) discard;
    // Warm amber inner core fading into deep obsidian mist at outer rim
    vec3 coreTint = mix(uColor, uColor * vec3(1.55, 1.25, 0.92), radial * 0.45);
    gl_FragColor = vec4(coreTint, alpha);
  }
`

function fitTextFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  baseSize: number,
  fontFamily: string,
  maxWidth: number
): number {
  let size = baseSize
  while (size > 14) {
    ctx.font = `600 ${size}px ${fontFamily}`
    if (ctx.measureText(text).width <= maxWidth) break
    size = Math.round(size * 0.9)
  }
  return size
}

/**
 * Generates a high-DPI world-locked architectural signage texture (obsidian & gold)
 * designed to mount permanently onto 3D monuments — never floating or billboarding.
 */
function createArchitecturalBannerTexture(params: {
  kicker: string
  title: string
  subtitle?: string
  accent?: string
  width?: number
  height?: number
}): THREE.CanvasTexture {
  const w = params.width ?? 1536
  const h = params.height ?? 448
  const isPortrait = h > w
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) {
    // Matte obsidian backdrop with subtle museum spotlight bloom behind headline
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#0D0906')
    grad.addColorStop(0.5, '#170F09')
    grad.addColorStop(1, '#080503')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    const spot = ctx.createRadialGradient(w * 0.5, h * 0.5, h * 0.08, w * 0.5, h * 0.5, w * 0.48)
    spot.addColorStop(0, 'rgba(217, 130, 48, 0.16)')
    spot.addColorStop(1, 'rgba(8, 5, 3, 0.0)')
    ctx.fillStyle = spot
    ctx.fillRect(0, 0, w, h)

    // Delicate architectural double hairline border (replaces chunky box brackets)
    const pad = Math.round(Math.min(w, h) * 0.05)
    const innerPad = pad + Math.round(Math.min(w, h) * 0.026)
    ctx.strokeStyle = 'rgba(232, 201, 141, 0.65)'
    ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.008))
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2)

    ctx.strokeStyle = 'rgba(169, 135, 67, 0.28)'
    ctx.lineWidth = Math.max(1, Math.round(Math.min(w, h) * 0.004))
    ctx.strokeRect(innerPad, innerPad, w - innerPad * 2, h - innerPad * 2)

    // Refined golden diamond ornament separating kicker & title
    const ornY = Math.round(isPortrait ? h * 0.30 : h * 0.34)
    const ornW = Math.round(w * 0.06)
    const dSize = Math.max(4, Math.round(Math.min(w, h) * 0.015))
    ctx.strokeStyle = 'rgba(255, 193, 90, 0.52)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(w * 0.5 - ornW, ornY)
    ctx.lineTo(w * 0.5 - dSize * 2, ornY)
    ctx.moveTo(w * 0.5 + dSize * 2, ornY)
    ctx.lineTo(w * 0.5 + ornW, ornY)
    ctx.stroke()
    ctx.fillStyle = params.accent ?? '#FFC15A'
    ctx.beginPath()
    ctx.moveTo(w * 0.5, ornY - dSize)
    ctx.lineTo(w * 0.5 + dSize, ornY)
    ctx.lineTo(w * 0.5, ornY + dSize)
    ctx.lineTo(w * 0.5 - dSize, ornY)
    ctx.closePath()
    ctx.fill()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const safeW = w - pad * 2.8

    if (isPortrait) {
      const kickerSize = fitTextFontSize(
        ctx,
        params.kicker.toUpperCase(),
        Math.round(w * 0.09),
        '"IBM Plex Mono", ui-monospace, monospace',
        safeW
      )
      ctx.fillStyle = params.accent ?? '#FFD07B'
      ctx.font = `600 ${kickerSize}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillText(params.kicker.toUpperCase(), w * 0.5, h * 0.21)

      const words = params.title.split(' ')
      const titleFont = 'Cinzel, Georgia, serif'
      const lineBase = Math.round(w * 0.22)
      if (words.length >= 2) {
        const l1 = words[0]
        const l2 = words.slice(1).join(' ')
        const s1 = fitTextFontSize(ctx, l1, lineBase, titleFont, safeW)
        const s2 = fitTextFontSize(ctx, l2, Math.round(lineBase * 1.15), titleFont, safeW)
        ctx.fillStyle = '#FFF7E8'
        ctx.font = `700 ${s1}px ${titleFont}`
        ctx.fillText(l1, w * 0.5, h * 0.40)
        ctx.fillStyle = '#F0D090'
        ctx.font = `700 ${s2}px ${titleFont}`
        ctx.fillText(l2, w * 0.5, h * 0.54)
      } else {
        const s = fitTextFontSize(ctx, params.title, lineBase, titleFont, safeW)
        ctx.fillStyle = '#FFF7E8'
        ctx.font = `700 ${s}px ${titleFont}`
        ctx.fillText(params.title, w * 0.5, h * 0.47)
      }

      if (params.subtitle) {
        const subSize = fitTextFontSize(
          ctx,
          params.subtitle,
          Math.round(w * 0.082),
          'Manrope, sans-serif',
          safeW
        )
        ctx.fillStyle = '#EAD8B8'
        ctx.font = `600 ${subSize}px Manrope, sans-serif`
        ctx.fillText(params.subtitle, w * 0.5, h * 0.75)
      }
    } else {
      const kickerSize = fitTextFontSize(
        ctx,
        params.kicker.toUpperCase(),
        Math.round(h * 0.145),
        '"IBM Plex Mono", ui-monospace, monospace',
        safeW
      )
      ctx.fillStyle = params.accent ?? '#FFD07B'
      ctx.font = `600 ${kickerSize}px "IBM Plex Mono", ui-monospace, monospace`
      ctx.fillText(params.kicker.toUpperCase(), w * 0.5, h * 0.23)

      const titleSize = fitTextFontSize(
        ctx,
        params.title,
        Math.round(h * 0.34),
        'Cinzel, Georgia, serif',
        safeW
      )
      ctx.fillStyle = '#FFF7E8'
      ctx.font = `700 ${titleSize}px Cinzel, Georgia, serif`
      ctx.fillText(params.title, w * 0.5, params.subtitle ? h * 0.53 : h * 0.62)

      if (params.subtitle) {
        const subSize = fitTextFontSize(
          ctx,
          params.subtitle,
          Math.round(h * 0.135),
          'Manrope, sans-serif',
          safeW
        )
        ctx.fillStyle = '#EAD8B8'
        ctx.font = `600 ${subSize}px Manrope, sans-serif`
        ctx.fillText(params.subtitle, w * 0.5, h * 0.80)
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

const INDEX_BOARD_CANVAS_W = 768
const INDEX_BOARD_CANVAS_H = 960
const INDEX_ROW_TOP = 118
const INDEX_ROW_H = 98

/**
 * Generates the MOKSHA X Index billboard texture (obsidian panel, gold editorial rows)
 * mounted permanently on a basalt pillar in the Home environment.
 */
function createIndexBillboardTexture(): THREE.CanvasTexture {
  const w = INDEX_BOARD_CANVAS_W
  const h = INDEX_BOARD_CANVAS_H
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#0D0906')
    grad.addColorStop(0.5, '#140D08')
    grad.addColorStop(1, '#080604')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    const pad = 22
    ctx.strokeStyle = 'rgba(169, 135, 67, 0.55)'
    ctx.lineWidth = 3
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2)

    const corner = 34
    ctx.strokeStyle = '#FFC15A'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(pad, pad + corner)
    ctx.lineTo(pad, pad)
    ctx.lineTo(pad + corner, pad)
    ctx.moveTo(w - pad - corner, pad)
    ctx.lineTo(w - pad, pad)
    ctx.lineTo(w - pad, pad + corner)
    ctx.moveTo(pad, h - pad - corner)
    ctx.lineTo(pad, h - pad)
    ctx.lineTo(pad + corner, h - pad)
    ctx.moveTo(w - pad - corner, h - pad)
    ctx.lineTo(w - pad, h - pad)
    ctx.lineTo(w - pad, h - pad - corner)
    ctx.stroke()

    const x0 = 52
    const x1 = w - 52

    // Header
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = '#FFC15A'
    ctx.font = '600 25px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillText('MOKSHA X · INDEX', x0, 74)
    ctx.textAlign = 'right'
    ctx.fillStyle = 'rgba(216, 197, 165, 0.7)'
    ctx.font = '500 22px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillText('01–08', x1, 74)

    ctx.strokeStyle = 'rgba(169, 135, 67, 0.35)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x0, 100)
    ctx.lineTo(x1, 100)
    ctx.stroke()

    // Rows
    const rowTop = INDEX_ROW_TOP
    const rowH = INDEX_ROW_H
    UNIVERSE_STATIONS.forEach((st, idx) => {
      const num = String(idx + 1).padStart(2, '0')
      const cy = rowTop + idx * rowH
      if (idx > 0) {
        ctx.strokeStyle = 'rgba(169, 135, 67, 0.18)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(x0, cy)
        ctx.lineTo(x1, cy)
        ctx.stroke()
      }

      ctx.textAlign = 'left'
      ctx.fillStyle = '#FFC15A'
      ctx.font = '500 23px "IBM Plex Mono", ui-monospace, monospace'
      ctx.fillText(num, x0, cy + 34)

      ctx.fillStyle = 'rgba(169, 135, 67, 0.55)'
      ctx.font = '400 20px "IBM Plex Mono", ui-monospace, monospace'
      ctx.fillText('—', x0 + 52, cy + 34)

      ctx.fillStyle = '#FFF0D6'
      ctx.font = '700 33px Cinzel, Georgia, serif'
      ctx.fillText(st.navLabel.toUpperCase(), x0 + 92, cy + 32)

      ctx.fillStyle = 'rgba(216, 197, 165, 0.65)'
      ctx.font = '500 20px Manrope, sans-serif'
      ctx.fillText(st.title, x0 + 92, cy + 66)

      // Arrow (top-right of row)
      const ax = x1 - 6
      const ay = cy + 24
      ctx.strokeStyle = 'rgba(169, 135, 67, 0.75)'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(ax - 18, ay + 18)
      ctx.lineTo(ax, ay)
      ctx.moveTo(ax - 14, ay)
      ctx.lineTo(ax, ay)
      ctx.lineTo(ax, ay + 14)
      ctx.stroke()
    })

    ctx.strokeStyle = 'rgba(169, 135, 67, 0.35)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x0, rowTop + UNIVERSE_STATIONS.length * rowH)
    ctx.lineTo(x1, rowTop + UNIVERSE_STATIONS.length * rowH)
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.fillStyle = 'rgba(216, 197, 165, 0.55)'
    ctx.font = '500 19px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillText('SELECT A DESTINATION', w * 0.5, h - 46)
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/**
 * Generates an exhibition display plaque texture for Artists Monoliths or Gallery Alcoves.
 */
function createExhibitPlaqueTexture(params: {
  kicker: string
  title: string
  subtitle: string
  monogram: string
  portrait?: HTMLImageElement | null
  treatment?: PortraitTreatment
  galleryCategory?: string
  width?: number
  height?: number
}): THREE.CanvasTexture {
  const w = params.width ?? 512
  const h = params.height ?? 640
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#100B08'
    ctx.fillRect(0, 0, w, h)

    if (params.portrait && params.portrait.naturalWidth > 0) {
      const iw = params.portrait.naturalWidth
      const ih = params.portrait.naturalHeight
      const targetH = Math.round(h * 0.68)
      const tr = params.treatment
      const zoom = tr?.zoom ?? 1.0
      const baseScale = Math.max(w / iw, targetH / ih) * zoom
      const dw = iw * baseScale
      const dh = ih * baseScale
      const fx = (tr?.focusX ?? 50) / 100
      const fy = (tr?.focusY ?? 15) / 100
      const dx = THREE.MathUtils.clamp((w - dw) * fx, w - dw, 0)
      const dy = THREE.MathUtils.clamp((targetH - dh) * fy, targetH - dh, 0)

      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, w, targetH)
      ctx.clip()
      if (tr) {
        ctx.filter = `brightness(${tr.exposure}) contrast(${tr.contrast}) saturate(${tr.saturate})`
      } else {
        ctx.filter = 'brightness(0.9) contrast(1.05) saturate(0.96)'
      }
      ctx.drawImage(params.portrait, dx, dy, dw, dh)
      ctx.filter = 'none'
      ctx.restore()

      // Soft studio-edge vignette so bright backgrounds never overpower the face
      const edgeVig = ctx.createRadialGradient(
        w * 0.5,
        targetH * 0.42,
        w * 0.22,
        w * 0.5,
        targetH * 0.46,
        w * 0.68
      )
      edgeVig.addColorStop(0, 'rgba(16, 11, 8, 0.0)')
      edgeVig.addColorStop(1, 'rgba(16, 11, 8, 0.52)')
      ctx.fillStyle = edgeVig
      ctx.fillRect(0, 0, w, targetH + 2)

      const vig = ctx.createLinearGradient(0, targetH * 0.48, 0, targetH)
      vig.addColorStop(0, 'rgba(16, 11, 8, 0.0)')
      vig.addColorStop(1, 'rgba(16, 11, 8, 0.98)')
      ctx.fillStyle = vig
      ctx.fillRect(0, 0, w, targetH + 4)
    } else if (params.galleryCategory) {
      // Refined architectural light-study exhibition plate unique per Gallery category
      const artH = Math.round(h * 0.68)
      const bg = ctx.createLinearGradient(0, 0, w, artH)
      bg.addColorStop(0, '#140D09')
      bg.addColorStop(0.55, '#1D120B')
      bg.addColorStop(1, '#0C0805')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, artH)

      const cx = w * 0.5
      const cy = artH * 0.48
      const cat = params.galleryCategory.toLowerCase()

      ctx.save()
      ctx.beginPath()
      ctx.rect(24, 24, w - 48, artH - 34)
      ctx.clip()

      if (cat.includes('performance') || cat.includes('stage')) {
        // Dramatic volumetric golden stage light beams
        const beamPositions = [0.22, 0.5, 0.78]
        for (let b = 0; b < beamPositions.length; b++) {
          const bx = w * beamPositions[b]
          const grad = ctx.createLinearGradient(bx, 0, cx + (b - 1) * 40, artH)
          grad.addColorStop(0, b === 1 ? 'rgba(255, 198, 102, 0.58)' : 'rgba(217, 120, 42, 0.34)')
          grad.addColorStop(0.65, 'rgba(180, 95, 32, 0.14)')
          grad.addColorStop(1, 'rgba(16, 11, 8, 0.0)')
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.moveTo(bx - 18, 0)
          ctx.lineTo(bx + 18, 0)
          ctx.lineTo(bx + (b - 1) * -65 + 110, artH)
          ctx.lineTo(bx + (b - 1) * -65 - 110, artH)
          ctx.closePath()
          ctx.fill()
        }
        // Horizontal truss silhouette & ember ring
        ctx.strokeStyle = 'rgba(232, 201, 141, 0.35)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(40, artH * 0.22)
        ctx.lineTo(w - 40, artH * 0.22)
        ctx.stroke()
        ctx.strokeStyle = 'rgba(255, 193, 90, 0.7)'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(cx, artH * 0.62, w * 0.22, Math.PI, 0)
        ctx.stroke()
      } else if (cat.includes('crowd')) {
        // Concentric open-air amphitheater tiers illuminated from center stage
        const glow = ctx.createRadialGradient(cx, artH * 0.26, 8, cx, artH * 0.42, w * 0.6)
        glow.addColorStop(0, 'rgba(255, 193, 90, 0.46)')
        glow.addColorStop(1, 'rgba(16, 11, 8, 0.0)')
        ctx.fillStyle = glow
        ctx.fillRect(0, 0, w, artH)
        for (let r = 1; r <= 7; r++) {
          ctx.strokeStyle = `rgba(232, 185, 110, ${0.52 - r * 0.055})`
          ctx.lineWidth = r % 2 === 0 ? 1.5 : 2.5
          ctx.beginPath()
          ctx.ellipse(cx, artH * 0.24, r * w * 0.095, r * artH * 0.095, 0, 0.08 * Math.PI, 0.92 * Math.PI)
          ctx.stroke()
        }
      } else if (cat.includes('competition') || cat.includes('cultural')) {
        // Kinetic golden silk ribbons sweeping across obsidian space
        for (let i = 0; i < 6; i++) {
          const offset = (i - 2.5) * 32
          ctx.strokeStyle = `rgba(255, ${165 + i * 12}, 82, ${0.28 + (i % 3) * 0.16})`
          ctx.lineWidth = 2 + (i % 2) * 1.5
          ctx.beginPath()
          ctx.moveTo(20, cy + offset + 75)
          ctx.bezierCurveTo(w * 0.34, cy - 110 + offset, w * 0.66, cy + 120 - offset, w - 20, cy - 55 + offset)
          ctx.stroke()
        }
        ctx.fillStyle = 'rgba(255, 193, 90, 0.55)'
        ctx.beginPath()
        ctx.arc(cx, cy, 7, 0, Math.PI * 2)
        ctx.fill()
      } else {
        // Architectural blueprint grid & warm ember aperture (Behind the scenes)
        ctx.strokeStyle = 'rgba(169, 135, 67, 0.18)'
        ctx.lineWidth = 1
        for (let gx = 48; gx < w - 32; gx += 42) {
          ctx.beginPath()
          ctx.moveTo(gx, 24)
          ctx.lineTo(gx, artH - 12)
          ctx.stroke()
        }
        for (let gy = 48; gy < artH - 12; gy += 42) {
          ctx.beginPath()
          ctx.moveTo(24, gy)
          ctx.lineTo(w - 24, gy)
          ctx.stroke()
        }
        const aperture = ctx.createRadialGradient(cx, cy, 12, cx, cy, w * 0.32)
        aperture.addColorStop(0, 'rgba(255, 190, 92, 0.55)')
        aperture.addColorStop(0.55, 'rgba(198, 92, 28, 0.22)')
        aperture.addColorStop(1, 'rgba(16, 11, 8, 0.0)')
        ctx.fillStyle = aperture
        ctx.beginPath()
        ctx.arc(cx, cy, w * 0.32, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(232, 201, 141, 0.65)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(cx, cy, w * 0.2, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.restore()

      const vig = ctx.createLinearGradient(0, artH * 0.62, 0, artH)
      vig.addColorStop(0, 'rgba(16, 11, 8, 0.0)')
      vig.addColorStop(1, 'rgba(16, 11, 8, 0.98)')
      ctx.fillStyle = vig
      ctx.fillRect(0, 0, w, artH + 4)

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = 'rgba(232, 201, 141, 0.45)'
      ctx.font = '500 18px "IBM Plex Mono", monospace'
      ctx.fillText('ARCHIVAL STUDY PLATE', w * 0.5, artH - 26)
    } else {
      const rad = ctx.createRadialGradient(w * 0.5, h * 0.34, 18, w * 0.5, h * 0.34, 210)
      rad.addColorStop(0, 'rgba(217, 92, 24, 0.32)')
      rad.addColorStop(1, 'rgba(16, 11, 8, 0.0)')
      ctx.fillStyle = rad
      ctx.fillRect(0, 0, w, Math.round(h * 0.68))

      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#E8C98D'
      ctx.font = '600 132px Cinzel, Georgia, serif'
      ctx.fillText(params.monogram, w * 0.5, h * 0.34)
    }

    ctx.strokeStyle = 'rgba(232, 201, 141, 0.62)'
    ctx.lineWidth = 6
    ctx.strokeRect(18, 18, w - 36, h - 36)

    ctx.fillStyle = '#100B08'
    ctx.fillRect(22, Math.round(h * 0.68), w - 44, Math.round(h * 0.29))

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const safeW = w - 68
    const kSize = fitTextFontSize(ctx, params.kicker.toUpperCase(), 22, '"IBM Plex Mono", monospace', safeW)
    ctx.fillStyle = '#FFC15A'
    ctx.font = `600 ${kSize}px "IBM Plex Mono", monospace`
    ctx.fillText(params.kicker.toUpperCase(), w * 0.5, h * 0.74)

    const tSize = fitTextFontSize(ctx, params.title, 36, 'Cinzel, Georgia, serif', safeW)
    ctx.fillStyle = '#FFF0D6'
    ctx.font = `600 ${tSize}px Cinzel, Georgia, serif`
    ctx.fillText(params.title, w * 0.5, h * 0.82)

    const sSize = fitTextFontSize(ctx, params.subtitle, 22, 'Manrope, sans-serif', safeW)
    ctx.fillStyle = '#D8C5A5'
    ctx.font = `500 ${sSize}px Manrope, sans-serif`
    ctx.fillText(params.subtitle, w * 0.5, h * 0.895)
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/**
 * 2D + 3D Hybrid MOKSHA X Flight Universe.
 *
 * Strictly world-locked architecture, panoramic 2D landscapes/skies, and stationary
 * architectural signage attached to monuments outside the flight corridor.
 * Nothing moves, enlarges, or billboards toward the camera — the Phoenix flies past the world.
 */
export class FlightUniverseWorld {
  public readonly group = new THREE.Group()

  private readonly backdropGroup = new THREE.Group()
  private readonly homeGroup = new THREE.Group()
  private readonly aboutGroup = new THREE.Group()
  private readonly eventsGroup = new THREE.Group()
  private readonly artistsGroup = new THREE.Group()
  private readonly legacyGroup = new THREE.Group()
  private readonly galleryGroup = new THREE.Group()
  private readonly visitGroup = new THREE.Group()
  private readonly closingGroup = new THREE.Group()
  private readonly passageGroup = new THREE.Group()
  private readonly indexGroup = new THREE.Group()

  private readonly skyCosmosMat: THREE.MeshBasicMaterial
  private readonly skyTwilightMat: THREE.MeshBasicMaterial
  private readonly skyGoldenMat: THREE.MeshBasicMaterial
  private readonly mountainRingMat: THREE.MeshBasicMaterial
  private readonly terrainMat: THREE.ShaderMaterial
  private readonly skylineMats: THREE.MeshBasicMaterial[] = []
  private readonly mistMats: THREE.MeshBasicMaterial[] = []
  private readonly passageVeilMats: THREE.ShaderMaterial[] = []

  private readonly splineDustMat: THREE.ShaderMaterial
  private readonly splineDustGeo: THREE.BufferGeometry
  private readonly splineDustMaxCount: number

  private readonly assetManager: UniverseAssetManager
  private rendererRef: THREE.WebGLRenderer | null = null
  private cameraRef: THREE.PerspectiveCamera | null = null
  private firstEnvPromise: Promise<void> | null = null
  private progressiveStarted = false
  private readonly stationPromises = new Map<UniverseStationId, Promise<void>>()
  private readonly stationReady: Record<UniverseStationId, boolean> = {
    home: false,
    about: false,
    events: false,
    artists: false,
    legacy: false,
    gallery: false,
    visit: false,
    closing: false,
  }
  private readonly stationFade: Record<UniverseStationId, number> = {
    home: 0,
    about: 0,
    events: 0,
    artists: 0,
    legacy: 0,
    gallery: 0,
    visit: 0,
    closing: 0,
  }

  private readonly disposables: Array<{ dispose: () => void }> = []
  private readonly createdMaterials: THREE.Material[] = []
  private readonly styledMaterialCache = new Map<string, THREE.Material>()
  private sharedObsidianMat: THREE.MeshStandardMaterial | null = null
  private sharedBronzeMat: THREE.MeshStandardMaterial | null = null
  private sharedFinialGeo: THREE.LatheGeometry | null = null
  private readonly passageSegments: Array<{ group: THREE.Group; p: number }> = []
  private readonly createdTextures: THREE.Texture[] = []
  private readonly interactiveBanners: THREE.Object3D[] = []
  private readonly raycaster = new THREE.Raycaster()
  private readonly _pickNdc = new THREE.Vector2()
  private readonly _visiblePickTargets: THREE.Object3D[] = []
  private readonly stationFocusFrames: Partial<
    Record<
      UniverseStationId,
      { pos: [number, number, number]; lookAt: [number, number, number]; fov: number }
    >
  > = {}

  private disposed = false
  private qualityScale = 1.0
  private cullWindow = 0.368
  private readonly isCompact: boolean
  private readonly isMobileViewport: boolean
  private readonly lateralScale: number
  private lastProgress = 0
  private scrollDirection: 'forward' | 'reverse' = 'forward'
  private waitingForUpcoming = false
  private currentStationId: UniverseStationId = 'home'
  private nextStationId: UniverseStationId | null = 'about'
  private readonly lateLoadEvents: Array<{ station: UniverseStationId; progress: number; focus: number }> = []

  // Scratch vectors (zero per-frame allocations)
  private readonly _pt = new THREE.Vector3()
  private readonly _tan = new THREE.Vector3()
  private readonly _right = new THREE.Vector3()
  private readonly _up = new THREE.Vector3()
  private readonly _worldUp = new THREE.Vector3(0, 1, 0)
  private readonly _altUp = new THREE.Vector3(0, 0, -1)

  constructor(viewportTier: ViewportTier, qualityTier: QualityTier) {
    this.group.name = 'MokshaFlightUniverseWorld'
    this.isCompact = viewportTier === 'mobile' || qualityTier === 'performance'
    this.isMobileViewport = viewportTier === 'mobile'
    this.lateralScale = viewportTier === 'mobile' ? 0.74 : viewportTier === 'tablet' ? 0.88 : 1.0
    this.assetManager = new UniverseAssetManager(this.isCompact ? 2 : 3)

    // Keep station groups hidden until their essential assets are verified ready
    this.homeGroup.visible = false
    this.aboutGroup.visible = false
    this.eventsGroup.visible = false
    this.artistsGroup.visible = false
    this.legacyGroup.visible = false
    this.galleryGroup.visible = false
    this.visitGroup.visible = false
    this.closingGroup.visible = false

    // ---------------------------------------------------------------------
    // LAYER 1: 2D STATIONARY PANORAMIC SKIES, MOUNTAIN RINGS & CLOUDS
    // Calibrated tints match MOKSHA's volcanic obsidian & warm-amber lighting
    // ---------------------------------------------------------------------
    this.skyCosmosMat = new THREE.MeshBasicMaterial({
      color: '#cbb49a',
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    })
    this.skyTwilightMat = new THREE.MeshBasicMaterial({
      color: '#d4a379',
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    })
    this.skyGoldenMat = new THREE.MeshBasicMaterial({
      color: '#dfb37c',
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    })
    this.mountainRingMat = new THREE.MeshBasicMaterial({
      color: '#5a4030',
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    })
    this.createdMaterials.push(
      this.skyCosmosMat,
      this.skyTwilightMat,
      this.skyGoldenMat,
      this.mountainRingMat
    )

    const skyCylinderGeo = new THREE.CylinderGeometry(290, 290, 250, 48, 1, true)
    const mountainRingGeo = new THREE.CylinderGeometry(245, 245, 58, 64, 1, true)
    this.disposables.push(skyCylinderGeo, mountainRingGeo)

    const skyCosmosMesh = new THREE.Mesh(skyCylinderGeo, this.skyCosmosMat)
    skyCosmosMesh.position.set(0, 20, -170)
    skyCosmosMesh.rotation.y = Math.PI * 0.45
    skyCosmosMesh.renderOrder = -7
    skyCosmosMesh.frustumCulled = false

    const skyTwilightMesh = new THREE.Mesh(skyCylinderGeo, this.skyTwilightMat)
    skyTwilightMesh.position.set(0, 20, -230)
    skyTwilightMesh.rotation.y = Math.PI * 0.12
    skyTwilightMesh.renderOrder = -6
    skyTwilightMesh.frustumCulled = false

    const skyGoldenMesh = new THREE.Mesh(skyCylinderGeo, this.skyGoldenMat)
    skyGoldenMesh.position.set(0, 18, -320)
    skyGoldenMesh.rotation.y = Math.PI * 0.52
    skyGoldenMesh.renderOrder = -5
    skyGoldenMesh.frustumCulled = false

    // Seamless 360-degree mountain ridge rings (no plane side edges!)
    const mountainRing1 = new THREE.Mesh(mountainRingGeo, this.mountainRingMat)
    mountainRing1.position.set(0, 5.5, -110)
    mountainRing1.renderOrder = -4
    mountainRing1.frustumCulled = false

    const mountainRing2 = new THREE.Mesh(mountainRingGeo, this.mountainRingMat)
    mountainRing2.position.set(0, 6.0, -310)
    mountainRing2.rotation.y = Math.PI * 0.35
    mountainRing2.renderOrder = -4
    mountainRing2.frustumCulled = false

    // Grounded textured obsidian valley terrain following the spline elevation
    const groundGeo = new THREE.PlaneGeometry(300, 540, 26, 84)
    groundGeo.rotateX(-Math.PI * 0.5)
    const gPos = groundGeo.attributes.position as THREE.BufferAttribute
    const samplePt = new THREE.Vector3()
    for (let i = 0; i < gPos.count; i++) {
      const gx = gPos.getX(i)
      const gz = gPos.getZ(i) - 210
      gPos.setZ(i, gz)
      const pApprox = THREE.MathUtils.clamp(-gz / 382, 0, 1)
      getUniverseSplinePoint(pApprox, samplePt)
      const latDist = Math.abs(gx - samplePt.x)
      // Gentle valley banks so monuments sit grounded without blocking distant horizons
      const flankRise = latDist > 12 ? Math.min(3.8, Math.pow((latDist - 12) * 0.05, 1.2) * 2.2) : 0
      const undulation = Math.sin(gx * 0.07 + gz * 0.04) * 0.28 + Math.cos(gx * 0.12 - gz * 0.06) * 0.18
      // Keep Home opening vista deep so the Phoenix & cosmic sky breathe freely
      const homeDrop = pApprox < 0.08 ? (1 - pApprox / 0.08) * 1.4 : 0
      gPos.setY(i, samplePt.y - 6.3 - homeDrop + flankRise + undulation * (latDist > 8 ? 0.8 : 0.15))
    }
    groundGeo.computeVertexNormals()
    this.terrainMat = new THREE.ShaderMaterial({
      uniforms: {
        uGroundTex: { value: null },
        uHasGroundTex: { value: 0.0 },
        uDawnBlend: { value: 0.0 },
      },
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      transparent: true,
    })
    const groundMesh = new THREE.Mesh(groundGeo, this.terrainMat)
    groundMesh.frustumCulled = false
    this.disposables.push(groundGeo, this.terrainMat)

    this.backdropGroup.add(
      skyCosmosMesh,
      skyTwilightMesh,
      skyGoldenMesh,
      mountainRing1,
      mountainRing2,
      groundMesh
    )

    this.buildLayered2DHorizons()
    this.buildTransitionPassages()

    // ---------------------------------------------------------------------
    // SUBTLE AMBIENT STATIONARY VALLEY DUST (NO RUSHING-AT-CAMERA STREAKS)
    // ---------------------------------------------------------------------
    const rng = createRng(92713)
    this.splineDustMaxCount = this.isCompact ? 160 : 340
    const dustPos = new Float32Array(this.splineDustMaxCount * 3)
    const dustSize = new Float32Array(this.splineDustMaxCount)
    const dustSeed = new Float32Array(this.splineDustMaxCount)
    for (let i = 0; i < this.splineDustMaxCount; i++) {
      const p = 0.02 + rng() * 0.97
      this.sampleFrame(p)
      const theta = rng() * Math.PI * 2
      const r = 6.5 + Math.pow(rng(), 0.72) * 18.0
      dustPos[i * 3] = this._pt.x + (this._right.x * Math.cos(theta) + this._up.x * Math.sin(theta)) * r
      dustPos[i * 3 + 1] = this._pt.y + (this._right.y * Math.cos(theta) + this._up.y * Math.sin(theta)) * r
      dustPos[i * 3 + 2] = this._pt.z + (this._right.z * Math.cos(theta) + this._up.z * Math.sin(theta)) * r
      dustSize[i] = 1.2 + rng() * 2.0
      dustSeed[i] = rng()
    }
    this.splineDustGeo = new THREE.BufferGeometry()
    this.splineDustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3))
    this.splineDustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1))
    this.splineDustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1))
    this.splineDustMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uIntensity: { value: 0 },
      },
      vertexShader: SPLINE_DUST_VERTEX,
      fragmentShader: SPLINE_DUST_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const splineDust = new THREE.Points(this.splineDustGeo, this.splineDustMat)
    splineDust.frustumCulled = false
    this.disposables.push(this.splineDustGeo, this.splineDustMat)

    this.group.add(
      this.backdropGroup,
      this.passageGroup,
      this.indexGroup,
      this.homeGroup,
      this.aboutGroup,
      this.eventsGroup,
      this.artistsGroup,
      this.legacyGroup,
      this.galleryGroup,
      this.visitGroup,
      this.closingGroup,
      splineDust
    )

    // Kick off first-environment preload immediately; PhoenixEngine awaits preloadFirstEnvironment()
    void this.preloadFirstEnvironment()
  }

  private buildLayered2DHorizons(): void {
    const skylineGeo = new THREE.PlaneGeometry(135, 34)
    const mistGeo = new THREE.PlaneGeometry(92, 34)
    this.disposables.push(skylineGeo, mistGeo)

    // Distant Illuminated Cultural Horizon Skylines grounded softly along valley flanks
    const skylineConfigs: Array<[number, number, number, number]> = [
      [-92, -0.8, -135, Math.PI * 0.36],
      [94, 0.4, -205, -Math.PI * 0.36],
      [-88, -1.5, -355, Math.PI * 0.34],
    ]
    for (const [x, y, z, ry] of skylineConfigs) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#c28b56',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
      this.createdMaterials.push(mat)
      this.skylineMats.push(mat)
      const mesh = new THREE.Mesh(skylineGeo, mat)
      mesh.position.set(x, y, z)
      mesh.rotation.y = ry
      mesh.renderOrder = -2
      this.backdropGroup.add(mesh)
    }

    // Stationary Atmospheric Valley Mist Clouds tucked cleanly between midground & distant peaks
    const mistConfigs: Array<[number, number, number, number]> = [
      [-64, -1.5, -62, Math.PI * 0.25],
      [66, 0.5, -148, -Math.PI * 0.25],
      [-64, 2.2, -235, Math.PI * 0.28],
      [60, 1.2, -315, -Math.PI * 0.24],
    ]
    for (const [x, y, z, ry] of mistConfigs) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#8f5228',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
      this.createdMaterials.push(mat)
      this.mistMats.push(mat)
      const mesh = new THREE.Mesh(mistGeo, mat)
      mesh.position.set(x, y, z)
      mesh.rotation.y = ry
      mesh.renderOrder = -1
      this.backdropGroup.add(mesh)
    }
  }

  /**
   * Builds 7 long, varied world-locked occlusion passages along the curved spline:
   * volcanic rock corridors, curved basalt-gold tunnels, cloud-covered colonnades,
   * dark ember shroud passages, and atmospheric mist thresholds.
   * Each passage blocks forward sightlines long enough for upcoming assets to be
   * verified ready before the Phoenix emerges.
   */
  private buildTransitionPassages(): void {
    const veilGeo = new THREE.PlaneGeometry(28.0, 18.0)
    this.disposables.push(veilGeo)

    const passageSpecs: Array<{
      startP: number
      endP: number
      count: number
      baseVeil: number
      veilColor: string
    }> = [
      { startP: 0.116, endP: 0.148, count: 5, baseVeil: 0.34, veilColor: '#24140a' },
      { startP: 0.232, endP: 0.288, count: 7, baseVeil: 0.36, veilColor: '#2a160b' },
      { startP: 0.405, endP: 0.462, count: 5, baseVeil: 0.32, veilColor: '#2c170c' },
      { startP: 0.565, endP: 0.618, count: 7, baseVeil: 0.42, veilColor: '#241209' },
      { startP: 0.718, endP: 0.768, count: 5, baseVeil: 0.34, veilColor: '#28160c' },
      { startP: 0.855, endP: 0.888, count: 5, baseVeil: 0.32, veilColor: '#2c180d' },
      { startP: 0.948, endP: 0.975, count: 4, baseVeil: 0.30, veilColor: '#442411' },
    ]

    for (const spec of passageSpecs) {
      const passageVeilMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(spec.veilColor) },
          uOpacity: { value: spec.baseVeil },
          uTime: { value: 0 },
        },
        vertexShader: PASSAGE_VEIL_VERTEX,
        fragmentShader: PASSAGE_VEIL_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
      this.createdMaterials.push(passageVeilMat)
      this.passageVeilMats.push(passageVeilMat)

      for (let i = 1; i <= spec.count - 2; i += 2) {
        const u = spec.count > 1 ? i / (spec.count - 1) : 0.5
        const p = THREE.MathUtils.lerp(spec.startP, spec.endP, u)
        const { pos, quat } = this.placeAlongStation(p, 0, -0.4, 0)
        const veil = new THREE.Mesh(veilGeo, passageVeilMat)
        veil.position.copy(pos)
        veil.position.y += 0.6
        veil.quaternion.copy(quat)
        veil.renderOrder = 2
        this.passageGroup.add(veil)
      }
    }
  }

  private async populatePassages(priority = 1): Promise<void> {
    const [cliffTemplate, boulderTemplate, lanternTemplate] = await Promise.all([
      this.loadGltfCached('/assets/universe/sourced/ph_cliff_rock.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_boulder.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_wooden_lantern.glb', priority),
    ])
    if (this.disposed) return

    // Shared sculptural obsidian & brushed-bronze materials for distinct passage silhouettes
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: '#1b130e',
      roughness: 0.64,
      metalness: 0.28,
      envMapIntensity: 0.34,
    })
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: '#9e763a',
      roughness: 0.36,
      metalness: 0.78,
      envMapIntensity: 0.55,
    })
    this.createdMaterials.push(obsidianMat, bronzeMat)

    // 1. Catenary / parabolic rib arch geometry (±7.4m wide × 11.4m tall)
    const catPts: THREE.Vector3[] = []
    for (let s = 0; s <= 18; s++) {
      const t = (s / 18) * 2 - 1 // -1..1
      catPts.push(new THREE.Vector3(t * 7.4, -5.8 + (1 - t * t) * 11.4, 0))
    }
    const catCurve = new THREE.CatmullRomCurve3(catPts)
    const catRibGeo = new THREE.TubeGeometry(catCurve, 28, 0.42, 8, false)
    const catTrimGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(catPts.map((pt) => new THREE.Vector3(pt.x * 0.94, pt.y - 0.18, 0.28))),
      28,
      0.11,
      6,
      false
    )

    // 2. Monumental circular temple ring arch geometry
    const templeRingGeo = new THREE.TorusGeometry(7.8, 0.46, 10, 40, Math.PI)
    const templeGoldGeo = new THREE.TorusGeometry(7.25, 0.13, 8, 36, Math.PI)
    const plinthGeo = new THREE.CylinderGeometry(0.68, 0.95, 5.2, 8)

    // 3. Asymmetric cantilevered crescent rib geometry
    const cresCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-8.4, -5.8, 0),
      new THREE.Vector3(-6.8, 1.2, 0.25),
      new THREE.Vector3(-1.8, 6.2, 0.4),
      new THREE.Vector3(4.8, 5.4, 0.15),
      new THREE.Vector3(7.6, 2.6, 0),
    ])
    const cresRibGeo = new THREE.TubeGeometry(cresCurve, 28, 0.36, 8, false)
    const cresGoldGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-7.9, -5.8, 0.22),
        new THREE.Vector3(-6.3, 1.0, 0.48),
        new THREE.Vector3(-1.6, 5.7, 0.62),
        new THREE.Vector3(4.5, 4.9, 0.35),
      ]),
      24,
      0.09,
      6,
      false
    )

    // 4. Tapered sculptural torch obelisk
    const obeliskGeo = new THREE.CylinderGeometry(0.32, 0.88, 9.6, 6)
    const obeliskCapGeo = new THREE.OctahedronGeometry(0.46, 0)

    this.disposables.push(
      catRibGeo,
      catTrimGeo,
      templeRingGeo,
      templeGoldGeo,
      plinthGeo,
      cresRibGeo,
      cresGoldGeo,
      obeliskGeo,
      obeliskCapGeo
    )

    type PassageStyle =
      | 'canyon'
      | 'catenary-tunnel'
      | 'obelisk-avenue'
      | 'temple-rings'
      | 'crescent-gallery'
      | 'sanctuary-valley'
      | 'dawn-mist'
    const passageSpecs: Array<{
      style: PassageStyle
      startP: number
      endP: number
      count: number
      radius: number
    }> = [
      { style: 'canyon', startP: 0.116, endP: 0.148, count: 5, radius: 8.6 },
      { style: 'catenary-tunnel', startP: 0.232, endP: 0.288, count: 7, radius: 7.4 },
      { style: 'obelisk-avenue', startP: 0.405, endP: 0.462, count: 5, radius: 9.2 },
      { style: 'temple-rings', startP: 0.565, endP: 0.618, count: 6, radius: 7.8 },
      { style: 'crescent-gallery', startP: 0.718, endP: 0.768, count: 5, radius: 8.0 },
      { style: 'sanctuary-valley', startP: 0.855, endP: 0.888, count: 4, radius: 9.0 },
      { style: 'dawn-mist', startP: 0.948, endP: 0.975, count: 3, radius: 10.5 },
    ]

    for (const spec of passageSpecs) {
      for (let i = 0; i < spec.count; i++) {
        const u = spec.count > 1 ? i / (spec.count - 1) : 0.5
        const p = THREE.MathUtils.lerp(spec.startP, spec.endP, u)
        const { pos, quat } = this.placeAlongStation(p, 0, -0.4, 0)

        const seg = new THREE.Group()
        seg.position.copy(pos)
        seg.quaternion.copy(quat)

        if (spec.style === 'canyon') {
          for (const side of [-1, 1]) {
            const rockSrc = i % 2 === 0 ? cliffTemplate : boulderTemplate
            if (rockSrc) {
              const rock = rockSrc.clone()
              this.styleSourcedGroup(rock, '#38261c', 0.2)
              rock.position.set(side * (spec.radius + (i % 2) * 1.4), -6.2, 0)
              rock.scale.setScalar(i % 2 === 0 ? 1.1 : 1.55)
              rock.rotation.y = side * 0.6 + i * 0.35
              seg.add(rock)
            }
          }
          if (i === 1 || i === 3) {
            const rib = new THREE.Mesh(catRibGeo, obsidianMat)
            const trim = new THREE.Mesh(catTrimGeo, bronzeMat)
            seg.add(rib, trim)
          }
        } else if (spec.style === 'catenary-tunnel') {
          const rib = new THREE.Mesh(catRibGeo, obsidianMat)
          const trim = new THREE.Mesh(catTrimGeo, bronzeMat)
          const s = 0.94 + Math.sin(u * Math.PI) * 0.14
          rib.scale.set(s, s, 1.0)
          trim.scale.set(s, s, 1.0)
          seg.add(rib, trim)
        } else if (spec.style === 'obelisk-avenue') {
          for (const side of [-1, 1]) {
            const ob = new THREE.Mesh(obeliskGeo, obsidianMat)
            ob.position.set(side * spec.radius, -1.0, 0)
            seg.add(ob)
            const cap = new THREE.Mesh(obeliskCapGeo, bronzeMat)
            cap.position.set(side * spec.radius, 4.2, 0)
            seg.add(cap)
            if (cliffTemplate && i % 2 === 0) {
              const rock = cliffTemplate.clone()
              this.styleSourcedGroup(rock, '#34231a', 0.18)
              rock.position.set(side * (spec.radius + 5.2), -6.4, 0)
              rock.scale.setScalar(1.05)
              seg.add(rock)
            }
          }
        } else if (spec.style === 'temple-rings') {
          const ring = new THREE.Mesh(templeRingGeo, obsidianMat)
          ring.position.y = -0.8
          const gold = new THREE.Mesh(templeGoldGeo, bronzeMat)
          gold.position.set(0, -0.8, 0.24)
          seg.add(ring, gold)
          for (const side of [-1, 1]) {
            const pl = new THREE.Mesh(plinthGeo, obsidianMat)
            pl.position.set(side * 7.8, -3.4, 0)
            seg.add(pl)
          }
        } else if (spec.style === 'crescent-gallery') {
          const rib = new THREE.Mesh(cresRibGeo, obsidianMat)
          const gold = new THREE.Mesh(cresGoldGeo, bronzeMat)
          if (i % 2 === 1) {
            rib.scale.x = -1
            gold.scale.x = -1
          }
          seg.add(rib, gold)
        } else if (spec.style === 'sanctuary-valley') {
          for (const side of [-1, 1]) {
            if (cliffTemplate && i % 2 === 0) {
              const rock = cliffTemplate.clone()
              this.styleSourcedGroup(rock, '#34241b', 0.18)
              rock.position.set(side * (spec.radius + 3.2), -6.2, 0)
              rock.scale.setScalar(1.1)
              seg.add(rock)
            }
            if (lanternTemplate) {
              const ln = lanternTemplate.clone()
              this.styleSourcedGroup(ln, '#8e6d50', 0.34)
              ln.position.set(side * 8.2, -5.8, 0)
              ln.scale.setScalar(1.05)
              seg.add(ln)
            }
          }
        } else if (spec.style === 'dawn-mist') {
          for (const side of [-1, 1]) {
            if (boulderTemplate) {
              const b = boulderTemplate.clone()
              this.styleSourcedGroup(b, '#3e291c', 0.22)
              b.position.set(side * (spec.radius + 2.2), -6.0, 0)
              b.scale.setScalar(1.45)
              seg.add(b)
            }
          }
        }

        this.passageGroup.add(seg)
        this.passageSegments.push({ group: seg, p })
      }
    }
  }

  private loadTextureAsync(
    url: string,
    repeatX = 1,
    priority = 5,
    colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace
  ): Promise<THREE.Texture | null> {
    return this.assetManager.loadTexture(url, {
      priority,
      repeatX,
      colorSpace,
      renderer: this.rendererRef,
    })
  }

  private loadGltfCached(url: string, priority = 5): Promise<THREE.Group | null> {
    return this.assetManager.loadGltf(url, priority)
  }

  /**
   * Unified PBR material calibration across all sourced & Blender GLBs:
   * - Enforces correct linear vs sRGB texture color spaces.
   * - Prevents washed-out white surfaces, crushed black silhouettes, and uncontrolled emissives.
   * - Keeps IBL & roughness balanced with MOKSHA's volcanic obsidian and warm amber palette.
   */
  private styleSourcedGroup(
    group: THREE.Object3D,
    hexTint = '#ffffff',
    envMapIntensity = 0.26,
    isMetallicAccent = false
  ): void {
    let tint: THREE.Color | null = null
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        const cloned = mats.map((m) => {
          if (!m) return m
          const cacheKey = `${m.uuid}|${hexTint}|${envMapIntensity.toFixed(2)}|${isMetallicAccent ? 1 : 0}`
          const cached = this.styledMaterialCache.get(cacheKey)
          if (cached) return cached
          if (!tint) tint = new THREE.Color(hexTint)
          const c = m.clone() as THREE.MeshStandardMaterial
          if (c.map && c.map.colorSpace !== THREE.SRGBColorSpace) {
            c.map.colorSpace = THREE.SRGBColorSpace
            c.map.needsUpdate = true
          }
          if (c.emissiveMap && c.emissiveMap.colorSpace !== THREE.SRGBColorSpace) {
            c.emissiveMap.colorSpace = THREE.SRGBColorSpace
            c.emissiveMap.needsUpdate = true
          }
          for (const dataMap of [c.normalMap, c.roughnessMap, c.metalnessMap, c.aoMap, c.bumpMap]) {
            if (dataMap && dataMap.colorSpace !== THREE.NoColorSpace) {
              dataMap.colorSpace = THREE.NoColorSpace
              dataMap.needsUpdate = true
            }
          }
          if (c.color) {
            c.color.multiply(tint)
            // Guard against overly bright chalky albedo or pitch-black crushed surfaces
            const lum = c.color.r * 0.2126 + c.color.g * 0.7152 + c.color.b * 0.0722
            if (lum > 0.78) {
              c.color.multiplyScalar(0.78 / lum)
            } else if (lum < 0.028 && !c.map) {
              c.color.setRGB(
                Math.max(c.color.r, 0.032),
                Math.max(c.color.g, 0.024),
                Math.max(c.color.b, 0.018)
              )
            }
          }
          if (typeof c.roughness === 'number') {
            c.roughness = THREE.MathUtils.clamp(c.roughness, isMetallicAccent ? 0.24 : 0.36, 0.94)
          }
          if (typeof c.metalness === 'number') {
            c.metalness = THREE.MathUtils.clamp(c.metalness, 0.0, isMetallicAccent ? 0.85 : 0.72)
          }
          if (typeof c.emissiveIntensity === 'number' && c.emissiveIntensity > 0) {
            c.emissiveIntensity = Math.min(c.emissiveIntensity, 0.28)
          }
          if (typeof c.envMapIntensity === 'number') {
            c.envMapIntensity = envMapIntensity
          }
          c.needsUpdate = true
          this.createdMaterials.push(c)
          this.styledMaterialCache.set(cacheKey, c)
          return c
        })
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]
      }
    })
  }

  private loadHtmlImage(url: string, priority = 6): Promise<HTMLImageElement | null> {
    return this.assetManager.loadHtmlImage(url, priority)
  }

  private applyTextureToNamedMesh(
    root: THREE.Object3D,
    meshName: string,
    tex: THREE.Texture,
    emissiveBoost = 0.34,
    flipY = false,
    photographic = false
  ): void {
    const target = root.getObjectByName(meshName) as THREE.Mesh | undefined
    if (!target || !target.isMesh) return
    tex.flipY = flipY
    tex.colorSpace = THREE.SRGBColorSpace
    tex.needsUpdate = true
    const mat = photographic
      ? new THREE.MeshBasicMaterial({
          // Photographs bypass ACES + exposure swell so skin tones stay true and
          // faces never clip; tint stays < 1.0 so bloom threshold isn't crossed.
          map: tex,
          color: new THREE.Color('#d6cfc6'),
          toneMapped: false,
        })
      : new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: new THREE.Color('#ffe8c8'),
          emissiveIntensity: Math.min(emissiveBoost, 0.36),
          roughness: 0.44,
          metalness: 0.06,
          envMapIntensity: 0.16,
        })
    this.createdMaterials.push(mat)
    this.assetManager.preinitTexture(this.rendererRef, tex)
    target.material = mat
  }

  private registerInteractiveBanner(
    obj: THREE.Object3D,
    stationId: UniverseStationId,
    label: string,
    extra?: {
      artistIndex?: number
      legacyIndex?: number
      festivalTab?: 'events' | 'competitions' | 'merch'
      openIndex?: boolean
    }
  ): void {
    obj.traverse((child) => {
      child.userData.universeStationId = stationId
      child.userData.bannerLabel = label
      if (extra?.artistIndex !== undefined) child.userData.artistIndex = extra.artistIndex
      if (extra?.legacyIndex !== undefined) child.userData.legacyIndex = extra.legacyIndex
      if (extra?.festivalTab) child.userData.festivalTab = extra.festivalTab
      if (extra?.openIndex) child.userData.openIndex = true
    })
    this.interactiveBanners.push(obj)
  }

  public pickInteractiveBanner(
    ndcX: number,
    ndcY: number,
    camera: THREE.Camera
  ): {
    stationId: UniverseStationId
    label: string
    artistIndex?: number
    legacyIndex?: number
    festivalTab?: 'events' | 'competitions' | 'merch'
    openIndex?: boolean
  } | null {
    if (this.interactiveBanners.length === 0) return null
    this._visiblePickTargets.length = 0
    for (let i = 0; i < this.interactiveBanners.length; i++) {
      const obj = this.interactiveBanners[i]
      let cur: THREE.Object3D | null = obj
      let vis = true
      while (cur) {
        if (!cur.visible) {
          vis = false
          break
        }
        cur = cur.parent
      }
      if (vis) this._visiblePickTargets.push(obj)
    }
    if (this._visiblePickTargets.length === 0) return null
    this._pickNdc.set(ndcX, ndcY)
    this.raycaster.setFromCamera(this._pickNdc, camera)
    const hits = this.raycaster.intersectObjects(this._visiblePickTargets, true)
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object
      let visible = true
      while (cur) {
        if (!cur.visible) {
          visible = false
          break
        }
        cur = cur.parent
      }
      if (!visible) continue
      // Index billboard rows fly directly to their station; other areas open the full overlay
      if (hit.object.userData.indexBillboard === true && hit.uv) {
        const canvasY = (1 - hit.uv.y) * INDEX_BOARD_CANVAS_H
        const row = Math.floor((canvasY - INDEX_ROW_TOP) / INDEX_ROW_H)
        if (canvasY >= INDEX_ROW_TOP && row >= 0 && row < UNIVERSE_STATIONS.length) {
          const meta = UNIVERSE_STATIONS[row]
          return { stationId: meta.id, label: meta.navLabel }
        }
      }
      const st = hit.object.userData.universeStationId as UniverseStationId | undefined
      if (st) {
        return {
          stationId: st,
          label: String(hit.object.userData.bannerLabel || st.toUpperCase()),
          artistIndex:
            typeof hit.object.userData.artistIndex === 'number'
              ? hit.object.userData.artistIndex
              : undefined,
          legacyIndex:
            typeof hit.object.userData.legacyIndex === 'number'
              ? hit.object.userData.legacyIndex
              : undefined,
          festivalTab:
            hit.object.userData.festivalTab === 'events' ||
            hit.object.userData.festivalTab === 'competitions' ||
            hit.object.userData.festivalTab === 'merch'
              ? hit.object.userData.festivalTab
              : undefined,
          openIndex: hit.object.userData.openIndex === true ? true : undefined,
        }
      }
    }
    return null
  }

  public getStationFocusFrame(stationId: UniverseStationId) {
    return this.stationFocusFrames[stationId] ?? null
  }

  public getWaitingForUpcoming(): boolean {
    return this.waitingForUpcoming
  }

  public getAssetDiagnostics() {
    const stations = {} as Record<UniverseStationId, { required: number; loaded: number; failed: number; ready: boolean; built: boolean }>
    for (const id of STATION_ORDER) {
      const s = this.assetManager.getStationStatus(id)
      stations[id] = { ...s, built: this.stationReady[id] }
    }
    return {
      currentStation: this.currentStationId,
      nextStation: this.nextStationId,
      waitingForUpcoming: this.waitingForUpcoming,
      direction: this.scrollDirection,
      stations,
      lateLoadEvents: this.lateLoadEvents.slice(),
    }
  }

  private async prewarmDetachedGroup(group: THREE.Group): Promise<void> {
    if (this.disposed) return
    // Pre-upload all textures in the detached staging group before attaching to the live scene
    if (this.rendererRef) {
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh
          const mats = Array.isArray(m.material) ? m.material : [m.material]
          for (const mat of mats) {
            if (!mat) continue
            const std = mat as THREE.MeshStandardMaterial
            for (const tex of [std.map, std.emissiveMap, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap]) {
              if (tex) this.assetManager.preinitTexture(this.rendererRef, tex)
            }
          }
        }
      })
    }
    const rendererAny = this.rendererRef as (THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Object3D, cam: THREE.Camera) => Promise<void>
    }) | null
    if (!rendererAny || typeof rendererAny.compileAsync !== 'function' || !this.cameraRef || this.disposed) {
      return
    }
    // Compile shaders while the staging group is completely detached (zero live visibility flash!)
    await Promise.race([
      rendererAny.compileAsync(group, this.cameraRef).catch(() => {}),
      new Promise<void>((r) => window.setTimeout(r, 380)),
    ])
  }

  private createBasaltPedestal(
    pedestalTemplate: THREE.Group | null,
    width = 2.6,
    height = 1.6,
    depth = 2.4
  ): THREE.Object3D {
    if (pedestalTemplate) {
      const ped = pedestalTemplate.clone()
      this.styleSourcedGroup(ped, '#b89f86', 0.28)
      ped.scale.set(width / 2.6, height / 1.9, depth / 2.6)
      return ped
    }
    // Tapered octagonal plinth instead of a raw box: softer silhouette, catches rim light.
    const geo = new THREE.CylinderGeometry(0.42, 0.5, height, 8, 1)
    geo.rotateY(Math.PI / 8)
    geo.scale(width, 1, depth)
    const mat = new THREE.MeshStandardMaterial({
      color: '#140d09',
      roughness: 0.72,
      metalness: 0.25,
      envMapIntensity: 0.25,
    })
    this.disposables.push(geo)
    this.createdMaterials.push(mat)
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.y = height * 0.5
    return mesh
  }

  private placeAlongStation(
    progress: number,
    lateralOffset: number,
    heightOffset: number,
    yawAngle = 0
  ): { pos: THREE.Vector3; quat: THREE.Quaternion } {
    this.sampleFrame(progress)
    const pos = this._pt
      .clone()
      .addScaledVector(this._right, lateralOffset * this.lateralScale)
      .addScaledVector(this._up, heightOffset)
    const flatForward = new THREE.Vector3(this._tan.x, 0, this._tan.z)
    if (flatForward.lengthSq() < 1e-4) flatForward.set(0, 0, -1)
    flatForward.normalize()
    const baseYaw = Math.atan2(-flatForward.x, -flatForward.z)
    const quat = new THREE.Quaternion().setFromAxisAngle(this._worldUp, baseYaw + yawAngle)
    return { pos, quat }
  }

  public getAssetProgress(): UniverseAssetProgress {
    return this.assetManager.getProgress()
  }

  public subscribeAssetProgress(
    listener: (progress: UniverseAssetProgress) => void
  ): () => void {
    return this.assetManager.subscribeProgress(listener)
  }

  public recordExternalAsset(url: string, ok: boolean): void {
    this.assetManager.recordExternalAsset(url, ok)
  }

  /**
   * Preloads and decodes >= 25% of total universe asset bytes before entry
   * (Phoenix + core 2D backdrop + Home origin + immediate Gateway models),
   * ensuring zero pop-in on boot, then loads the remaining ~75% asynchronously.
   */
  public async preloadFirstEnvironment(
    renderer?: THREE.WebGLRenderer | null,
    camera?: THREE.PerspectiveCamera | null
  ): Promise<void> {
    if (renderer) this.rendererRef = renderer
    if (camera) this.cameraRef = camera

    if (!this.firstEnvPromise) {
      this.firstEnvPromise = (async () => {
        // Priority 0: Essential 2D cosmos sky, mountain silhouettes, valley mist & terrain
        const [cosmosSky, mountainsTex, mistTex, groundTex] = await Promise.all([
          this.loadTextureAsync('/assets/universe/2d/sky_cosmos_ridge.webp', 2, 0),
          this.loadTextureAsync('/assets/universe/2d/layer_tripura_mountains.webp', 3, 0),
          this.loadTextureAsync('/assets/universe/2d/layer_amber_mist.webp', 1, 0),
          this.loadTextureAsync('/assets/world/2.5d/ash_ground.webp', 1, 0),
        ])
        if (this.disposed) return

        if (cosmosSky) {
          this.skyCosmosMat.map = cosmosSky
          this.skyCosmosMat.needsUpdate = true
        }
        if (mountainsTex) {
          this.mountainRingMat.map = mountainsTex
          this.mountainRingMat.opacity = 0.82
          this.mountainRingMat.needsUpdate = true
        }
        if (mistTex) {
          for (const m of this.mistMats) {
            m.map = mistTex
            m.opacity = 0.28
            m.needsUpdate = true
          }
        }
        if (groundTex) {
          groundTex.wrapS = THREE.RepeatWrapping
          groundTex.wrapT = THREE.RepeatWrapping
          this.terrainMat.uniforms.uGroundTex.value = groundTex
          this.terrainMat.uniforms.uHasGroundTex.value = 1.0
        }

        // Priority 0: Home origin + immediate next-environment (About/passage) landmarks
        // Together with phoenix_v2.glb this fulfills >= 25% of total universe asset bytes.
        await Promise.all([
          this.ensureStationLoaded('home', 0),
          this.loadGltfCached('/assets/universe/sourced/ph_cliff_rock.glb', 0),
          this.loadGltfCached('/assets/universe/sourced/ph_boulder.glb', 0),
          this.loadGltfCached('/assets/universe/sourced/ph_wooden_lantern.glb', 0),
          this.loadGltfCached('/assets/universe/sourced/ph_lion_guardian.glb', 0),
          this.loadGltfCached('/assets/universe/blender/moksha_gateway_banner_frame.glb', 0),
          this.loadGltfCached('/assets/universe/blender/moksha_basalt_pedestal.glb', 0),
        ])
        if (this.disposed) return

        // Build all transition passages using already-loaded Priority 0 GLBs (zero extra bytes!)
        // so the Home -> About passage continuously exists before entry.
        await this.populatePassages(0)
        if (this.disposed) return

        // Freeze static world-locked transforms to eliminate per-frame matrix multiplications
        this.freezeStaticHierarchy(this.backdropGroup)
        this.freezeStaticHierarchy(this.passageGroup)
        this.freezeStaticHierarchy(this.indexGroup)

        // Pre-warm detached homeGroup shaders before entry (never flashes unfinished geometry)
        await this.prewarmDetachedGroup(this.homeGroup)
      })()
    }

    await this.firstEnvPromise
    if (!this.disposed && !this.progressiveStarted) {
      this.progressiveStarted = true
      if (import.meta.env.DEV && typeof window !== 'undefined') {
        ;(window as unknown as Record<string, unknown>).__MOKSHA_ASSET_DIAG__ = () =>
          this.getAssetDiagnostics()
      }
      void this.preloadSecondaryAndProgressive()
    }
  }

  private async preloadSecondaryAndProgressive(): Promise<void> {
    // Load remaining distant 2D horizons and all stations asynchronously in strict flight-path priority order
    const texturesTask = Promise.all([
      this.loadTextureAsync('/assets/universe/2d/sky_twilight_silhouettes.webp', 2, 2),
      this.loadTextureAsync('/assets/universe/2d/sky_golden_horizon.webp', 2, 3),
      this.loadTextureAsync('/assets/universe/2d/layer_festival_silhouette.webp', 1, 2),
    ]).then(([twilightSky, goldenSky, skylineTex]) => {
      if (this.disposed) return
      if (twilightSky) {
        this.skyTwilightMat.map = twilightSky
        this.skyTwilightMat.needsUpdate = true
      }
      if (goldenSky) {
        this.skyGoldenMat.map = goldenSky
        this.skyGoldenMat.needsUpdate = true
      }
      if (skylineTex) {
        for (const m of this.skylineMats) {
          m.map = skylineTex
          m.opacity = 0.56
          m.needsUpdate = true
        }
      }
    })

    const stationTasks = STATION_ORDER.slice(1).map((id, idx) =>
      this.ensureStationLoaded(id, idx + 1)
    )
    await Promise.all([texturesTask, ...stationTasks])
  }

  private freezeStaticHierarchy(root: THREE.Object3D): void {
    root.updateMatrixWorld(true)
    root.traverse((obj) => {
      if (obj !== root) {
        obj.matrixAutoUpdate = false
      }
    })
  }

  private commitStagingChildren(staging: THREE.Group, dest: THREE.Group): void {
    while (staging.children.length > 0) {
      const child = staging.children[0]
      dest.add(child)
      this.freezeStaticHierarchy(child)
    }
  }

  private ensureStationLoaded(id: UniverseStationId, priority = 4): Promise<void> {
    const existing = this.stationPromises.get(id)
    if (existing) {
      this.assetManager.boostStation(id, priority)
      return existing
    }

    const run = async () => {
      try {
        switch (id) {
          case 'home': {
            const staging = new THREE.Group()
            await this.populateHomeOrigin(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.homeGroup)
            break
          }
          case 'about': {
            const staging = new THREE.Group()
            await this.populateAboutGateway(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.aboutGroup)
            break
          }
          case 'events': {
            const staging = new THREE.Group()
            await this.populateEventsFestivalWorld(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.eventsGroup)
            break
          }
          case 'artists': {
            const staging = new THREE.Group()
            await this.populateArtistsCorridor(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.artistsGroup)
            break
          }
          case 'legacy': {
            const staging = new THREE.Group()
            await this.populateLegacyArchive(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.legacyGroup)
            break
          }
          case 'gallery': {
            const staging = new THREE.Group()
            await this.populateGalleryUniverse(priority, staging)
            if (this.disposed) return
            await this.prewarmDetachedGroup(staging)
            this.commitStagingChildren(staging, this.galleryGroup)
            break
          }
          case 'visit':
          case 'closing': {
            const visitStaging = new THREE.Group()
            const closingStaging = new THREE.Group()
            await this.populateVisitAndClosing(priority, visitStaging, closingStaging)
            if (this.disposed) return
            await Promise.all([
              this.prewarmDetachedGroup(visitStaging),
              this.prewarmDetachedGroup(closingStaging),
            ])
            this.commitStagingChildren(visitStaging, this.visitGroup)
            this.commitStagingChildren(closingStaging, this.closingGroup)
            this.stationReady.visit = true
            this.stationReady.closing = true
            break
          }
        }
        if (!this.disposed) {
          this.stationReady[id] = true
          if (import.meta.env.DEV) {
            const meta = UNIVERSE_STATIONS.find((s) => s.id === id)
            if (meta && id !== 'home' && Math.abs(this.lastProgress - meta.focusProgress) < 0.34) {
              this.lateLoadEvents.push({
                station: id,
                progress: this.lastProgress,
                focus: meta.focusProgress,
              })
            }
          }
        }
      } catch (err) {
        console.warn(`[FlightUniverseWorld] Station "${id}" load degraded:`, err)
        if (!this.disposed) {
          this.stationReady[id] = true
        }
      }
    }

    const promise = run()
    this.stationPromises.set(id, promise)
    if (id === 'visit') this.stationPromises.set('closing', promise)
    if (id === 'closing') this.stationPromises.set('visit', promise)
    return promise
  }

  private async populateHomeOrigin(priority = 0, target: THREE.Group = this.homeGroup): Promise<void> {
    const [firePit, boulder, pedestalTemplate] = await Promise.all([
      this.loadGltfCached('/assets/universe/sourced/ph_stone_fire_pit.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_boulder.glb', priority),
      this.loadGltfCached('/assets/universe/blender/moksha_basalt_pedestal.glb', priority),
    ])
    if (this.disposed) return

    // Subtle dark volcanic braziers & boulders set far down the valley ahead (keeping Home corners clean)
    for (const side of [-1, 1]) {
      if (boulder) {
        const b = boulder.clone()
        this.styleSourcedGroup(b, '#2e1f17', 0.16)
        b.position.set(side * 13.5, -7.0, -18.5)
        b.scale.setScalar(1.35)
        b.rotation.y = side * 0.8
        target.add(b)
      }
      if (firePit) {
        const fp = firePit.clone()
        this.styleSourcedGroup(fp, '#3d2a20', 0.2)
        fp.position.set(side * 10.6, -6.5, -16.0)
        fp.scale.setScalar(1.1)
        target.add(fp)
      }
    }

    // MOKSHA X Index billboard: an obsidian screen mounted on a basalt pillar,
    // standing roadside in the Home environment (replaces the floating HTML rail).
    const indexTex = createIndexBillboardTexture()
    this.createdTextures.push(indexTex)
    const monument = new THREE.Group()

    monument.add(this.createBasaltPedestal(pedestalTemplate, 2.4, 1.2, 2.4))

    const pillarGeo = new RoundedBoxGeometry(1.5, 2.8, 0.55, 3, 0.16)
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#17100B',
      roughness: 0.58,
      metalness: 0.32,
      envMapIntensity: 0.25,
    })
    this.disposables.push(pillarGeo)
    this.createdMaterials.push(pillarMat)
    const pillar = new THREE.Mesh(pillarGeo, pillarMat)
    pillar.position.y = 2.6
    monument.add(pillar)

    const boardW = 3.0
    const boardH = 3.75
    const boardGeo = new THREE.PlaneGeometry(boardW, boardH)
    const boardMat = new THREE.MeshBasicMaterial({ map: indexTex, toneMapped: true })
    this.disposables.push(boardGeo)
    this.createdMaterials.push(boardMat)
    const board = new THREE.Mesh(boardGeo, boardMat)
    board.position.set(0, 5.525, 0.34)
    board.userData.indexBillboard = true
    monument.add(board)

    const frameGeo = new RoundedBoxGeometry(boardW + 0.24, boardH + 0.24, 0.16, 3, 0.07)
    const frameMat = new THREE.MeshStandardMaterial({
      color: '#0D0906',
      roughness: 0.5,
      metalness: 0.45,
      envMapIntensity: 0.3,
    })
    this.disposables.push(frameGeo)
    this.createdMaterials.push(frameMat)
    const frame = new THREE.Mesh(frameGeo, frameMat)
    frame.position.set(0, 5.525, 0.2)
    monument.add(frame)

    const { pos, quat } = this.placeAlongStation(0.096, 6.0, -5.6, -0.26)
    monument.position.copy(pos)
    monument.quaternion.copy(quat)
    this.registerInteractiveBanner(monument, 'home', 'MOKSHA X Index', { openIndex: true })
    this.indexGroup.add(monument)
  }

  private getSharedObsidianMat(): THREE.MeshStandardMaterial {
    if (!this.sharedObsidianMat) {
      this.sharedObsidianMat = new THREE.MeshStandardMaterial({
        color: '#1b130e',
        roughness: 0.62,
        metalness: 0.28,
        envMapIntensity: 0.36,
      })
      this.createdMaterials.push(this.sharedObsidianMat)
    }
    return this.sharedObsidianMat
  }

  private getSharedBronzeMat(): THREE.MeshStandardMaterial {
    if (!this.sharedBronzeMat) {
      this.sharedBronzeMat = new THREE.MeshStandardMaterial({
        color: '#a88042',
        roughness: 0.35,
        metalness: 0.78,
        envMapIntensity: 0.58,
      })
      this.createdMaterials.push(this.sharedBronzeMat)
    }
    return this.sharedBronzeMat
  }

  private createBronzeFinial(scale = 1.0): THREE.Group {
    const grp = new THREE.Group()
    if (!this.sharedFinialGeo) {
      const profile = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.32, 0.04),
        new THREE.Vector2(0.24, 0.22),
        new THREE.Vector2(0.16, 0.56),
        new THREE.Vector2(0.22, 0.72),
        new THREE.Vector2(0.09, 1.15),
        new THREE.Vector2(0.0, 1.55),
      ]
      this.sharedFinialGeo = new THREE.LatheGeometry(profile, 12)
      this.disposables.push(this.sharedFinialGeo)
    }
    const spire = new THREE.Mesh(this.sharedFinialGeo, this.getSharedBronzeMat())
    spire.scale.setScalar(scale)
    grp.add(spire)
    return grp
  }

  private refineMonumentMeshes(
    root: THREE.Object3D,
    kind: 'artist' | 'legacy' | 'gallery' | 'horizon'
  ): void {
    if (kind === 'artist') {
      const finial = root.getObjectByName('Finial')
      if (finial) {
        const pos = finial.position.clone()
        finial.visible = false
        const sculpted = this.createBronzeFinial(0.85)
        sculpted.position.copy(pos)
        sculpted.position.y -= 0.15
        root.add(sculpted)
      }
      return
    }

    if (kind === 'legacy') {
      // Three.js GLTFLoader sanitizes dots in node names (e.g. CrownRing_5.2 -> CrownRing_52)
      root.traverse((obj) => {
        if (obj.name.startsWith('CrownRing_5') || obj.name.startsWith('CrownRing_52')) {
          obj.visible = false
        }
      })
      const spire = root.getObjectByName('Spire')
      if (spire) {
        const pos = spire.position.clone()
        spire.visible = false
        const sculpted = this.createBronzeFinial(1.05)
        sculpted.position.copy(pos)
        sculpted.position.y -= 0.25
        root.add(sculpted)
      }
      return
    }

    if (kind === 'horizon') {
      // Upgraded Blender GLB natively includes sculpted SunCrestOuter, SunCrestInner, SunCrestSpire & WingFins
      return
    }

    if (kind === 'gallery') {
      // Calm cornice & pilaster trim so Gallery top edge never blows out into harsh bloom
      const bronzeMat = new THREE.MeshStandardMaterial({
        color: '#9c7840',
        roughness: 0.38,
        metalness: 0.72,
        envMapIntensity: 0.48,
      })
      this.createdMaterials.push(bronzeMat)
      root.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return
        if (obj.name === 'Cornice' || obj.name.startsWith('PilasterGold_')) {
          ;(obj as THREE.Mesh).material = bronzeMat
        }
      })
    }
  }

  private async populateAboutGateway(priority = 1, target: THREE.Group = this.aboutGroup): Promise<void> {
    const [fortKit, lion, woodLantern, cliff, ironGate, pedestalTemplate, bannerFrameTemplate] =
      await Promise.all([
        this.loadGltfCached('/assets/universe/sourced/ph_fort_kit.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_lion_guardian.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_wooden_lantern.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_cliff_rock.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_iron_gate.glb', priority),
        this.loadGltfCached('/assets/universe/blender/moksha_basalt_pedestal.glb', priority),
        this.loadGltfCached('/assets/universe/blender/moksha_gateway_banner_frame.glb', priority),
      ])
    if (this.disposed) return

    // Placed at p = 0.188..0.21 so when docked at About (0.16), the Gateway stands majestically ahead
    for (const side of [-1, 1]) {
      if (cliff) {
        const c = cliff.clone()
        this.styleSourcedGroup(c, '#33231a', 0.16)
        const { pos, quat } = this.placeAlongStation(0.205, side * 19.5, -7.2, -side * 0.5)
        c.position.copy(pos)
        c.quaternion.copy(quat)
        c.scale.setScalar(1.25)
        target.add(c)
      }
      if (fortKit) {
        const towerNode = fortKit.getObjectByName('Fort_Tower')
        const gateNode = fortKit.getObjectByName('Fort_Gateway')
        if (towerNode) {
          const t = towerNode.clone()
          this.styleSourcedGroup(t, '#6a5040', 0.32)
          const { pos, quat } = this.placeAlongStation(0.208, side * 16.5, -6.0, -side * 0.25)
          t.position.copy(pos)
          t.quaternion.copy(quat)
          t.scale.setScalar(0.8)
          target.add(t)
        }
        if (gateNode) {
          const g = gateNode.clone()
          this.styleSourcedGroup(g, '#6a5040', 0.32)
          const { pos, quat } = this.placeAlongStation(0.192, side * 11.4, -5.8, -side * 0.38)
          g.position.copy(pos)
          g.quaternion.copy(quat)
          g.scale.setScalar(1.15)
          target.add(g)
        }
      }
      if (ironGate) {
        const ig = ironGate.clone()
        this.styleSourcedGroup(ig, '#6e523a', 0.36)
        const { pos, quat } = this.placeAlongStation(0.184, side * 13.6, -5.8, -side * 0.32)
        ig.position.copy(pos)
        ig.quaternion.copy(quat)
        ig.scale.setScalar(1.45)
        target.add(ig)
      }
      if (lion) {
        const ped = this.createBasaltPedestal(pedestalTemplate, 2.5, 1.5, 2.5)
        const l = lion.clone()
        this.styleSourcedGroup(l, '#8a6c56', 0.48)
        l.position.y = 1.5
        l.scale.setScalar(0.95)
        const holder = new THREE.Group()
        holder.add(ped, l)
        const { pos, quat } = this.placeAlongStation(0.188, side * 8.2, -6.0, -side * 0.42)
        holder.position.copy(pos)
        holder.quaternion.copy(quat)
        target.add(holder)
      }
      if (woodLantern) {
        const wl = woodLantern.clone()
        this.styleSourcedGroup(wl, '#85664c', 0.32)
        const { pos, quat } = this.placeAlongStation(0.186, side * 8.4, -5.8, 0)
        wl.position.copy(pos)
        wl.quaternion.copy(quat)
        wl.scale.setScalar(1.05)
        target.add(wl)
      }
    }

    // Carved obsidian & brushed-gold Gateway Banner Frame mounted at starboard Fort_Gateway
    const bannerTex = createArchitecturalBannerTexture({
      kicker: 'THE GATEWAY OF CULTURE',
      title: 'A DECADE AT NIT AGARTALA',
      subtitle: '10th Edition · Gymkhana & Board of Cultural Committee',
      width: 1536,
      height: 410,
    })
    this.createdTextures.push(bannerTex)
    const { pos, quat } = this.placeAlongStation(0.205, 3.8, 2.6, -0.22)
    if (bannerFrameTemplate) {
      const bf = bannerFrameTemplate.clone()
      this.styleSourcedGroup(bf, '#b89f86', 0.28)
      bf.position.copy(pos)
      bf.quaternion.copy(quat)
      bf.scale.setScalar(0.78)
      this.applyTextureToNamedMesh(bf, 'BannerSurface_About', bannerTex, 0.34, false)
      this.registerInteractiveBanner(bf, 'about', 'About — The Gateway of Culture')
      this.recordStationFocus('about', pos, 0.205, 12.2, 0.5)
      target.add(bf)
    }
  }

  private recordStationFocus(
    id: UniverseStationId,
    targetPos: THREE.Vector3,
    p: number,
    distBack = 11.5,
    yLift = 0.6
  ): void {
    this.sampleFrame(p)
    const camPos = targetPos
      .clone()
      .addScaledVector(this._tan, -distBack)
      .addScaledVector(this._right, targetPos.x >= 0 ? -1.4 : 1.4)
    camPos.y = Math.max(camPos.y + yLift, this._pt.y + 0.8)
    this.stationFocusFrames[id] = {
      pos: [camPos.x, camPos.y, camPos.z],
      lookAt: [targetPos.x, targetPos.y + 0.4, targetPos.z],
      fov: 40,
    }
  }

  private async populateEventsFestivalWorld(priority = 2, target: THREE.Group = this.eventsGroup): Promise<void> {
    const [stageTemplate, firePit, cliff] = await Promise.all([
      this.loadGltfCached('/assets/universe/blender/moksha_festival_stage.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_stone_fire_pit.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_cliff_rock.glb', priority),
    ])
    if (this.disposed) return

    // Positioned ahead of Events focus (0.32) so both Cultural Festival Stages flank the arena cleanly
    const stageConfigs: Array<{
      p: number
      lat: number
      yaw: number
      scale: number
      kicker: string
      title: string
      sub: string
      bannerLabel: string
      festivalTab: 'events' | 'competitions'
    }> = [
      {
        p: 0.376,
        lat: 6.4,
        yaw: -0.32,
        scale: 0.86,
        kicker: 'III · THE FESTIVAL WORLD',
        title: 'MAIN STAGE & ARENAS',
        sub: 'Pro-Nite · DJ Night · Comedy · Elegancia · Aaveg · Malhar',
        bannerLabel: 'Events — The Festival World',
        festivalTab: 'events',
      },
      {
        p: 0.394,
        lat: -9.8,
        yaw: 0.42,
        scale: 0.92,
        kicker: 'COMPETITIONS & GEAR',
        title: 'SIX ARENAS · EDITION MERCH',
        sub: 'Dance · Band Battle · Runway · Drama · Campus Collection',
        bannerLabel: 'Events — Competitions & Gear',
        festivalTab: 'competitions',
      },
    ]

    for (const cfg of stageConfigs) {
      if (cliff) {
        const c = cliff.clone()
        this.styleSourcedGroup(c, '#33231a', 0.16)
        const { pos, quat } = this.placeAlongStation(cfg.p, cfg.lat * 1.65, -7.2, cfg.yaw)
        c.position.copy(pos)
        c.quaternion.copy(quat)
        c.scale.setScalar(1.3)
        target.add(c)
      }
      if (stageTemplate) {
        const stage = stageTemplate.clone()
        this.styleSourcedGroup(stage, '#b89f86', 0.28)
        const { pos, quat } = this.placeAlongStation(cfg.p, cfg.lat, -5.8, cfg.yaw)
        stage.position.copy(pos)
        stage.quaternion.copy(quat)
        stage.scale.setScalar(cfg.scale)
        const bannerTex = createArchitecturalBannerTexture({
          kicker: cfg.kicker,
          title: cfg.title,
          subtitle: cfg.sub,
          width: 1536,
          height: 409,
        })
        this.createdTextures.push(bannerTex)
        this.applyTextureToNamedMesh(stage, 'BannerSurface_Events', bannerTex, 0.26, false)
        // Upgraded Blender GLB natively includes stepped dais, fluted columns, ember apron & 5-rib acoustic shell
        this.registerInteractiveBanner(stage, 'events', cfg.bannerLabel, {
          festivalTab: cfg.festivalTab,
        })
        if (cfg.p < 0.36) {
          this.recordStationFocus('events', pos.clone().add(new THREE.Vector3(0, 3.2, 0)), cfg.p, 14.5, 0.8)
        }
        target.add(stage)
      }
      if (firePit) {
        const fp = firePit.clone()
        this.styleSourcedGroup(fp, '#3d2a20', 0.2)
        const { pos, quat } = this.placeAlongStation(cfg.p - 0.015, cfg.lat * 0.65, -5.8, 0)
        fp.position.copy(pos)
        fp.quaternion.copy(quat)
        fp.scale.setScalar(1.15)
        target.add(fp)
      }
    }
  }

  private async populateArtistsCorridor(priority = 3, target: THREE.Group = this.artistsGroup): Promise<void> {
    const [monolithTemplate, statue, bust] = await Promise.all([
      this.loadGltfCached('/assets/universe/blender/moksha_artist_monolith.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_monument_statue.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_marble_bust.glb', priority),
    ])
    if (this.disposed) return

    const featured = HISTORICAL_ARTISTS.slice(0, 6)
    const portraitImgs = await Promise.all(
      featured.map((a) =>
        a.hasLocalPhoto && a.imageUrl ? this.loadHtmlImage(a.imageUrl, priority) : Promise.resolve(null)
      )
    )
    if (this.disposed) return

    // Span p = 0.506 .. 0.566 so front-left monolith is never clipped and corridor opens cleanly
    const entranceArchTex = createArchitecturalBannerTexture({
      kicker: 'IV · THE PERFORMANCE CORRIDOR',
      title: 'PAST HEADLINERS · 2012–2025',
      subtitle: '2026 Lineup TBA · NIT Agartala',
      width: 1536,
      height: 300,
    })
    this.createdTextures.push(entranceArchTex)
    {
      const { pos, quat } = this.placeAlongStation(0.520, 0, 3.05, 0)
      const bannerW = this.isMobileViewport ? 6.8 : 8.6
      const bannerH = this.isMobileViewport ? 1.33 : 1.68
      const archBannerGeo = new THREE.PlaneGeometry(bannerW, bannerH)
      const archBannerMat = new THREE.MeshStandardMaterial({
        map: entranceArchTex,
        emissiveMap: entranceArchTex,
        emissive: new THREE.Color('#ffe8c8'),
        emissiveIntensity: 0.18,
        roughness: 0.44,
        metalness: 0.08,
        envMapIntensity: 0.16,
      })
      const plinthGeo = new THREE.CylinderGeometry(0.62, 0.86, 1.15, 8)
      const archGoldMat = this.getSharedBronzeMat()
      const archObsidianMat = this.getSharedObsidianMat()
      this.disposables.push(archBannerGeo, plinthGeo)
      this.createdMaterials.push(archBannerMat)
      const headerGrp = new THREE.Group()
      headerGrp.position.copy(pos)
      headerGrp.quaternion.copy(quat)
      const board = new THREE.Mesh(archBannerGeo, archBannerMat)
      // Sculptural cantilevered twin bronze-and-obsidian crescent pylons cradling the banner
      for (const side of [-1, 1]) {
        const pylonCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 6.0, -8.55, -0.1),
          new THREE.Vector3(side * 6.65, -4.8, -0.25),
          new THREE.Vector3(side * 5.7, -1.6, -0.15),
          new THREE.Vector3(side * 4.35, 0.0, -0.04),
        ])
        const pylonCurveInner = new THREE.CatmullRomCurve3([
          new THREE.Vector3(side * 5.65, -8.55, 0.12),
          new THREE.Vector3(side * 6.15, -4.8, 0.0),
          new THREE.Vector3(side * 5.3, -1.8, 0.06),
          new THREE.Vector3(side * 4.25, -0.25, 0.08),
        ])
        const pylonOuterGeo = new THREE.TubeGeometry(pylonCurve, 24, 0.22, 8, false)
        const pylonInnerGeo = new THREE.TubeGeometry(pylonCurveInner, 22, 0.11, 6, false)
        this.disposables.push(pylonOuterGeo, pylonInnerGeo)
        const plinth = new THREE.Mesh(plinthGeo, archObsidianMat)
        plinth.position.set(side * 5.85, -8.55, -0.02)
        headerGrp.add(
          plinth,
          new THREE.Mesh(pylonOuterGeo, archObsidianMat),
          new THREE.Mesh(pylonInnerGeo, archGoldMat)
        )
      }
      headerGrp.add(board)
      this.registerInteractiveBanner(headerGrp, 'artists', 'Artists — Performance Corridor')
      target.add(headerGrp)
    }

    for (let i = 0; i < featured.length; i++) {
      const a = featured[i]
      const side = i % 2 === 0 ? -1 : 1
      const p = 0.506 + (i / (featured.length - 1)) * 0.06
      const lat = side * (11.2 + (i % 2) * 1.2)
      const yaw = -side * 0.46

      if (monolithTemplate) {
        const m = monolithTemplate.clone()
        this.styleSourcedGroup(m, '#b89f86', 0.28)
        this.refineMonumentMeshes(m, 'artist')
        const { pos, quat } = this.placeAlongStation(p, lat, -5.8, yaw)
        m.position.copy(pos)
        m.quaternion.copy(quat)
        m.scale.setScalar(1.05)

        const plaqueTex = createExhibitPlaqueTexture({
          kicker: `IV · ${a.editionLabel}`,
          title: a.name,
          subtitle: a.role,
          monogram: a.monogram,
          portrait: portraitImgs[i],
          treatment: a.portraitTreatment,
          width: 512,
          height: 877,
        })
        this.createdTextures.push(plaqueTex)
        this.applyTextureToNamedMesh(m, 'DisplaySurface_Artist', plaqueTex, 0.0, false, true)
        this.registerInteractiveBanner(m, 'artists', `Artists — ${a.name}`, { artistIndex: i })
        const groundRingGeo = new THREE.TorusGeometry(1.95, 0.06, 6, 32)
        groundRingGeo.rotateX(Math.PI * 0.5)
        this.disposables.push(groundRingGeo)
        const groundRing = new THREE.Mesh(groundRingGeo, this.getSharedBronzeMat())
        groundRing.position.y = 0.05
        m.add(groundRing)
        if (i === 1) {
          this.recordStationFocus('artists', pos.clone().add(new THREE.Vector3(0, 3.4, 0)), p, 12.5, 0.6)
        }
        target.add(m)
      }

      const sculpt = i % 2 === 0 ? statue : bust
      if (sculpt) {
        const s = sculpt.clone()
        this.styleSourcedGroup(s, '#6d5545', 0.32)
        const { pos, quat } = this.placeAlongStation(p + 0.008, side * 14.8, -5.8, -side * 0.35)
        s.position.copy(pos)
        s.quaternion.copy(quat)
        s.scale.setScalar(i % 2 === 0 ? 1.15 : 1.05)
        target.add(s)
      }
    }
  }

  private async populateLegacyArchive(priority = 4, target: THREE.Group = this.legacyGroup): Promise<void> {
    const [steleTemplate, candelabra, fortKit, lion, horseStatue, pedestalTemplate] =
      await Promise.all([
        this.loadGltfCached('/assets/universe/blender/moksha_archive_stele.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_brass_candelabra.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_fort_kit.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_lion_guardian.glb', priority),
        this.loadGltfCached('/assets/universe/sourced/ph_horse_statue.glb', priority),
        this.loadGltfCached('/assets/universe/blender/moksha_basalt_pedestal.glb', priority),
      ])
    if (this.disposed) return

    const milestones = [
      { roman: 'I', note: 'Inaugural Campus Edition' },
      { roman: 'IV', note: 'Vishal Dadlani · Sona Mohapatra' },
      { roman: 'VI', note: "2019 · Nikhil D'Souza" },
      { roman: 'IX', note: '2025 · Yashraj Headline' },
      { roman: 'X', note: '2026 · Decade of Culture' },
    ]

    for (let i = 0; i < milestones.length; i++) {
      const side = i % 2 === 0 ? -1 : 1
      const p = 0.642 + (i / (milestones.length - 1)) * 0.072
      const lat = side * 11.4
      const yaw = -side * 0.40

      if (steleTemplate) {
        const st = steleTemplate.clone()
        this.styleSourcedGroup(st, '#b89f86', 0.28)
        this.refineMonumentMeshes(st, 'legacy')
        const { pos, quat } = this.placeAlongStation(p, lat, -5.9, yaw)
        st.position.copy(pos)
        st.quaternion.copy(quat)
        st.scale.setScalar(0.92)
        const bannerTex = createArchitecturalBannerTexture({
          kicker: `V · EDITION ${milestones[i].roman}`,
          title: `MOKSHA ${milestones[i].roman}`,
          subtitle: milestones[i].note,
          width: 512,
          height: 1208,
        })
        this.createdTextures.push(bannerTex)
        this.applyTextureToNamedMesh(st, 'BannerSurface_Legacy', bannerTex, 0.32, false)
        const editionIdx = i === 0 ? 0 : i === 1 ? 3 : i === 2 ? 5 : i === 3 ? 8 : 9
        this.registerInteractiveBanner(st, 'legacy', `Legacy — MOKSHA ${milestones[i].roman}`, {
          legacyIndex: editionIdx,
        })
        if (i === 1) {
          this.recordStationFocus('legacy', pos.clone().add(new THREE.Vector3(0, 3.4, 0)), p, 12.5, 0.8)
        }
        target.add(st)
      }

      if (candelabra && i % 2 === 0) {
        const cb = candelabra.clone()
        this.styleSourcedGroup(cb, '#c89b58', 0.4, true)
        const { pos, quat } = this.placeAlongStation(p - 0.006, side * 9.0, -5.8, 0)
        cb.position.copy(pos)
        cb.quaternion.copy(quat)
        cb.scale.setScalar(1.0)
        target.add(cb)
      }
    }

    if (fortKit) {
      const wallNode = fortKit.getObjectByName('Fort_Wall')
      if (wallNode) {
        for (const side of [-1, 1]) {
          const w = wallNode.clone()
          this.styleSourcedGroup(w, '#60493b', 0.3)
          const { pos, quat } = this.placeAlongStation(0.678, side * 17.5, -5.9, -side * 0.25)
          w.position.copy(pos)
          w.quaternion.copy(quat)
          w.scale.setScalar(0.85)
          target.add(w)
        }
      }
    }
    if (lion) {
      const ped = this.createBasaltPedestal(pedestalTemplate, 2.5, 1.4, 2.5)
      const l = lion.clone()
      this.styleSourcedGroup(l, '#5b4436', 0.34)
      l.position.y = 1.4
      l.scale.setScalar(0.9)
      const holder = new THREE.Group()
      holder.add(ped, l)
      const { pos, quat } = this.placeAlongStation(0.672, 9.6, -5.9, -0.45)
      holder.position.copy(pos)
      holder.quaternion.copy(quat)
      target.add(holder)
    }
    if (horseStatue) {
      const ped = this.createBasaltPedestal(pedestalTemplate, 2.8, 1.4, 2.8)
      const hs = horseStatue.clone()
      this.styleSourcedGroup(hs, '#705845', 0.34)
      hs.position.y = 1.4
      hs.scale.setScalar(1.3)
      const holder = new THREE.Group()
      holder.add(ped, hs)
      const { pos, quat } = this.placeAlongStation(0.692, -9.8, -5.9, 0.45)
      holder.position.copy(pos)
      holder.quaternion.copy(quat)
      target.add(holder)
    }

    // Sculptural Decade Timeline Wave: twin brushed-gold bronze ribbons spanning MOKSHA I-X
    for (const side of [-1, 1]) {
      const wavePts: THREE.Vector3[] = []
      for (let s = 0; s <= 12; s++) {
        const u = s / 12
        const p = THREE.MathUtils.lerp(0.635, 0.720, u)
        const { pos } = this.placeAlongStation(p, side * (8.6 + Math.sin(u * Math.PI * 2) * 1.4), 2.8 + Math.sin(u * Math.PI * 3) * 0.75, 0)
        wavePts.push(pos)
      }
      const waveGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wavePts), 40, 0.09, 6, false)
      this.disposables.push(waveGeo)
      target.add(new THREE.Mesh(waveGeo, this.getSharedBronzeMat()))
    }
  }

  private async populateGalleryUniverse(priority = 5, target: THREE.Group = this.galleryGroup): Promise<void> {
    const [pavilionTemplate, bust, boulder, pedestalTemplate] = await Promise.all([
      this.loadGltfCached('/assets/universe/blender/moksha_gallery_pavilion.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_marble_bust.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_boulder.glb', priority),
      this.loadGltfCached('/assets/universe/blender/moksha_basalt_pedestal.glb', priority),
    ])
    if (this.disposed) return

    // Positioned ahead of Gallery focus (0.79) across p = 0.824 and 0.850 so walls sit fully framed
    const sets = [
      { p: 0.824, lat: 9.8, yaw: -0.38, photos: GALLERY_PHOTOS.slice(0, 3) },
      { p: 0.850, lat: -10.2, yaw: 0.40, photos: GALLERY_PHOTOS.slice(3, 6) },
    ]

    for (const s of sets) {
      if (boulder) {
        const b = boulder.clone()
        this.styleSourcedGroup(b, '#2e1f17', 0.16)
        const { pos, quat } = this.placeAlongStation(s.p, s.lat * 1.45, -6.2, 0)
        b.position.copy(pos)
        b.quaternion.copy(quat)
        b.scale.setScalar(1.4)
        target.add(b)
      }
      if (pavilionTemplate) {
        const pav = pavilionTemplate.clone()
        this.styleSourcedGroup(pav, '#b89f86', 0.28)
        this.refineMonumentMeshes(pav, 'gallery')
        const { pos, quat } = this.placeAlongStation(s.p, s.lat, -5.8, s.yaw)
        pav.position.copy(pos)
        pav.quaternion.copy(quat)
        pav.scale.setScalar(0.88)

        const bannerTex = createArchitecturalBannerTexture({
          kicker: 'VI · THE MEMORY UNIVERSE',
          title: 'NIT AGARTALA ARCHIVE FRAMES',
          width: 1536,
          height: 286,
        })
        this.createdTextures.push(bannerTex)
        this.applyTextureToNamedMesh(pav, 'BannerSurface_Gallery', bannerTex, 0.32, false)

        s.photos.forEach((ph, idx) => {
          const pTex = createExhibitPlaqueTexture({
            kicker: `${ph.category} · ${ph.edition}`,
            title: ph.title,
            subtitle: ph.caption,
            monogram: 'MKX',
            galleryCategory: ph.category,
            width: 512,
            height: 662,
          })
          this.createdTextures.push(pTex)
          this.applyTextureToNamedMesh(pav, `DisplaySurface_Gallery_${idx}`, pTex, 0.0, false, true)
        })
        this.registerInteractiveBanner(pav, 'gallery', 'Gallery — The Memory Universe')
        if (s.p < 0.83) {
          this.recordStationFocus('gallery', pos.clone().add(new THREE.Vector3(0, 3.2, 0)), s.p, 13.5, 0.8)
        }
        target.add(pav)
      }
      if (bust) {
        const ped = this.createBasaltPedestal(pedestalTemplate, 1.6, 1.35, 1.6)
        const bu = bust.clone()
        this.styleSourcedGroup(bu, '#9e8872', 0.42)
        bu.position.y = 1.35
        bu.scale.setScalar(0.95)
        const holder = new THREE.Group()
        holder.add(ped, bu)
        const { pos, quat } = this.placeAlongStation(s.p - 0.012, s.lat * 0.72, -5.8, s.yaw)
        holder.position.copy(pos)
        holder.quaternion.copy(quat)
        target.add(holder)
      }
    }
  }

  private async populateVisitAndClosing(
    priority = 6,
    visitTarget: THREE.Group = this.visitGroup,
    closingTarget: THREE.Group = this.closingGroup
  ): Promise<void> {
    const [sanctuaryTemplate, horizonTemplate, woodLantern] = await Promise.all([
      this.loadGltfCached('/assets/universe/blender/moksha_sanctuary_pavilion.glb', priority),
      this.loadGltfCached('/assets/universe/blender/moksha_horizon_arch.glb', priority),
      this.loadGltfCached('/assets/universe/sourced/ph_wooden_lantern.glb', priority),
    ])
    if (this.disposed) return

    // Sanctuary placed ahead of Visit focus (0.90) on starboard overlook so the full pavilion & sign fit cleanly
    if (sanctuaryTemplate) {
      const sanc = sanctuaryTemplate.clone()
      this.styleSourcedGroup(sanc, '#b89f86', 0.28)
      const { pos, quat } = this.placeAlongStation(0.954, 4.8, -5.8, -0.3)
      sanc.position.copy(pos)
      sanc.quaternion.copy(quat)
      sanc.scale.setScalar(0.76)

      // Upgraded Blender GLB natively includes stepped rotunda dais, 12-rib open lotus dome, chalice altar & ember bowl

      const bannerTex = createArchitecturalBannerTexture({
        kicker: 'VII · THE FINAL DESTINATION',
        title: 'NIT AGARTALA · TRIPURA',
        subtitle: 'Barjala, Jirania 799046 · Gymkhana & BCC',
        width: 1536,
        height: 406,
      })
      this.createdTextures.push(bannerTex)
      this.applyTextureToNamedMesh(sanc, 'BannerSurface_Visit', bannerTex, 0.34, false)
      this.registerInteractiveBanner(sanc, 'visit', 'Visit — NIT Agartala Sanctuary')
      this.recordStationFocus('visit', pos.clone().add(new THREE.Vector3(0, 3.0, 0)), 0.954, 13.0, 0.8)
      visitTarget.add(sanc)
    }

    for (const side of [-1, 1]) {
      if (woodLantern) {
        const wl = woodLantern.clone()
        this.styleSourcedGroup(wl, '#85664c', 0.32)
        const { pos, quat } = this.placeAlongStation(0.918, side * 9.0, -5.8, 0)
        wl.position.copy(pos)
        wl.quaternion.copy(quat)
        wl.scale.setScalar(1.1)
        visitTarget.add(wl)
      }
    }

    // Stationary Horizon Grand Arch planted far ahead at the Closing Horizon (+44m ahead of end)
    // so the entire Arch + keystone banner frame the Phoenix comfortably under the navbar.
    if (horizonTemplate) {
      const arch = horizonTemplate.clone()
      this.styleSourcedGroup(arch, '#a8844c', 0.36, true)
      this.refineMonumentMeshes(arch, 'horizon')
      // Upgraded Blender GLB natively includes battered pylons, integrated 4-tier Phoenix-wing fins & sculpted SunCrest
      const { pos, quat } = this.placeAlongStation(1.0, 0, -6.2, 0)
      pos.addScaledVector(this._tan, 34.0)
      arch.position.copy(pos)
      arch.quaternion.copy(quat)
      arch.scale.setScalar(1.04)
      const hTex = createArchitecturalBannerTexture({
        kicker: 'THE PHOENIX HORIZON',
        title: 'EXPERIENCE MOKSHA X',
        subtitle: 'Rises From The Ashes · 10th Edition',
        width: 1536,
        height: 264,
      })
      this.createdTextures.push(hTex)
      this.applyTextureToNamedMesh(arch, 'BannerSurface_Horizon', hTex, 0.34, false)
      this.registerInteractiveBanner(arch, 'closing', 'Horizon — Experience MOKSHA X')
      this.recordStationFocus('closing', pos.clone().add(new THREE.Vector3(0, 4.2, 0)), 1.0, 18.0, 1.0)
      closingTarget.add(arch)
    }
  }

  private sampleFrame(progress: number): void {
    getUniverseSplinePoint(progress, this._pt)
    getUniverseSplineTangent(progress, this._tan)
    const upRef = Math.abs(this._tan.y) > 0.92 ? this._altUp : this._worldUp
    this._right.crossVectors(this._tan, upRef).normalize()
    this._up.crossVectors(this._right, this._tan).normalize()
  }

  public setPixelRatio(dpr: number): void {
    this.splineDustMat.uniforms.uPixelRatio.value = Math.min(dpr, 2)
  }

  public setQualityScale(scale: number, cullWindow?: number): void {
    this.qualityScale = THREE.MathUtils.clamp(scale, 0.45, 1.0)
    if (typeof cullWindow === 'number' && Number.isFinite(cullWindow)) {
      this.cullWindow = THREE.MathUtils.clamp(cullWindow, 0.25, 0.42)
    }
    this.splineDustGeo.setDrawRange(
      0,
      Math.max(40, Math.round(this.splineDustMaxCount * this.qualityScale))
    )
  }

  public update(
    time: number,
    weights: UniverseEnvWeights,
    speedNorm: number,
    _camera: THREE.PerspectiveCamera,
    _calmMode: boolean,
    progress = 1
  ): void {
    const worldReveal = THREE.MathUtils.smoothstep(progress, 0.03, 0.085)
    const worldVisible = worldReveal > 0.01
    this.backdropGroup.visible = worldVisible
    this.passageGroup.visible = worldVisible
    this.indexGroup.visible = worldVisible

    if (!worldVisible) {
      this.homeGroup.visible = false
      this.aboutGroup.visible = false
      this.eventsGroup.visible = false
      this.artistsGroup.visible = false
      this.legacyGroup.visible = false
      this.galleryGroup.visible = false
      this.visitGroup.visible = false
      this.closingGroup.visible = false
      this.splineDustMat.uniforms.uTime.value = time
      this.splineDustMat.uniforms.uIntensity.value = (0.30 + speedNorm * 0.38) * this.qualityScale
      return
    }

    if (Math.abs(progress - this.lastProgress) > 0.0005) {
      this.scrollDirection = progress >= this.lastProgress ? 'forward' : 'reverse'
    }
    this.lastProgress = progress

    // Keep passages visible beyond the adaptive atmospheric fog wall
    // so arches emerge smoothly out of haze while culling distant off-screen segments.
    for (let i = 0; i < this.passageSegments.length; i++) {
      const seg = this.passageSegments[i]
      seg.group.visible = Math.abs(progress - seg.p) <= this.cullWindow
    }

    const dawnBlend = Math.min(1, weights.closing * 1.15 + weights.visit * 0.35)
    const twilightBlend = Math.min(1, (weights.artists + weights.legacy + weights.gallery) * 0.55)
    const nextCosmosOp = this.skyCosmosMat.map
      ? Math.max(0.22, (1.0 - dawnBlend * 0.78) * 0.72) * worldReveal
      : 0.0
    if (Math.abs(this.skyCosmosMat.opacity - nextCosmosOp) > 0.002) {
      this.skyCosmosMat.opacity = nextCosmosOp
    }
    const nextTwilightOp = this.skyTwilightMat.map
      ? twilightBlend * (1.0 - dawnBlend) * 0.48 * worldReveal
      : 0.0
    if (Math.abs(this.skyTwilightMat.opacity - nextTwilightOp) > 0.002) {
      this.skyTwilightMat.opacity = nextTwilightOp
    }
    const nextGoldenOp = this.skyGoldenMat.map ? dawnBlend * 0.68 * worldReveal : 0.0
    if (Math.abs(this.skyGoldenMat.opacity - nextGoldenOp) > 0.002) {
      this.skyGoldenMat.opacity = nextGoldenOp
    }
    if (this.mountainRingMat.map) {
      const nextMountainOp = 0.82 * worldReveal
      if (Math.abs(this.mountainRingMat.opacity - nextMountainOp) > 0.002) {
        this.mountainRingMat.opacity = nextMountainOp
      }
    }
    const nextMistOp = 0.28 * worldReveal
    for (const m of this.mistMats) {
      if (m.map && Math.abs(m.opacity - nextMistOp) > 0.002) m.opacity = nextMistOp
    }
    const nextSkylineOp = 0.56 * worldReveal
    for (const m of this.skylineMats) {
      if (m.map && Math.abs(m.opacity - nextSkylineOp) > 0.002) m.opacity = nextSkylineOp
    }
    this.terrainMat.uniforms.uDawnBlend.value = dawnBlend

    // Predict upcoming stations along BOTH forward & reverse scroll direction
    let activeIdx = 0
    for (let i = UNIVERSE_STATIONS.length - 1; i >= 0; i--) {
      if (progress >= UNIVERSE_STATIONS[i].start) {
        activeIdx = i
        break
      }
    }
    const dir = this.scrollDirection === 'forward' ? 1 : -1
    const curId = STATION_ORDER[activeIdx] ?? 'home'
    const next1 = STATION_ORDER[activeIdx + dir] ?? null
    const next2 = STATION_ORDER[activeIdx + dir * 2] ?? null
    const prev1 = STATION_ORDER[activeIdx - dir] ?? null
    this.currentStationId = curId
    this.nextStationId = next1

    let waitingForUpcoming = false
    if (!this.stationReady[curId]) {
      waitingForUpcoming = true
      void this.ensureStationLoaded(curId, 0)
    }
    if (next1 && !this.stationReady[next1]) {
      waitingForUpcoming = true
      void this.ensureStationLoaded(next1, 0)
    }
    if (next2 && !this.stationReady[next2]) void this.ensureStationLoaded(next2, 1)
    if (prev1 && !this.stationReady[prev1]) void this.ensureStationLoaded(prev1, 1)
    this.waitingForUpcoming = waitingForUpcoming

    // Wide visibility window strictly beyond the adaptive fog wall — ZERO pop-in.
    const updateStationVis = (id: UniverseStationId, grp: THREE.Group, focusProgress: number) => {
      const shouldShow = this.stationReady[id] && Math.abs(progress - focusProgress) <= this.cullWindow
      grp.visible = shouldShow
      const targetFade = shouldShow ? 1 : 0
      this.stationFade[id] += (targetFade - this.stationFade[id]) * 0.14
    }

    updateStationVis('home', this.homeGroup, 0.0)
    updateStationVis('about', this.aboutGroup, 0.165)
    updateStationVis('events', this.eventsGroup, 0.32)
    updateStationVis('artists', this.artistsGroup, 0.495)
    updateStationVis('legacy', this.legacyGroup, 0.645)
    updateStationVis('gallery', this.galleryGroup, 0.79)
    updateStationVis('visit', this.visitGroup, 0.9)
    updateStationVis('closing', this.closingGroup, 0.992)

    // Passage mist curtains stay subtle when ready, and smoothly thicken when fast-scrolling ahead of loads
    const targetVeilOpacity = (waitingForUpcoming ? 0.68 : 0.18) * worldReveal
    for (const vm of this.passageVeilMats) {
      const curOp = vm.uniforms.uOpacity.value as number
      vm.uniforms.uOpacity.value = curOp + (targetVeilOpacity - curOp) * 0.12
      vm.uniforms.uTime.value = time
    }

    this.splineDustMat.uniforms.uTime.value = time
    this.splineDustMat.uniforms.uIntensity.value = (0.30 + speedNorm * 0.38) * this.qualityScale
  }

  public dispose(): void {
    this.disposed = true
    this.assetManager.dispose()
    const seenGeos = new Set<THREE.BufferGeometry>()
    const seenMats = new Set<THREE.Material>()
    const seenTexs = new Set<THREE.Texture>()

    const collectGroup = (root: THREE.Object3D) => {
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
            for (const t of [std.map, std.emissiveMap, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap]) {
              if (t && !seenTexs.has(t)) {
                seenTexs.add(t)
                t.dispose()
              }
            }
            mat.dispose()
          }
        }
      })
    }

    collectGroup(this.group)

    for (const d of this.disposables) d.dispose()
    for (const m of this.createdMaterials) {
      if (!seenMats.has(m)) m.dispose()
    }
    for (const t of this.createdTextures) {
      if (!seenTexs.has(t)) t.dispose()
    }
    this.disposables.length = 0
    this.createdMaterials.length = 0
    this.styledMaterialCache.clear()
    this.passageSegments.length = 0
    this.createdTextures.length = 0
    this.group.clear()
  }
}

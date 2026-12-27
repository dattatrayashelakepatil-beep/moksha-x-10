import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { RotateCcw } from 'lucide-react'
import { devicePerformanceManager } from '../engine/DevicePerformanceManager'
import {
  hasCompletedAwakeningVisit,
  markAwakeningVisitCompleted,
  resolveLoaderVisualStrategy,
} from '../engine/loadingMediaPolicy'
import { soundEngine } from '../engine/SoundEngine'
import type { EngineLoadState } from '../engine/types'
import { MokshaButton } from './ui/MokshaButton'

interface CinematicLoaderProps {
  loadState: EngineLoadState
  onRetry: () => void
  onDismissFallback: () => void
  /** Optional override for reduced-motion verification mode */
  forceReducedMotion?: boolean
  /** Notifies engine when the opaque loader covers the canvas so asset load has full GPU/CPU priority */
  onOpaqueChange?: (opaque: boolean) => void
  /** Highlights openworld sanctuary/crystal milestones when entering Rises From The Ashes */
  isOpenworld?: boolean
}

// 14 deterministic, ultra-lightweight ash specks (strictly < 20 animated DOM nodes total)
const ASH_SPECKS: ReadonlyArray<{
  left: string
  top: string
  size: number
  dx: string
  dur: string
  delay: string
  warm: boolean
}> = [
  { left: '14%', top: '62%', size: 2, dx: '14px', dur: '7.2s', delay: '0s', warm: false },
  { left: '24%', top: '74%', size: 2, dx: '-10px', dur: '8.4s', delay: '-2.1s', warm: false },
  { left: '34%', top: '54%', size: 2, dx: '12px', dur: '6.8s', delay: '-4.0s', warm: true },
  { left: '43%', top: '68%', size: 3, dx: '-8px', dur: '7.6s', delay: '-1.3s', warm: true },
  { left: '52%', top: '58%', size: 2, dx: '10px', dur: '6.4s', delay: '-3.2s', warm: true },
  { left: '61%', top: '70%', size: 2, dx: '-12px', dur: '8.1s', delay: '-0.8s', warm: true },
  { left: '72%', top: '56%', size: 2, dx: '15px', dur: '7.4s', delay: '-2.7s', warm: false },
  { left: '84%', top: '66%', size: 2, dx: '-14px', dur: '8.8s', delay: '-5.1s', warm: false },
  { left: '19%', top: '42%', size: 2, dx: '11px', dur: '7.9s', delay: '-1.9s', warm: false },
  { left: '38%', top: '38%', size: 2, dx: '-9px', dur: '7.1s', delay: '-4.6s', warm: true },
  { left: '58%', top: '40%', size: 2, dx: '9px', dur: '6.9s', delay: '-2.4s', warm: true },
  { left: '77%', top: '44%', size: 2, dx: '-11px', dur: '8.2s', delay: '-3.8s', warm: false },
  { left: '48%', top: '78%', size: 2, dx: '8px', dur: '7.5s', delay: '-0.5s', warm: true },
  { left: '66%', top: '80%', size: 2, dx: '-10px', dur: '8.6s', delay: '-4.2s', warm: false },
]

function formatSubtleStage(stage: string, phase: EngineLoadState['phase']): string {
  if (phase === 'error') return 'Connection interrupted'
  if (stage) return stage
  if (phase === 'void' || phase === 'energy') return 'Preparing the Phoenix Universe'
  if (phase === 'reconstruct') return 'Preparing Horizon & Home Origin'
  if (phase === 'ignite' || phase === 'ready') return 'Entering the Phoenix Universe'
  return 'Preparing the Phoenix Universe'
}

/**
 * THE AWAKENING — Ultra-Lightweight CSS-Only "Ashes to Ember" Loading Screen.
 *
 * Zero Three.js, zero WebGL, zero Canvas 2D, zero JS animation loops, zero blur
 * or box-shadow animations, and strictly <= 15 animated DOM nodes using only
 * CSS transform and opacity so PhoenixEngine has full CPU/GPU priority.
 */
export function CinematicLoader({
  loadState,
  onRetry,
  onDismissFallback,
  forceReducedMotion = false,
  onOpaqueChange,
}: CinematicLoaderProps) {
  const [systemReducedMotion, setSystemReducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })
  const reducedMotion = forceReducedMotion || systemReducedMotion

  const [tier, setTier] = useState(() => devicePerformanceManager.getProfile().tier)
  const [isRepeatVisit] = useState(() => hasCompletedAwakeningVisit())
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  )

  const capabilities = useMemo(() => devicePerformanceManager.getCapabilities(), [])
  const strategy = useMemo(
    () =>
      resolveLoaderVisualStrategy({
        tier,
        reducedMotion,
        saveData: capabilities.saveData,
        isRepeatVisit,
      }),
    [tier, reducedMotion, capabilities.saveData, isRepeatVisit]
  )

  const [exiting, setExiting] = useState(false)
  const [unmounted, setUnmounted] = useState(false)
  const climaxTriggeredRef = useRef(false)

  // Keep tier in sync with DevicePerformanceManager
  useEffect(() => {
    return devicePerformanceManager.subscribe((profile) => {
      setTier(profile.tier)
    })
  }, [])

  // Pause decorative CSS animations automatically when browser tab is hidden
  useEffect(() => {
    const onVis = () => setTabHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // Track OS prefers-reduced-motion changes
  useEffect(() => {
    if (forceReducedMotion) return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setSystemReducedMotion(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [forceReducedMotion])

  // Notify parent when opaque loader covers the viewport
  useEffect(() => {
    onOpaqueChange?.(!exiting && !unmounted)
  }, [exiting, unmounted, onOpaqueChange])

  // Transition immediately when real assets & shaders are ready (zero artificial delay)
  useEffect(() => {
    if (!loadState.ready || climaxTriggeredRef.current || unmounted) return undefined
    climaxTriggeredRef.current = true
    markAwakeningVisitCompleted()
    soundEngine.playAwakeningClimax()
    setExiting(true)

    const unmountTimer = window.setTimeout(() => {
      setUnmounted(true)
    }, strategy.transitionMs)

    return () => window.clearTimeout(unmountTimer)
  }, [loadState.ready, strategy.transitionMs, unmounted])

  if (unmounted) return null

  const subtleStage = formatSubtleStage(loadState.stage, loadState.phase)
  const clampedProgress = Math.max(0, Math.min(100, Math.round(loadState.progress)))
  const visibleAsh = strategy.ashCount > 0 ? ASH_SPECKS.slice(0, strategy.ashCount) : []

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="MOKSHA X — The 10th Edition"
      data-loader-mode={strategy.mode}
      data-loader-exiting={exiting ? 'true' : 'false'}
      style={{ transitionDuration: `${strategy.transitionMs}ms` }}
      className={`fixed inset-0 z-[100] flex flex-col justify-between overflow-hidden bg-[#080604] px-5 sm:px-8 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] select-none transition-opacity ease-out ${
        tabHidden ? 'moksha-loader-paused' : ''
      } ${exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
    >
      {/* LAYER 1: Sparse CSS-only drifting ash specks (0..14 nodes, transform + opacity only) */}
      {visibleAsh.length > 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {visibleAsh.map((speck, idx) => (
            <span
              key={idx}
              className={`moksha-ash-anim absolute rounded-full ${
                speck.warm ? 'bg-[#E8C98D]' : 'bg-[#B6A28E]'
              }`}
              style={
                {
                  left: speck.left,
                  top: speck.top,
                  width: `${speck.size}px`,
                  height: `${speck.size}px`,
                  '--ash-dx': speck.dx,
                  '--ash-dur': speck.dur,
                  '--ash-delay': speck.delay,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* LAYER 2: Restrained animated Phoenix-inspired emblem + softly breathing amber core */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <div
          className="relative flex items-center justify-center"
          style={{ transform: 'translateY(-10%)' }}
        >
          <div
            className={`h-56 w-56 rounded-full ${
              strategy.emberPulse ? 'moksha-ember-anim' : 'opacity-75'
            }`}
            style={{
              background:
                'radial-gradient(circle, rgba(255,240,214,0.20) 0%, rgba(217,92,24,0.16) 28%, rgba(8,6,4,0) 70%)',
            }}
          />
          <svg
            viewBox="0 0 220 110"
            className="absolute w-48 sm:w-56 h-auto text-[#E8C98D]/85"
            fill="none"
          >
            {/* Left sweeping wing */}
            <path
              d="M108 66 C86 58, 56 38, 18 22 C44 40, 68 58, 92 70 C74 66, 52 56, 32 48 C54 64, 78 76, 102 79"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
            {/* Right sweeping wing */}
            <path
              d="M112 66 C134 58, 164 38, 202 22 C176 40, 152 58, 128 70 C146 66, 168 56, 188 48 C166 64, 142 76, 118 79"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
            {/* Central Phoenix crest & spire */}
            <path
              d="M110 86 L110 30 M103 44 L110 30 L117 44"
              stroke="#FFC15A"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="110" cy="64" r="3" fill="#FFF0D6" />
          </svg>
        </div>
      </div>

      {/* TOP BAR: Skip only available once essential 25% preload is ready */}
      <header className="relative z-10 flex items-center justify-end min-h-[32px]">
        {loadState.ready && (
          <button
            type="button"
            onClick={() => {
              markAwakeningVisitCompleted()
              onDismissFallback()
            }}
            className="pointer-events-auto rounded-full border border-[#E8C98D]/25 bg-[#080604] px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-[#E8C98D]/85 transition-colors duration-200 hover:border-[#E8C98D]/60 hover:text-[#FFF0D6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8C98D]"
          >
            Skip
          </button>
        )}
      </header>

      {/* BOTTOM MINIMAL IDENTITY, HAIRLINE PROGRESS BAR & REAL WEIGHTED READOUT */}
      <footer className="relative z-10 mx-auto flex w-full max-w-md flex-col items-center text-center pb-4 sm:pb-7">
        <h1 className="font-display text-3xl sm:text-5xl tracking-[0.26em] text-[#FFF0D6]">
          MOKSHA <span className="text-[#FFC15A]">X</span>
        </h1>
        <p className="mt-2 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.32em] text-[#E8C98D]/80">
          The 10th Edition · A Decade of Culture
        </p>

        {/* Refined 1px golden hairline progress indicator (GPU scaleX only) */}
        <div className="mt-7 w-full">
          <div
            role="progressbar"
            aria-valuenow={clampedProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Initial asset preload progress"
            className="relative h-px w-full overflow-hidden bg-[#A98743]/28"
          >
            <div
              className="h-full w-full origin-left bg-gradient-to-r from-[#D95C18] via-[#FFC15A] to-[#FFF0D6] transition-transform duration-300 ease-out"
              style={{ transform: `scaleX(${clampedProgress / 100})` }}
            />
          </div>

          <div className="mt-3 flex items-center justify-between gap-3 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.18em]">
            <span className="text-[#D8C5A5]/85 truncate">{subtleStage}</span>
            <span className="text-[#FFC15A] tabular-nums shrink-0">{clampedProgress}%</span>
          </div>

          {typeof loadState.universePercent === 'number' && (
            <p className="mt-1.5 font-mono text-[9px] sm:text-[10px] uppercase tracking-[0.22em] text-[#A98743]/75 tabular-nums">
              Universe Preload · {loadState.universePercent}% of Library (25% Entry Gate)
            </p>
          )}
        </div>

        {/* Preserved error recovery & retry (never bypasses missing essential assets) */}
        {loadState.error && !loadState.ready && (
          <div className="mt-5 flex flex-col items-center gap-3">
            <p className="max-w-sm text-sm text-[#E9E1CC]">{loadState.error}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <MokshaButton
                variant="primary"
                size="md"
                onClick={onRetry}
                className="uppercase tracking-[0.1em]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry Awakening</span>
              </MokshaButton>
            </div>
          </div>
        )}
      </footer>
    </div>
  )
}

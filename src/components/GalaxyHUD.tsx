import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  Search,
  Video,
  X,
} from 'lucide-react';
import {
  CENTRAL_BLACK_HOLE,
  SPECTRAL_CLASSES,
  SPECTRAL_ORDER,
} from '../physics/stellarCatalogue';
import {
  NotableSystem,
  ScaleBarInfo,
  VisualToggles,
} from '../types/astronomy';

interface GalaxyHUDProps {
  simTimeMyr: number;
  timeSpeed: number;
  isPaused: boolean;
  toggles: VisualToggles;
  scaleBar: ScaleBarInfo;
  introPlaying: boolean;
  introProgress: number;
  activeSystem: NotableSystem | null;
  notableSystems: NotableSystem[];
  onTimeSpeedChange: (myrPerSec: number) => void;
  onTogglePause: () => void;
  onToggleLayer: (key: keyof VisualToggles) => void;
  onSkipIntro: () => void;
  onReplayFlight: () => void;
  onResetView: () => void;
  onReturnToGalaxy: () => void;
  onSelectSystem: (systemId: string) => void;
  onSelectBlackHole: () => void;
}

/**
 * Maps linear slider [0..1] to time speed [0..100] Myr/s quadratically so
 * both slow drift (0.5–5 Myr/s) and fast differential rotation (20–100 Myr/s)
 * feel responsive and precise.
 */
function sliderToSpeed(v: number): number {
  if (v <= 0.005) return 0;
  return Number((Math.pow(v, 2.2) * 100).toFixed(2));
}

function speedToSlider(speed: number): number {
  if (speed <= 0) return 0;
  return Math.pow(Math.min(100, speed) / 100, 1 / 2.2);
}

function formatSpeed(speed: number, paused: boolean): string {
  if (paused || speed <= 0.005) return 'Paused';
  if (speed < 1) return `${speed.toFixed(2)} Myr/s`;
  if (speed < 10) return `${speed.toFixed(1)} Myr/s`;
  return `${Math.round(speed)} Myr/s`;
}

export const GalaxyHUD: React.FC<GalaxyHUDProps> = ({
  simTimeMyr,
  timeSpeed,
  isPaused,
  toggles,
  scaleBar,
  introPlaying,
  introProgress,
  activeSystem,
  notableSystems,
  onTimeSpeedChange,
  onTogglePause,
  onToggleLayer,
  onSkipIntro,
  onReplayFlight,
  onResetView,
  onReturnToGalaxy,
  onSelectSystem,
  onSelectBlackHole,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matches = notableSystems.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.catalogueCode.toLowerCase().includes(q) ||
        s.star.spectralSubtype.toLowerCase().includes(q) ||
        s.star.region.toLowerCase().includes(q)
    );
    const includeBh =
      !q ||
      'sagittarius a*'.includes(q) ||
      'black hole'.includes(q) ||
      'galactic centre'.includes(q);
    return { systems: matches.slice(0, 12), includeBh };
  }, [notableSystems, searchQuery]);

  const toggleItems: Array<{ key: keyof VisualToggles; label: string }> = [
    { key: 'dust', label: 'Dust' },
    { key: 'nebulae', label: 'Nebulae' },
    { key: 'orbitLines', label: 'Orbit lines' },
    { key: 'labels', label: 'Labels' },
    { key: 'bloom', label: 'Bloom' },
  ];

  const sliderVal = isPaused ? 0 : speedToSlider(timeSpeed);

  return (
    <>
      {/* TOP-LEFT: Minimal Title, Simulated Time & Dynamic Scale Bar */}
      <header className="fixed top-4 left-4 z-20 pointer-events-none flex flex-col gap-2 max-w-[calc(100vw-2rem)]">
        <div className="pointer-events-auto inline-flex flex-col gap-1.5 rounded-xl bg-[#070c17]/88 border border-slate-800/80 shadow-[0_8px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] px-4 py-2.5">
          <div className="flex items-center gap-3">
            <h1 className="text-sm md:text-[15px] font-semibold tracking-tight text-white whitespace-nowrap">
              Galaxy from Real Orbital Physics
            </h1>
            {activeSystem && (
              <button
                type="button"
                onClick={onReturnToGalaxy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-medium text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Return to galaxy</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span>Simulated time</span>
              <span className="font-mono-tabular font-medium text-slate-100">
                {simTimeMyr.toFixed(1)} Myr
              </span>
            </div>

            <span className="text-slate-600" aria-hidden="true">·</span>

            {/* Dynamic Zoom Scale Bar */}
            <div className="flex items-center gap-2 whitespace-nowrap" aria-label="Scale bar">
              <div
                className="relative h-2 border-b border-l border-r border-sky-300/80 transition-[width] duration-150"
                style={{ width: `${scaleBar.pixelWidth}px` }}
              />
              <span className="font-mono-tabular text-slate-200">{scaleBar.label}</span>
            </div>

            {activeSystem && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-sky-300 font-medium whitespace-nowrap">
                  {activeSystem.name} system
                </span>
              </>
            )}
          </div>
        </div>
      </header>

      {/* TOP-RIGHT: Search Box & Camera Flight Controls */}
      <div className="fixed top-4 right-4 z-30 flex items-center gap-2">
        {/* Search named systems */}
        <div className="relative">
          <div className="flex items-center rounded-lg bg-[#070c17]/90 border border-slate-700/75 focus-within:border-sky-400/70 shadow-[0_8px_24px_rgba(0,0,0,0.45)] px-2.5 h-9 w-[195px] md:w-[232px] transition-colors">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-2" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 160)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search named systems…"
              aria-label="Search named star systems"
              className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="text-slate-400 hover:text-slate-200 p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {searchOpen && (
            <div className="absolute right-0 mt-1.5 w-[276px] max-h-[320px] overflow-y-auto sci-scroll rounded-xl bg-[#070c17]/96 border border-slate-700/80 shadow-[0_18px_40px_rgba(0,0,0,0.72)] py-1.5">
              {searchResults.includeBh && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSearchOpen(false);
                    setSearchQuery('');
                    onSelectBlackHole();
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-800/75 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-amber-200 truncate">
                      {CENTRAL_BLACK_HOLE.name}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Supermassive black hole · Galactic centre
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                    0 ly
                  </span>
                </button>
              )}

              {searchResults.systems.map((sys) => (
                <button
                  key={sys.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSearchOpen(false);
                    setSearchQuery('');
                    onSelectSystem(sys.id);
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-800/75 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: sys.star.colourHex }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-100 truncate">
                        {sys.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {sys.star.spectralSubtype} · {sys.planets.length} planets
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                    {Math.round(sys.star.orbit.radiusKly).toLocaleString('en-GB')} kly
                  </span>
                </button>
              ))}

              {!searchResults.includeBh && searchResults.systems.length === 0 && (
                <div className="px-3 py-4 text-xs text-slate-400 text-center">
                  No matching star systems found.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Intro Skip OR Replay / Reset buttons */}
        {introPlaying ? (
          <button
            type="button"
            onClick={onSkipIntro}
            className="relative overflow-hidden h-9 px-3.5 rounded-lg bg-[#070c17]/92 hover:bg-slate-800/90 border border-sky-400/50 text-xs font-medium text-sky-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" />
            <span>Skip intro</span>
            <span
              className="absolute bottom-0 left-0 h-[2px] bg-sky-400 transition-[width] duration-150"
              style={{ width: `${Math.round(introProgress * 100)}%` }}
            />
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onReplayFlight}
              className="h-9 px-3 rounded-lg bg-[#070c17]/90 hover:bg-slate-800/90 border border-slate-700/75 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden sm:inline">Replay flight</span>
            </button>
            <button
              type="button"
              onClick={onResetView}
              className="h-9 px-3 rounded-lg bg-[#070c17]/90 hover:bg-slate-800/90 border border-slate-700/75 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden sm:inline">Reset view</span>
            </button>
          </>
        )}
      </div>

      {/* BOTTOM COLLAPSIBLE CONTROL DOCK */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center w-[min(920px,95vw)] pointer-events-none">
        {/* Collapse / Expand tab */}
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-expanded={!dockCollapsed}
          className="pointer-events-auto mb-1.5 px-3 py-1 rounded-md bg-[#070c17]/90 hover:bg-slate-800/90 border border-slate-800/90 text-[11px] font-medium text-slate-300 flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Show controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide controls</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#070c17]/92 border border-slate-800/85 shadow-[0_14px_42px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,255,255,0.06)] px-4 py-3 flex flex-col gap-2.5">
            {/* Row 1: Time Speed + Layer Toggles */}
            <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5">
              {/* Time Speed Control */}
              <div className="flex items-center gap-2.5 min-w-[230px] flex-1 max-w-[360px]">
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={isPaused ? 'Resume simulation' : 'Pause simulation'}
                  className="w-8 h-8 rounded-lg bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700/70 flex items-center justify-center text-sky-300 shrink-0 transition-colors cursor-pointer"
                >
                  {isPaused || timeSpeed === 0 ? (
                    <Play className="w-3.5 h-3.5 ml-0.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                </button>

                <div className="flex-1 flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">Time speed</span>
                    <span className="font-mono-tabular font-medium text-slate-100">
                      {formatSpeed(timeSpeed, isPaused)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.005}
                    value={sliderVal}
                    onChange={(e) => {
                      const nextSpeed = sliderToSpeed(parseFloat(e.target.value));
                      onTimeSpeedChange(nextSpeed);
                    }}
                    aria-label="Simulation time speed from paused to 100 million years per second"
                    className="sci-slider w-full"
                  />
                </div>
              </div>

              {/* Layer Toggles */}
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Visual layer toggles"
              >
                {toggleItems.map((item) => {
                  const active = toggles[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onToggleLayer(item.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-sky-500/18 border-sky-400/55 text-sky-200'
                          : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 2: Compact Spectral Colours Legend & Control Hint */}
            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-slate-400 font-medium">Spectral colours</span>
                {SPECTRAL_ORDER.map((code) => {
                  const meta = SPECTRAL_CLASSES[code];
                  return (
                    <span
                      key={code}
                      className="inline-flex items-center gap-1.5 text-slate-300 whitespace-nowrap"
                      title={`${meta.label} (${meta.tempMinK.toLocaleString('en-GB')}–${meta.tempMaxK.toLocaleString('en-GB')} K)`}
                    >
                      <span
                        className="inline-block w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.hex }}
                      />
                      <span className="font-semibold text-slate-100">{code}</span>
                      <span className="font-mono-tabular text-slate-400 hidden md:inline">
                        {meta.displayTemp}
                      </span>
                    </span>
                  );
                })}
              </div>

              <span className="text-slate-500 hidden lg:inline whitespace-nowrap">
                Drag to orbit · Scroll to zoom · Right-drag to pan
              </span>
            </div>
          </div>
        )}
      </div>
    </>
  );
};

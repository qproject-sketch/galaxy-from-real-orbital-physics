import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GalaxyHUD } from './components/GalaxyHUD';
import { HoverTooltip } from './components/HoverTooltip';
import { InspectorPanel } from './components/InspectorPanel';
import { createNotableSystems } from './physics/stellarCatalogue';
import { GalaxyEngine } from './scene/GalaxyEngine';
import {
  HoverState,
  InspectableObject,
  NotableSystem,
  PlanetData,
  ProjectedLabel,
  ScaleBarInfo,
  VisualToggles,
} from './types/astronomy';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GalaxyEngine | null>(null);

  const notableSystems = useMemo(() => createNotableSystems(), []);

  const [simTimeMyr, setSimTimeMyr] = useState(0);
  const [timeSpeed, setTimeSpeed] = useState(1.5);
  const [isPaused, setIsPaused] = useState(false);
  const [introPlaying, setIntroPlaying] = useState(true);
  const [introProgress, setIntroProgress] = useState(0);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [pinned, setPinned] = useState<InspectableObject | null>(null);
  const [activeSystem, setActiveSystem] = useState<NotableSystem | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [scaleBar, setScaleBar] = useState<ScaleBarInfo>({
    label: '20,000 ly',
    pixelWidth: 96,
  });
  const [contextLost, setContextLost] = useState(false);

  const [toggles, setToggles] = useState<VisualToggles>({
    dust: true,
    nebulae: true,
    orbitLines: false,
    labels: true,
    bloom: true,
  });

  // Mount WebGL GalaxyEngine once inside isolated ref container
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new GalaxyEngine(mount, notableSystems, {
      onSimTimeUpdate: (t) => setSimTimeMyr(t),
      onIntroStateChange: (playing, progress) => {
        setIntroPlaying(playing);
        setIntroProgress(progress);
      },
      onHoverChange: (nextHover) => setHover(nextHover),
      onPinObject: (obj) => setPinned(obj),
      onScaleBarUpdate: (info) => setScaleBar(info),
      onActiveSystemChange: (sys) => setActiveSystem(sys),
      onLabelsUpdate: (nextLabels) => setLabels(nextLabels),
      onWebGLContextLost: (lost) => setContextLost(lost),
    });

    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [notableSystems]);

  // Keyboard shortcuts: Escape closes pinned panel; Space toggles pause
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'Escape') {
        setPinned(null);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused((prev) => {
          const next = !prev;
          engineRef.current?.setPaused(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleTimeSpeedChange = useCallback((speed: number) => {
    setTimeSpeed(speed);
    if (speed <= 0.005) {
      setIsPaused(true);
      engineRef.current?.setPaused(true);
      engineRef.current?.setTimeSpeed(0);
    } else {
      setIsPaused(false);
      engineRef.current?.setPaused(false);
      engineRef.current?.setTimeSpeed(speed);
    }
  }, []);

  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      engineRef.current?.setPaused(next);
      if (!next && timeSpeed <= 0.005) {
        const defaultSpeed = 1.5;
        setTimeSpeed(defaultSpeed);
        engineRef.current?.setTimeSpeed(defaultSpeed);
      }
      return next;
    });
  }, [timeSpeed]);

  const handleToggleLayer = useCallback((key: keyof VisualToggles) => {
    setToggles((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      engineRef.current?.applyToggles(next);
      return next;
    });
  }, []);

  const handleSkipIntro = useCallback(() => {
    engineRef.current?.skipIntro();
  }, []);

  const handleReplayFlight = useCallback(() => {
    setPinned(null);
    engineRef.current?.replayFlight();
  }, []);

  const handleResetView = useCallback(() => {
    engineRef.current?.resetView();
  }, []);

  const handleReturnToGalaxy = useCallback(() => {
    engineRef.current?.returnToGalaxy();
  }, []);

  const handleSelectSystem = useCallback((systemId: string) => {
    engineRef.current?.flyToSystemById(systemId);
  }, []);

  const handleSelectBlackHole = useCallback(() => {
    engineRef.current?.flyToBlackHole();
  }, []);

  const handleFlyTo = useCallback((obj: InspectableObject) => {
    engineRef.current?.flyToObject(obj);
  }, []);

  const handleSelectPlanet = useCallback((planet: PlanetData) => {
    setPinned(planet);
    engineRef.current?.flyToObject(planet);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#010205]">
      {/* Dedicated WebGL mount container */}
      <div
        ref={canvasMountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      {/* Semantic 2D Projected Labels for Notable Systems & Planets */}
      {toggles.labels && labels.length > 0 && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-10 pointer-events-none overflow-hidden"
        >
          {labels.map((lbl) => (
            <div
              key={lbl.id}
              className={`absolute text-[10px] leading-none font-medium tracking-wide whitespace-nowrap px-1.5 py-0.5 rounded transition-opacity duration-150 ${
                lbl.isActive
                  ? 'text-sky-200 bg-[#050912]/80 border border-sky-400/35'
                  : 'text-slate-300/80'
              }`}
              style={{
                left: 0,
                top: 0,
                opacity: lbl.opacity,
                transform: `translate3d(${Math.round(lbl.x)}px, ${Math.round(lbl.y - 8)}px, 0) translate(-50%, -100%)`,
                textShadow: '0 1px 4px rgba(0, 0, 0, 0.96)',
              }}
            >
              {lbl.name}
            </div>
          ))}
        </div>
      )}

      {/* WebGL Context Lost Fallback */}
      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#04060c]/95 text-center p-6">
          <div className="max-w-md rounded-xl bg-[#0b1120] border border-slate-700 p-6">
            <h2 className="text-base font-semibold text-white">
              Graphics context interrupted
            </h2>
            <p className="mt-2 text-xs text-slate-300 leading-relaxed">
              The WebGL rendering context was temporarily lost. Reload the page to restore the interactive 3D galaxy simulation.
            </p>
          </div>
        </div>
      )}

      {/* Minimal Dark Sci-Fi HUD */}
      <GalaxyHUD
        simTimeMyr={simTimeMyr}
        timeSpeed={timeSpeed}
        isPaused={isPaused}
        toggles={toggles}
        scaleBar={scaleBar}
        introPlaying={introPlaying}
        introProgress={introProgress}
        activeSystem={activeSystem}
        notableSystems={notableSystems}
        onTimeSpeedChange={handleTimeSpeedChange}
        onTogglePause={handleTogglePause}
        onToggleLayer={handleToggleLayer}
        onSkipIntro={handleSkipIntro}
        onReplayFlight={handleReplayFlight}
        onResetView={handleResetView}
        onReturnToGalaxy={handleReturnToGalaxy}
        onSelectSystem={handleSelectSystem}
        onSelectBlackHole={handleSelectBlackHole}
      />

      {/* Pinned Object Side Inspector */}
      <InspectorPanel
        pinned={pinned}
        notableSystems={notableSystems}
        onClose={() => setPinned(null)}
        onFlyTo={handleFlyTo}
        onSelectPlanet={handleSelectPlanet}
      />

      {/* Live Hover Tooltip */}
      <HoverTooltip hover={hover} />
    </main>
  );
}

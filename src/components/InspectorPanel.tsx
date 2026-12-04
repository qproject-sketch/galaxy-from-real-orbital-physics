import React from 'react';
import { Navigation, X, Compass } from 'lucide-react';
import { InspectableObject, NotableSystem, PlanetData } from '../types/astronomy';

interface InspectorPanelProps {
  pinned: InspectableObject | null;
  notableSystems: NotableSystem[];
  onClose: () => void;
  onFlyTo: (obj: InspectableObject) => void;
  onSelectPlanet: (planet: PlanetData) => void;
}

function formatLuminosity(lum: number): string {
  if (lum >= 1000) return `${Math.round(lum).toLocaleString('en-GB')} L☉`;
  if (lum >= 10) return `${lum.toFixed(1)} L☉`;
  if (lum >= 0.1) return `${lum.toFixed(2)} L☉`;
  return `${lum.toExponential(2)} L☉`;
}

function formatPeriod(days: number, years: number): string {
  if (years >= 1.5) return `${years.toLocaleString('en-GB')} years`;
  return `${days.toLocaleString('en-GB')} days`;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  pinned,
  notableSystems,
  onClose,
  onFlyTo,
  onSelectPlanet,
}) => {
  if (!pinned) return null;

  const matchedSystem =
    pinned.kind === 'star' && pinned.notableSystemId
      ? notableSystems.find((s) => s.id === pinned.notableSystemId) ?? null
      : pinned.kind === 'planet'
        ? notableSystems.find((s) => s.id === pinned.systemId) ?? null
        : null;

  return (
    <aside
      aria-label="Object inspector"
      className="fixed top-[72px] right-4 z-30 w-[332px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-190px)] flex flex-col rounded-xl bg-[#070c17]/94 border border-slate-700/70 shadow-[0_18px_46px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] text-slate-100 overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-slate-800/80">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {pinned.kind === 'star' && (
              <span
                className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: pinned.colourHex }}
              />
            )}
            <h2 className="text-base font-semibold tracking-tight text-white truncate">
              {pinned.kind === 'star' ? pinned.catalogueName : pinned.name}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {pinned.kind === 'star' && (
              <>
                Class {pinned.spectralSubtype} · {pinned.region}
              </>
            )}
            {pinned.kind === 'planet' && (
              <>
                {pinned.type} · {pinned.systemName} system
              </>
            )}
            {pinned.kind === 'blackhole' && <>Supermassive black hole · Galactic centre</>}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="px-4 py-3.5 overflow-y-auto sci-scroll space-y-4">
        {pinned.kind === 'star' && (
          <>
            {matchedSystem && (
              <p className="text-xs leading-relaxed text-slate-300">
                {matchedSystem.description}
              </p>
            )}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-slate-400">Spectral class</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">{pinned.spectralSubtype}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Temperature</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.temperatureK.toLocaleString('en-GB')} K
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Mass</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.massSolar} M☉
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Radius</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.radiusSolar} R☉
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Luminosity</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {formatLuminosity(pinned.luminositySolar)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Age</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">{pinned.ageGyr} Gyr</dd>
              </div>
              <div className="col-span-2 pt-2 border-t border-slate-800/80 grid grid-cols-2 gap-x-4 gap-y-2.5">
                <div>
                  <dt className="text-slate-400">Distance from centre</dt>
                  <dd className="font-mono-tabular text-slate-100 mt-0.5">
                    {pinned.distanceFromCentreLy.toLocaleString('en-GB')} ly
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Orbital velocity</dt>
                  <dd className="font-mono-tabular text-slate-100 mt-0.5">
                    {pinned.orbitalVelocityKms} km/s
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-400">Galactic orbital period</dt>
                  <dd className="font-mono-tabular text-sky-300 mt-0.5">
                    {pinned.orbitalPeriodMyr.toLocaleString('en-GB')} million years
                  </dd>
                </div>
              </div>
            </dl>

            {/* List of orbiting Keplerian planets for notable systems */}
            {matchedSystem && (
              <div className="pt-3 border-t border-slate-800/80">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Planetary system ({matchedSystem.planets.length} worlds)
                  </h3>
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    HZ {matchedSystem.habitableZoneInnerAU}–{matchedSystem.habitableZoneOuterAU} AU
                  </span>
                </div>
                <div className="divide-y divide-slate-800/70">
                  {matchedSystem.planets.map((planet) => (
                    <button
                      key={planet.id}
                      type="button"
                      onClick={() => onSelectPlanet(planet)}
                      className="w-full py-2 px-1.5 -mx-1.5 rounded-md flex items-center justify-between gap-2 text-left hover:bg-slate-800/60 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-100 truncate">
                          {planet.name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {planet.type}
                          {planet.inHabitableZone && (
                            <span className="text-emerald-400"> · Habitable zone</span>
                          )}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                        {planet.orbitalDistanceAU} AU
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {pinned.kind === 'planet' && (
          <>
            <div className="text-xs">
              <span
                className={
                  pinned.inHabitableZone
                    ? 'text-emerald-400 font-medium'
                    : 'text-slate-400'
                }
              >
                {pinned.inHabitableZone
                  ? 'Orbiting within the liquid-water habitable zone'
                  : 'Outside the stellar habitable zone'}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div>
                <dt className="text-slate-400">World type</dt>
                <dd className="text-slate-100 mt-0.5">{pinned.type}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Moons</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">{pinned.moons}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Mass</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.massEarth.toLocaleString('en-GB')} M⊕
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Radius</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.radiusEarth.toLocaleString('en-GB')} R⊕
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Orbital distance</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.orbitalDistanceAU} AU
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Orbital period</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {formatPeriod(pinned.orbitalPeriodDays, pinned.orbitalPeriodYears)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-400">Equilibrium surface temperature</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  {pinned.surfaceTempK} K ({pinned.surfaceTempK - 273} °C)
                </dd>
              </div>
            </dl>

            {matchedSystem && (
              <div className="pt-2.5 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => onFlyTo(matchedSystem.star)}
                  className="text-xs text-sky-400 hover:text-sky-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>View full {matchedSystem.name} system</span>
                </button>
              </div>
            )}
          </>
        )}

        {pinned.kind === 'blackhole' && (
          <>
            <p className="text-xs leading-relaxed text-slate-300">{pinned.description}</p>
            <dl className="space-y-2.5 text-xs">
              <div>
                <dt className="text-slate-400">Mass</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  4.30 × 10⁶ solar masses (M☉)
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Schwarzschild radius</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  1.27 × 10⁷ kilometres (0.085 AU)
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Position</dt>
                <dd className="font-mono-tabular text-slate-100 mt-0.5">
                  0 ly (Galactic centre)
                </dd>
              </div>
            </dl>
          </>
        )}
      </div>

      {/* Primary Action Footer */}
      <div className="px-4 py-3 border-t border-slate-800/80 bg-[#050912]/80">
        <button
          type="button"
          onClick={() => onFlyTo(pinned)}
          className="w-full py-2 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Navigation className="w-3.5 h-3.5" />
          <span>
            {pinned.kind === 'star' && pinned.isNotable
              ? 'Fly to planetary system'
              : 'Fly to'}
          </span>
        </button>
      </div>
    </aside>
  );
};

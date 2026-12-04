import React from 'react';
import { HoverState } from '../types/astronomy';

interface HoverTooltipProps {
  hover: HoverState | null;
}

function formatLuminosity(lum: number): string {
  if (lum >= 1000) return `${Math.round(lum).toLocaleString('en-GB')} L☉`;
  if (lum >= 10) return `${lum.toFixed(1)} L☉`;
  if (lum >= 0.1) return `${lum.toFixed(2)} L☉`;
  return `${lum.toExponential(2)} L☉`;
}

function formatPeriod(days: number, years: number): string {
  if (years >= 1.5) return `${years.toLocaleString('en-GB')} yr`;
  return `${days.toLocaleString('en-GB')} d`;
}

export const HoverTooltip: React.FC<HoverTooltipProps> = ({ hover }) => {
  if (!hover) return null;

  const { object, x, y } = hover;
  const tooltipW = 292;
  const tooltipH = object.kind === 'blackhole' ? 168 : 268;
  const margin = 16;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  let left = x + 18;
  let top = y + 18;
  if (left + tooltipW + margin > vw) left = x - tooltipW - 18;
  if (top + tooltipH + margin > vh) top = vh - tooltipH - margin;
  left = Math.max(margin, left);
  top = Math.max(margin, top);

  return (
    <div
      className="fixed z-40 pointer-events-none w-[292px] rounded-xl bg-[#070c17]/92 border border-slate-700/70 shadow-[0_14px_38px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] px-4 py-3 text-slate-100"
      style={{ transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`, left: 0, top: 0 }}
    >
      {object.kind === 'star' && (
        <>
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800/80">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: object.colourHex }}
                />
                <span className="text-sm font-semibold tracking-tight text-white truncate">
                  {object.catalogueName}
                </span>
              </div>
              <div className="mt-0.5 text-xs text-slate-400">
                <span>Class {object.spectralSubtype}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{object.region}</span>
              </div>
            </div>
            {object.isNotable && (
              <span className="text-[11px] font-medium text-sky-300 whitespace-nowrap shrink-0">
                Named system
              </span>
            )}
          </div>

          <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            <div>
              <dt className="text-slate-400">Temperature</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.temperatureK.toLocaleString('en-GB')} K
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Luminosity</dt>
              <dd className="font-mono-tabular text-slate-100">
                {formatLuminosity(object.luminositySolar)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Mass / Radius</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.massSolar} M☉ · {object.radiusSolar} R☉
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Age</dt>
              <dd className="font-mono-tabular text-slate-100">{object.ageGyr} Gyr</dd>
            </div>
            <div>
              <dt className="text-slate-400">Galactic centre</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.distanceFromCentreLy.toLocaleString('en-GB')} ly
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Orbital velocity</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.orbitalVelocityKms} km/s
              </dd>
            </div>
            <div className="col-span-2 flex items-center justify-between pt-1 border-t border-slate-800/70">
              <dt className="text-slate-400">Orbital period</dt>
              <dd className="font-mono-tabular text-sky-300">
                {object.orbitalPeriodMyr.toLocaleString('en-GB')} Myr
              </dd>
            </div>
          </dl>

          <p className="mt-2 text-[11px] text-slate-400">
            Click to pin{object.isNotable ? ' · Double-click to visit system' : ' · Double-click to fly'}
          </p>
        </>
      )}

      {object.kind === 'planet' && (
        <>
          <div className="pb-2 border-b border-slate-800/80">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold tracking-tight text-white truncate">
                {object.name}
              </span>
              <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                {object.type}
              </span>
            </div>
            <div className="mt-0.5 text-xs">
              <span className={object.inHabitableZone ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
                {object.inHabitableZone ? 'In habitable zone' : 'Outside habitable zone'}
              </span>
            </div>
          </div>

          <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            <div>
              <dt className="text-slate-400">Mass</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.massEarth.toLocaleString('en-GB')} M⊕
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Radius</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.radiusEarth.toLocaleString('en-GB')} R⊕
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Orbital distance</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.orbitalDistanceAU} AU
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Orbital period</dt>
              <dd className="font-mono-tabular text-slate-100">
                {formatPeriod(object.orbitalPeriodDays, object.orbitalPeriodYears)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Surface temp.</dt>
              <dd className="font-mono-tabular text-slate-100">
                {object.surfaceTempK} K ({object.surfaceTempK - 273} °C)
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Moons</dt>
              <dd className="font-mono-tabular text-slate-100">{object.moons}</dd>
            </div>
          </dl>

          <p className="mt-2 text-[11px] text-slate-400">
            Click to pin · Double-click to inspect closely
          </p>
        </>
      )}

      {object.kind === 'blackhole' && (
        <>
          <div className="pb-2 border-b border-slate-800/80">
            <div className="text-sm font-semibold tracking-tight text-white">
              {object.name}
            </div>
            <div className="mt-0.5 text-xs text-amber-300/90">
              Supermassive black hole · Galactic centre
            </div>
          </div>

          <dl className="mt-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-400">Mass</dt>
              <dd className="font-mono-tabular text-slate-100">4.30 × 10⁶ M☉</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-400">Schwarzschild radius</dt>
              <dd className="font-mono-tabular text-slate-100">
                1.27 × 10⁷ km (0.085 AU)
              </dd>
            </div>
          </dl>

          <p className="mt-2.5 text-[11px] text-slate-400">
            Click to pin · Double-click to fly to core
          </p>
        </>
      )}
    </div>
  );
};

import { ICON } from "../../shared/icon-size";
import { BrandMark, pigments } from "../../shared/ui/brand-mark";

type Letter = "l" | "x" | "e";
const { blue, pink, gold, lime, orange } = pigments;

function Twinkle({ x, y, size, fill }: { x: number; y: number; size: number; fill: string }) {
  return <path transform={`translate(${x} ${y}) scale(${size / 20})`} fill={fill} vectorEffect="non-scaling-stroke"
    d="M-1-9Q0-12 1-9Q2-2 9-1Q12 0 9 1Q2 2 1 9Q0 12-1 9Q-2 2-9 1Q-12 0-9-1Q-2-2-1-9Z" />;
}

/** Shared characters, with a separate foreground that responds to hover and keyboard focus. */
export function PickArtwork({ letter }: { letter: Letter }) {
  return <span className="pick-art" aria-hidden="true" data-letter={letter}>
    <BrandMark shape={letter} />
    <svg className="pick-doodles" viewBox="0 0 160 106" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round">
      {letter === "l" && <>
        <path d="M32 47 20 44m17-5L25 28m19 5-4-10" />
        <Twinkle x={31} y={79} size={ICON.sm} fill={gold} />
        <circle cx="106" cy="17" r="3.4" fill={pink} stroke="none" />
        <g className="pick-prop">
          <path d="M114 57 130 76q4 4 8 0t-1-8l-18-16Z" fill={gold} />
          <circle cx="105" cy="41" r="20" fill={gold} />
          <circle cx="105" cy="41" r="14.5" fill="var(--surface)" />
          <path d="M97 41q1-7 8-8" stroke={blue} strokeWidth="3.5" />
        </g>
      </>}
      {letter === "x" && <>
        <Twinkle x={26} y={39} size={ICON.lg} fill={lime} />
        <circle cx="36" cy="78" r="3.6" fill={blue} stroke="none" />
        <path d="m117 19 4-9m4 16 11-8m-8 16 9-1" />
        <g className="pick-prop" transform="rotate(10 119 75)">
          <path d="m100 67 19-9 20 8-19 10Z" fill="var(--surface)" />
          <path d="m100 67 20 9v20l-19-9Z" fill={gold} />
          <path d="m120 76 19-10-1 20-18 10Z" fill={orange} />
          <path d="m110 62 20 9v7" />
          <path d="m106 81 7 3" strokeWidth="3" />
        </g>
      </>}
      {letter === "e" && <>
        <Twinkle x={130} y={64} size={ICON.md} fill={gold} />
        <circle cx="42" cy="22" r="3.6" fill={lime} stroke="none" />
        <path d="M47 87c-26 8-31-11-19-12 14-1 5 20-12 16" stroke={pink} strokeWidth="3" />
        <g className="pick-prop">
          <path d="m94 24 48-14-18 38-9-14-9 6-1-11Z" fill="var(--surface)" />
          <path d="m105 29 37-19-29 23-7 7Z" fill={gold} />
          <path d="m113 33 11 15 18-38Z" fill={blue} />
        </g>
      </>}
    </svg>
  </span>;
}

export function PickTrail({ loop }: { loop: boolean }) {
  return <svg aria-hidden="true" className="pick-trail" viewBox="0 0 180 70" preserveAspectRatio="none" fill="none">
    <path stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 6" strokeLinecap="round" vectorEffect="non-scaling-stroke"
      d={loop ? "M2 46C61 58 72 12 95 14C126 16 85 55 79 29C74 3 149 9 178 35" : "M2 30C48-1 77 66 120 51Q152 42 178 13"} />
  </svg>;
}

import { ICON } from "../../shared/icon-size";
import { BrandMark, pigments } from "../../shared/ui/brand-mark";
import type { PickProp } from "./pick-prop";

const { blue, pink, gold, lime, orange } = pigments;
const paper = "var(--surface)";

// Each prop is drawn around its own origin. Keep the eyes uncovered on all three poses.
const poses = {
  l: "translate(113 44) rotate(-10)",
  x: "translate(121 69) rotate(10)",
  e: "translate(123 32) rotate(7)",
};

function Twinkle({ x, y, size, fill }: { x: number; y: number; size: number; fill: string }) {
  return <path transform={`translate(${x} ${y}) scale(${size / 20})`} fill={fill} vectorEffect="non-scaling-stroke"
    d="M-1-9Q0-12 1-9Q2-2 9-1Q12 0 9 1Q2 2 1 9Q0 12-1 9Q-2 2-9 1Q-12 0-9-1Q-2-2-1-9Z" />;
}

function Prop({ kind }: { kind: PickProp }) {
  switch (kind) {
    case "lens": return <>
      <path d="m2 9 15 16q4 4 8 0t-1-8L8 2Z" fill={gold} />
      <circle cx="-4" cy="-4" r="18" fill={gold} />
      <circle cx="-4" cy="-4" r="12.5" fill={paper} />
      <path d="M-12-4q1-7 8-8" stroke={blue} strokeWidth="3.5" />
    </>;
    case "parcel": return <>
      <path d="M-21-11 0-21 21-12 0-1Z" fill={paper} />
      <path d="M-21-11 0-1v22l-20-10Z" fill={gold} />
      <path d="M0-1 21-12l-1 22L0 21Z" fill={orange} />
      <path d="M-11-16 10-6v7" />
      <path d="m-14 4 7 3" strokeWidth="3" />
    </>;
    case "plane": return <>
      <path d="M-25-4 23-21 8 20-3 6-13 13l-1-12Z" fill={paper} />
      <path d="M-14 1 23-21-3 6l-10 7Z" fill={gold} />
      <path d="M-3 6 8 20l15-41Z" fill={blue} />
    </>;
    case "chart": return <>
      <rect x="-20" y="7" width="10" height="13" rx="2" fill={pink} />
      <rect x="-5" y="-2" width="10" height="22" rx="2" fill={gold} />
      <rect x="10" y="-10" width="10" height="30" rx="2" fill={lime} />
      <path d="m-21 0 9-11 7 3 20-14m-10 0h10l-1 7" strokeWidth="3" />
    </>;
    case "calculator": return <>
      <rect x="-17" y="-22" width="35" height="45" rx="6" fill={gold} />
      <rect x="-11" y="-16" width="23" height="10" rx="2" fill={paper} />
      <path d="M7-12v2" />
      <path d="M-10 1h1m9 0h1m9 0h1M-10 9h1m9 0h1m-11 8h1m9 0h1" strokeWidth="4.5" />
      <path d="M10 9v8" stroke={blue} strokeWidth="5" />
    </>;
    case "document": return <>
      <path d="M-18-18q0-3 4-3H6l10 10v28q0 4-4 4h-26q-4 0-4-4Z" fill={paper} />
      <path d="M6-21v10h10" fill={lime} />
      <path d="M-11-10h9m-9 8H5m-16 8h6" />
      <path d="M1 9 17-12q2-3 5-1l3 2q2 2 0 5L9 14l-10 3Z" fill={gold} />
      <path d="m15-9 8 6M1 9l8 5-10 3Z" fill={paper} />
    </>;
    case "palette": return <>
      <path d="M-7 21C-27 16-27-9-9-18 8-27 27-15 23-1 21 8 10 3 8 9 6 13 14 16 7 20Q1 23-7 21Z" fill={paper} />
      <circle cx="-5" cy="10" r="4" fill={gold} />
      <g stroke="none">
        <circle cx="-14" cy="0" r="4" fill={blue} />
        <circle cx="-6" cy="-10" r="4" fill={pink} />
        <circle cx="6" cy="-13" r="4" fill={orange} />
        <circle cx="15" cy="-5" r="4" fill={lime} />
      </g>
    </>;
    case "spark": return <>
      <Twinkle x={-4} y={2} size={ICON.xl * 1.5} fill={gold} />
      <Twinkle x={14} y={-14} size={ICON.sm} fill={lime} />
      <circle cx="13" cy="14" r="3.5" fill={pink} stroke="none" />
    </>;
  }
}

export function PickArtwork({ letter, prop }: { letter: keyof typeof poses; prop: PickProp }) {
  return <span className="pick-art" aria-hidden="true" data-letter={letter} data-prop={prop}>
    <BrandMark shape={letter} />
    <svg className="pick-doodles" viewBox="0 0 160 106" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round">
      {letter === "l" && <>
        <path d="M32 47 20 44m17-5L25 28m19 5-4-10" />
        <Twinkle x={31} y={79} size={ICON.sm} fill={gold} />
        <circle cx="96" cy="16" r="3.4" fill={pink} stroke="none" />
      </>}
      {letter === "x" && <>
        <Twinkle x={26} y={39} size={ICON.lg} fill={lime} />
        <circle cx="36" cy="78" r="3.6" fill={blue} stroke="none" />
        <path d="m117 19 4-9m4 16 11-8m-8 16 9-1" />
      </>}
      {letter === "e" && <>
        <Twinkle x={130} y={75} size={ICON.md} fill={gold} />
        <circle cx="42" cy="22" r="3.6" fill={lime} stroke="none" />
        <path d="M47 87c-26 8-31-11-19-12 14-1 5 20-12 16" stroke={pink} strokeWidth="3" />
      </>}
      <g transform={poses[letter]}>
        <g className="pick-prop"><Prop kind={prop} /></g>
      </g>
    </svg>
  </span>;
}

export function PickTrail({ loop }: { loop: boolean }) {
  return <svg aria-hidden="true" className="pick-trail" viewBox="0 0 180 70" preserveAspectRatio="none" fill="none">
    <path stroke="currentColor" strokeWidth="1.6" strokeDasharray="4 6" strokeLinecap="round" vectorEffect="non-scaling-stroke"
      d={loop ? "M2 46C61 58 72 12 95 14C126 16 85 55 79 29C74 3 149 9 178 35" : "M2 30C48-1 77 66 120 51Q152 42 178 13"} />
  </svg>;
}

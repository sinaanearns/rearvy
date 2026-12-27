import type { CSSProperties, ReactNode } from "react";
import styles from "./enterprise-industries.module.css";
import { IndustrySlider } from "./industry-slider";

const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` });

/** A skyline whose windows light up one after another. */
function SkylineGraphic() {
  const buildings = [
    { x: 150, w: 46, h: 120 },
    { x: 202, w: 60, h: 170 },
    { x: 268, w: 40, h: 95 },
    { x: 314, w: 56, h: 145 },
  ];
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMax meet" aria-hidden>
      {buildings.map((b, bi) => (
        <g key={b.x}>
          <rect x={b.x} y={240 - b.h} width={b.w} height={b.h} rx="3" fill="rgba(105,215,255,0.07)" stroke="rgba(105,215,255,0.22)" />
          {Array.from({ length: Math.floor((b.h - 20) / 22) }, (_, row) =>
            Array.from({ length: Math.floor((b.w - 10) / 16) }, (_, col) => (
              <rect
                key={`${row}-${col}`}
                className={styles.window}
                style={delay(((row * 3 + col * 2 + bi * 5) % 11) * 0.3)}
                x={b.x + 8 + col * 16}
                y={240 - b.h + 12 + row * 22}
                width="8"
                height="10"
                rx="1.5"
                fill="#8fe2ff"
              />
            ))
          )}
        </g>
      ))}
    </svg>
  );
}

/** A price chart that keeps drawing itself. */
function ChartGraphic() {
  const line = "M120 190 L160 168 L195 178 L230 132 L265 146 L300 98 L335 112 L380 62";
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {[70, 110, 150, 190].map((y) => (
        <line key={y} x1="110" x2="400" y1={y} y2={y} stroke="rgba(255,255,255,0.06)" />
      ))}
      <path className={styles.chartGhost} d="M120 205 L170 190 L210 196 L250 160 L290 170 L330 130 L380 120" fill="none" stroke="rgba(185,167,255,0.25)" strokeWidth="2" />
      <path className={styles.chartLine} d={line} fill="none" stroke="#7de7c7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle className={styles.chartDot} cx="380" cy="62" r="5" fill="#7de7c7" />
    </svg>
  );
}

/** People connected in a network, with links flowing between them. */
function NetworkGraphic() {
  const people = [
    { x: 170, y: 70 }, { x: 250, y: 50 }, { x: 330, y: 85 },
    { x: 205, y: 150 }, { x: 290, y: 140 }, { x: 360, y: 175 }, { x: 150, y: 200 },
  ];
  const links: Array<[number, number]> = [[0, 1], [1, 2], [0, 3], [1, 4], [2, 4], [3, 4], [4, 5], [3, 6], [2, 5]];
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {links.map(([a, b]) => (
        <line key={`${a}-${b}`} className={styles.link} x1={people[a].x} y1={people[a].y} x2={people[b].x} y2={people[b].y} stroke="rgba(185,167,255,0.45)" strokeWidth="1.5" />
      ))}
      {people.map((p, i) => (
        <g key={`${p.x}-${p.y}`}>
          <circle className={styles.person} style={delay(i * 0.35)} cx={p.x} cy={p.y} r="9" fill="rgba(185,167,255,0.18)" stroke="#cfc3ff" strokeWidth="1.5" />
          <circle cx={p.x} cy={p.y - 2} r="3" fill="#cfc3ff" />
        </g>
      ))}
    </svg>
  );
}

/** A map pin with signal rings spreading out from it. */
function PinGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {[110, 150, 190].map((y) => (
        <path key={y} d={`M120 ${y} Q 230 ${y - 30} 400 ${y + 10}`} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="1.5" />
      ))}
      {[0, 1, 2].map((i) => (
        <circle key={i} className={styles.ring} style={delay(i)} cx="300" cy="150" r="40" fill="none" stroke="rgba(247,201,72,0.55)" strokeWidth="2" />
      ))}
      <g className={styles.pin}>
        <path d="M300 152 C 284 132 276 120 276 106 A 24 24 0 0 1 324 106 C 324 120 316 132 300 152 Z" fill="#f7c948" />
        <circle cx="300" cy="106" r="8" fill="#1c1c1f" />
      </g>
    </svg>
  );
}

/** A truck driving along a road with lane markings flowing past. */
function TruckGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <line x1="40" x2="400" y1="190" y2="190" stroke="rgba(255,255,255,0.12)" strokeWidth="2" />
      <line className={styles.lane} x1="40" x2="400" y1="208" y2="208" stroke="rgba(105,215,255,0.5)" strokeWidth="3" />
      <g className={styles.truck}>
        <rect x="170" y="128" width="92" height="56" rx="5" fill="rgba(105,215,255,0.16)" stroke="#8fe2ff" strokeWidth="2" />
        <path d="M262 146 H290 L306 166 V184 H262 Z" fill="rgba(105,215,255,0.28)" stroke="#8fe2ff" strokeWidth="2" strokeLinejoin="round" />
        <rect x="270" y="152" width="18" height="12" rx="2" fill="#8fe2ff" opacity="0.6" />
        <circle cx="196" cy="188" r="9" fill="#1c1c1f" stroke="#8fe2ff" strokeWidth="2.5" />
        <circle cx="284" cy="188" r="9" fill="#1c1c1f" stroke="#8fe2ff" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

/** A heartbeat line drawing itself, with a pulsing medical cross. */
function HeartbeatGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <path
        className={styles.chartLine}
        d="M60 140 H170 L186 104 L204 182 L222 82 L240 160 L252 140 H360"
        fill="none"
        stroke="#ff8a9a"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g className={styles.person}>
        <rect x="328" y="62" width="10" height="34" rx="2" fill="#ff8a9a" />
        <rect x="316" y="74" width="34" height="10" rx="2" fill="#ff8a9a" />
      </g>
    </svg>
  );
}

/** A crane whose arm swings slowly while the hook bobs. */
function CraneGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMax meet" aria-hidden>
      <rect x="160" y="60" width="14" height="180" fill="rgba(247,201,72,0.18)" stroke="#f7c948" strokeWidth="2" />
      {[80, 110, 140, 170, 200].map((y) => (
        <line key={y} x1="160" x2="174" y1={y} y2={y + 22} stroke="rgba(247,201,72,0.5)" strokeWidth="1.5" />
      ))}
      <g className={styles.jib}>
        <rect x="166" y="56" width="190" height="10" rx="2" fill="rgba(247,201,72,0.3)" stroke="#f7c948" strokeWidth="2" />
        <line x1="300" x2="300" y1="66" y2="128" stroke="rgba(255,255,255,0.45)" strokeWidth="1.5" />
        <g className={styles.hook}>
          <rect x="284" y="128" width="32" height="22" rx="3" fill="rgba(247,201,72,0.45)" stroke="#f7c948" strokeWidth="2" />
        </g>
      </g>
      <rect x="120" y="226" width="96" height="14" rx="2" fill="rgba(255,255,255,0.08)" />
    </svg>
  );
}

/** A cup with steam rising from it. */
function CupGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          className={styles.steam}
          style={delay(i * 0.9)}
          d={`M${178 + i * 22} 120 c -10 -14 10 -22 0 -38`}
          fill="none"
          stroke="rgba(255,255,255,0.55)"
          strokeWidth="3"
          strokeLinecap="round"
        />
      ))}
      <path d="M160 130 H262 V176 A 30 30 0 0 1 232 206 H190 A 30 30 0 0 1 160 176 Z" fill="rgba(255,159,122,0.22)" stroke="#ffb89b" strokeWidth="2.5" />
      <path d="M262 142 h10 a 16 16 0 0 1 0 32 h-10" fill="none" stroke="#ffb89b" strokeWidth="2.5" />
      <rect x="140" y="210" width="142" height="8" rx="4" fill="rgba(255,184,155,0.3)" />
    </svg>
  );
}

/** Boxes dropping into a shopping bag. */
function BagGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {[0, 1].map((i) => (
        <rect
          key={i}
          className={styles.box}
          style={delay(i * 1.4)}
          x={180 + i * 30}
          y="104"
          width="26"
          height="26"
          rx="4"
          fill="rgba(125,231,199,0.35)"
          stroke="#7de7c7"
          strokeWidth="2"
        />
      ))}
      <path d="M150 130 H274 L262 218 H162 Z" fill="rgba(125,231,199,0.12)" stroke="#98eed4" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M186 130 V118 a 26 26 0 0 1 52 0 V130" fill="none" stroke="#98eed4" strokeWidth="2.5" />
    </svg>
  );
}

/** A megaphone sending out sound waves. */
function MegaphoneGraphic() {
  return (
    <svg className={styles.graphic} viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" aria-hidden>
      {[0, 1, 2].map((i) => (
        <circle key={i} className={styles.ring} style={delay(i)} cx="260" cy="130" r="38" fill="none" stroke="rgba(185,167,255,0.6)" strokeWidth="2" />
      ))}
      <path d="M140 114 H170 L236 82 V178 L170 146 H140 Z" fill="rgba(185,167,255,0.22)" stroke="#cfc3ff" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M158 146 L166 176 H182 L176 146" fill="none" stroke="#cfc3ff" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}

export const enterpriseIndustries: Array<{ name: string; detail: string; graphic: ReactNode }> = [
  { name: "Real estate", detail: "Leads, listings, viewings, and follow-ups with buyers and sellers.", graphic: <SkylineGraphic /> },
  { name: "Trading firms", detail: "Market research, orders, suppliers, and daily reporting.", graphic: <ChartGraphic /> },
  { name: "Manpower firms", detail: "Candidate sourcing, screening, placements, and client updates.", graphic: <NetworkGraphic /> },
  { name: "Local businesses", detail: "Inquiries, quotes, invoices, and bookings in minutes.", graphic: <PinGraphic /> },
  { name: "Logistics & transport", detail: "Shipment tracking, driver updates, and delivery reports.", graphic: <TruckGraphic /> },
  { name: "Healthcare & clinics", detail: "Appointments, patient reminders, and front-desk follow-ups.", graphic: <HeartbeatGraphic /> },
  { name: "Construction", detail: "Site updates, supplier quotes, and project schedules.", graphic: <CraneGraphic /> },
  { name: "Hospitality", detail: "Hotel and restaurant bookings, reviews, orders, and guest messages.", graphic: <CupGraphic /> },
  { name: "E-commerce & retail", detail: "Orders, stock, competitor prices, and customer support.", graphic: <BagGraphic /> },
  { name: "Marketing agencies", detail: "Campaigns, client reports, content, and outreach.", graphic: <MegaphoneGraphic /> },
];

const headingAudiences = ["enterprise", "business", "personal"] as const;
const WORD_SLOT_SECONDS = 2.5;

/** "Built for every kind of enterprise / business / personal": the industries Rearvy works with today. */
export function EnterpriseIndustries({ headingId }: { headingId: string }) {
  return (
    <section aria-labelledby={headingId} className="scroll-mt-10 px-5 py-20 sm:px-8 sm:py-28">
      <h2
        id={headingId}
        className="mx-auto max-w-4xl text-balance text-center text-[clamp(2.25rem,4.6vw,3.5rem)] font-semibold leading-[1.06] tracking-[-0.035em] text-white"
      >
        Built for every kind of{" "}
        <span className="sr-only">enterprise, business, and personal use</span>
        <span className={styles.wordSlot} aria-hidden="true">
          {headingAudiences.map((word, index) => (
            <span
              key={word}
              className={styles.wordItem}
              style={index === 0 ? undefined : delay(-((headingAudiences.length - index) * WORD_SLOT_SECONDS))}
            >
              {word}
            </span>
          ))}
        </span>
      </h2>
      <p className="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-7 text-white/80 sm:text-[19px]">
        We&apos;re currently working with teams across these industries.{" "}
        <a href="/request-trial" className="text-white underline underline-offset-4 transition hover:text-white/80">
          Contact Rearvy
        </a>{" "}
        to customize it and give your business a great setup.
      </p>

      <IndustrySlider label="Industries we work with">
        {enterpriseIndustries.map((industry) => (
          <li
            key={industry.name}
            className="relative isolate flex min-h-[300px] w-[min(84vw,380px)] shrink-0 snap-start flex-col justify-end overflow-hidden rounded-[14px] bg-[#1c1c1f] p-7 sm:min-h-[320px] sm:p-8"
          >
            {/* The graphic lives in the top of the tile and fades into the card, so it never sits behind the text. */}
            <div className="absolute inset-x-0 top-0 -z-10 h-[62%]">{industry.graphic}</div>
            <div className="absolute inset-x-0 top-0 -z-10 h-[62%] bg-[linear-gradient(180deg,transparent_35%,#1c1c1f_100%)]" aria-hidden />
            <h3 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] text-white sm:text-[30px]">{industry.name}</h3>
            <p className="mt-2 text-[16px] leading-7 text-white/65">{industry.detail}</p>
          </li>
        ))}
      </IndustrySlider>
    </section>
  );
}

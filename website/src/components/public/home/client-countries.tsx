import type { ReactNode } from "react";

/**
 * Countries Rearvy works with clients in, shown under the homepage hero. Flags
 * are drawn inline (flag emoji do not render on Windows) at a 3:2 ratio.
 */
const FLAG_CLASS = "h-[18px] w-[27px] shrink-0 overflow-hidden rounded-[3px] shadow-[0_0_0_1px_rgba(255,255,255,0.25)] sm:h-5 sm:w-[30px]";

function Flag({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 30 20" className={FLAG_CLASS} role="img" aria-label={`Flag of ${label}`}>
      {children}
    </svg>
  );
}

const usaStars = Array.from({ length: 4 }, (_, row) =>
  Array.from({ length: 5 }, (_, col) => ({ x: 1.4 + col * 2.4 + (row % 2) * 1.2, y: 1.4 + row * 2.4 }))
).flat();

const chakraSpokes = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);

const COUNTRIES: Array<{ name: string; flag: ReactNode }> = [
  {
    name: "UAE",
    flag: (
      <Flag label="the United Arab Emirates">
        <rect width="30" height="20" fill="#fff" />
        <rect width="30" height="6.67" fill="#00732f" />
        <rect y="13.33" width="30" height="6.67" fill="#000" />
        <rect width="7.5" height="20" fill="#ff0000" />
      </Flag>
    ),
  },
  {
    name: "USA",
    flag: (
      <Flag label="the United States">
        <rect width="30" height="20" fill="#fff" />
        {Array.from({ length: 7 }, (_, i) => (
          <rect key={i} y={i * (20 / 6.5)} width="30" height={20 / 13} fill="#b22234" />
        ))}
        <rect width="12" height={(20 / 13) * 7} fill="#3c3b6e" />
        {usaStars.map(({ x, y }) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="0.45" fill="#fff" />
        ))}
      </Flag>
    ),
  },
  {
    name: "Saudi Arabia",
    flag: (
      <Flag label="Saudi Arabia">
        <rect width="30" height="20" fill="#006c35" />
        <text
          x="15"
          y="10"
          textAnchor="middle"
          fontSize="3.6"
          fill="#fff"
          fontFamily="'Segoe UI', 'Arial', sans-serif"
          direction="rtl"
        >
          لا إله إلا الله محمد رسول الله
        </text>
        <path d="M8 13.6 H21.5 L22.5 13 V14.2 L21.5 13.6" stroke="#fff" strokeWidth="0.7" fill="none" strokeLinecap="round" />
      </Flag>
    ),
  },
  {
    name: "India",
    flag: (
      <Flag label="India">
        <rect width="30" height="6.67" fill="#ff9933" />
        <rect y="6.67" width="30" height="6.67" fill="#fff" />
        <rect y="13.33" width="30" height="6.67" fill="#138808" />
        <circle cx="15" cy="10" r="2.6" fill="none" stroke="#000080" strokeWidth="0.45" />
        {chakraSpokes.map((angle) => (
          <line
            key={angle}
            x1="15"
            y1="10"
            x2={15 + Math.cos(angle) * 2.5}
            y2={10 + Math.sin(angle) * 2.5}
            stroke="#000080"
            strokeWidth="0.18"
          />
        ))}
      </Flag>
    ),
  },
  {
    name: "Netherlands",
    flag: (
      <Flag label="the Netherlands">
        <rect width="30" height="6.67" fill="#ae1c28" />
        <rect y="6.67" width="30" height="6.67" fill="#fff" />
        <rect y="13.33" width="30" height="6.67" fill="#21468b" />
      </Flag>
    ),
  },
];

/** "Working with international clients", with each country's flag. */
export function ClientCountries() {
  return (
    <div className="mt-20 w-full">
      <p className="text-center text-[17px] text-white/85 sm:text-[19px]">
        Working with international clients all across the world
      </p>
      <ul className="mx-auto mt-7 flex max-w-[1040px] flex-wrap items-center justify-center gap-x-8 gap-y-5 sm:gap-x-11">
        {COUNTRIES.map((country) => (
          <li
            key={country.name}
            className="flex items-center gap-2.5 text-[18px] font-semibold tracking-[-0.01em] text-white sm:text-[21px]"
          >
            {country.flag}
            {country.name}
          </li>
        ))}
        <li className="text-[18px] font-semibold tracking-[-0.01em] text-white/70 sm:text-[21px]">and many more</li>
      </ul>
    </div>
  );
}

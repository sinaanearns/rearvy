/*
 * Class strings and links shared by the sky-theme public pages (the homepage
 * and the download page). This module must stay free of "use client" so that
 * server components receive the plain strings.
 */


/** Rearvy is enterprise only: there is no self-serve sign-up, so every "Contact us for a trial" button opens the trial request form. */
export const CONTACT_SALES_HREF = "/request-trial";

export const skySectionHeadingClass =
  "text-balance text-center text-[clamp(2.25rem,4.6vw,3.5rem)] font-semibold leading-[1.06] tracking-[-0.035em] text-white";

const skyPillBaseClass =
  "inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition duration-150 active:scale-[0.98]";

/** White pill for the main action, on a sky or a black background. */
export const skySolidPillClass = `${skyPillBaseClass} bg-white text-[#0b0b0f] shadow-[0_12px_32px_rgba(10,12,40,0.22)] hover:bg-[#eef1ff]`;

/** Outlined pill for secondary actions on a black background. */
export const skyOutlinePillClass = `${skyPillBaseClass} border border-white/25 bg-black/20 text-white hover:border-white/45 hover:bg-white/[0.06]`;

/** Frosted pill for secondary actions on a sky background. */
export const skyGlassPillClass = `${skyPillBaseClass} border border-white/45 bg-white/[0.16] text-white backdrop-blur-md hover:bg-white/[0.26]`;

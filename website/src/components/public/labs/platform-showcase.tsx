import Image from "next/image";
import { ProductLink as Link } from "@/components/public/product-link";
import { ArrowUpRight, Check, KeyRound } from "lucide-react";

import { REARVY_PLATFORMS, type RearvyPlatform } from "@/lib/rearvy-labs/catalog";
import styles from "./platform-showcase.module.css";

const products: Record<
  RearvyPlatform["id"],
  { logo: string | null; badge?: React.ReactNode; feature: string; Art: () => React.ReactNode }
> = {
  "rearvy-ai": { logo: "/rearvy-logo.png", feature: "Plan your next move with Maria.", Art: Voice },
  glims: { logo: "/brands/glims.svg", feature: "Share a moment with your community.", Art: Coast },
  myaicrm: { logo: "/brands/myaicrm.svg", feature: "Follow every deal from lead to close.", Art: Pipeline },
  stride: { logo: null, badge: "S", feature: "Build a streak, one daily quest at a time.", Art: Streak },
  "rearvy-auth": {
    logo: null,
    badge: <KeyRound size={15} />,
    feature: "Sign in once across every Rearvy app and OAuth client.",
    Art: SingleSignOn,
  },
};

function Voice() {
  return (
    <div className={styles.voice}>
      <div className={styles.wave}>
        {Array.from({ length: 64 }, (_, i) => {
          const envelope = Math.sin(Math.PI * i / 63);
          const amplitude = Math.abs(Math.sin(i * 0.15) * Math.cos(i * 0.37));
          return <i key={i} style={{ height: `${5 + 95 * envelope * amplitude}%` }} />;
        })}
      </div>
      <span>Maria · Voice assistant</span>
    </div>
  );
}

function Coast() {
  return <Image src="/images/glims-coast.webp" fill sizes="(min-width: 768px) 38vw, 100vw" alt="" className={styles.coast} />;
}

function Pipeline() {
  return (
    <div className={styles.pipeline}>
      {["Discovery", "Proposal", "Won"].map((stage, i) => (
        <div key={stage}><span>{stage}</span><i style={{ width: `${90 - i * 24}%` }} /></div>
      ))}
    </div>
  );
}

function Streak() {
  return (
    <div className={styles.streak}>
      <strong>4<span> day streak</span></strong>
      <div className={styles.week}>
        {["M", "T", "W", "T", "F", "S", "S"].map((day, i) => (
          <span key={i}><i data-done={i < 4}>{i < 4 && <Check size={14} />}</i>{day}</span>
        ))}
      </div>
    </div>
  );
}

function SingleSignOn() {
  const clients = [
    { name: "Rearvy AI", scope: "sso · workspace" },
    { name: "Glims", scope: "sso · profile" },
    { name: "MyAICrm", scope: "sso · contacts" },
    { name: "Custom OAuth App", scope: "oidc · token" },
  ];

  return (
    <div className={styles.sso}>
      <div className={styles.ssoHeader}>
        <span>Rearvy Identity</span>
        <em>OAuth 2.0 · OIDC</em>
      </div>
      <div className={styles.ssoList}>
        {clients.map(({ name, scope }) => (
          <div key={name} className={styles.ssoRow}>
            <b><Check size={12} /></b>
            <span>{name}</span>
            <small>{scope}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function PlatformTile({ platform }: { platform: RearvyPlatform }) {
  const { logo, badge, feature, Art } = products[platform.id];
  const headingId = `home-platform-${platform.id}`;

  return (
    <li>
      <article aria-labelledby={headingId} data-product={platform.id} className={styles.tile}>
        <header className={styles.brand}>
          {logo ? <Image src={logo} alt="" width={28} height={28} /> : <span aria-hidden="true">{badge}</span>}
          <h3 id={headingId}>{platform.name}</h3>
        </header>
        {platform.id === "glims" && <Art />}
        <div className={styles.art} aria-hidden="true">{platform.id !== "glims" && <Art />}</div>
        <footer className={styles.caption}>
          <p>{feature}</p>
          <Link href={platform.href}>{platform.ctaLabel}<ArrowUpRight size={17} aria-hidden="true" /></Link>
        </footer>
      </article>
    </li>
  );
}

export function PlatformShowcase() {
  return (
    <ul aria-label="Rearvy Labs apps" className={styles.grid} role="list">
      {REARVY_PLATFORMS.map((platform) => <PlatformTile key={platform.id} platform={platform} />)}
    </ul>
  );
}

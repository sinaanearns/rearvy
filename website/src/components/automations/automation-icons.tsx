"use client";

import {
  Activity,
  AlarmClock,
  Banknote,
  BarChart3,
  Bell,
  Book,
  Bookmark,
  Bot,
  Box,
  Brain,
  Briefcase,
  Bug,
  Building2,
  Cake,
  Calendar,
  Camera,
  Car,
  ChefHat,
  ClipboardList,
  Clock,
  Cloud,
  Code,
  Coffee,
  Compass,
  Cpu,
  CreditCard,
  Database,
  Diamond,
  Dumbbell,
  FileText,
  Film,
  Flag,
  Flame,
  FlaskConical,
  Gamepad2,
  Gift,
  Glasses,
  Globe,
  GraduationCap,
  Hammer,
  Handshake,
  Heart,
  HeartPulse,
  Home,
  Image as ImageIcon,
  Inbox,
  Key,
  Laptop,
  Leaf,
  Lightbulb,
  Mail,
  Map as MapIcon,
  MapPin,
  Megaphone,
  MessageSquare,
  Mic,
  Moon,
  Music,
  Newspaper,
  Package,
  Palette,
  PenLine,
  Phone,
  PieChart,
  Plane,
  Rocket,
  Search,
  Send,
  Shield,
  ShoppingCart,
  Smile,
  Sparkles,
  Star,
  Sun,
  Tag,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  Truck,
  Umbrella,
  User,
  UserPlus,
  Users,
  Video,
  Wallet,
  Workflow,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

/** Icon names are stored on the automation; keep keys stable. */
export const AUTOMATION_ICONS: Record<string, LucideIcon> = {
  zap: Zap,
  "alarm-clock": AlarmClock,
  bell: Bell,
  calendar: Calendar,
  clock: Clock,
  timer: Timer,
  mail: Mail,
  inbox: Inbox,
  send: Send,
  "message-square": MessageSquare,
  phone: Phone,
  megaphone: Megaphone,
  newspaper: Newspaper,
  search: Search,
  globe: Globe,
  compass: Compass,
  "bar-chart": BarChart3,
  "pie-chart": PieChart,
  "trending-up": TrendingUp,
  banknote: Banknote,
  wallet: Wallet,
  "credit-card": CreditCard,
  "shopping-cart": ShoppingCart,
  package: Package,
  truck: Truck,
  box: Box,
  briefcase: Briefcase,
  building: Building2,
  handshake: Handshake,
  users: Users,
  user: User,
  "user-plus": UserPlus,
  target: Target,
  trophy: Trophy,
  flag: Flag,
  star: Star,
  sparkles: Sparkles,
  rocket: Rocket,
  lightbulb: Lightbulb,
  brain: Brain,
  bot: Bot,
  cpu: Cpu,
  code: Code,
  bug: Bug,
  database: Database,
  cloud: Cloud,
  laptop: Laptop,
  workflow: Workflow,
  wrench: Wrench,
  hammer: Hammer,
  shield: Shield,
  key: Key,
  "file-text": FileText,
  "clipboard-list": ClipboardList,
  book: Book,
  bookmark: Bookmark,
  "pen-line": PenLine,
  tag: Tag,
  "graduation-cap": GraduationCap,
  "flask-conical": FlaskConical,
  glasses: Glasses,
  "heart-pulse": HeartPulse,
  heart: Heart,
  dumbbell: Dumbbell,
  activity: Activity,
  "chef-hat": ChefHat,
  coffee: Coffee,
  cake: Cake,
  leaf: Leaf,
  sun: Sun,
  moon: Moon,
  umbrella: Umbrella,
  flame: Flame,
  home: Home,
  "map-pin": MapPin,
  map: MapIcon,
  plane: Plane,
  car: Car,
  camera: Camera,
  image: ImageIcon,
  video: Video,
  film: Film,
  music: Music,
  mic: Mic,
  palette: Palette,
  "gamepad": Gamepad2,
  gift: Gift,
  diamond: Diamond,
  smile: Smile,
};

/** Tile classes per stored color name; "default" keeps the neutral outlined tile. */
export const AUTOMATION_COLORS: Record<string, { tile: string; swatch: string }> = {
  default: { tile: "border border-border/70 bg-card text-foreground", swatch: "border border-border bg-background" },
  slate: { tile: "bg-slate-500 text-white", swatch: "bg-slate-500" },
  red: { tile: "bg-red-500 text-white", swatch: "bg-red-500" },
  orange: { tile: "bg-[#ff6a00] text-white", swatch: "bg-[#ff6a00]" },
  yellow: { tile: "bg-yellow-500 text-white", swatch: "bg-yellow-500" },
  lime: { tile: "bg-lime-500 text-white", swatch: "bg-lime-500" },
  teal: { tile: "bg-teal-500 text-white", swatch: "bg-teal-500" },
  green: { tile: "bg-green-500 text-white", swatch: "bg-green-500" },
  blue: { tile: "bg-[#0a84ff] text-white", swatch: "bg-[#0a84ff]" },
  purple: { tile: "bg-[#8b5cf6] text-white", swatch: "bg-[#8b5cf6]" },
  pink: { tile: "bg-[#ff2d8a] text-white", swatch: "bg-[#ff2d8a]" },
};

export type Appearance = { icon: string | null; color: string | null };

export function AutomationIcon({
  appearance,
  size = "md",
  className,
}: {
  appearance: Appearance | null | undefined;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const Icon = AUTOMATION_ICONS[appearance?.icon ?? ""] ?? Zap;
  const color = AUTOMATION_COLORS[appearance?.color ?? ""] ?? AUTOMATION_COLORS.default;
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center",
        size === "xs" ? "size-6 rounded-md" : size === "sm" ? "size-8 rounded-lg" : size === "md" ? "size-10 rounded-xl" : "size-12 rounded-xl",
        color.tile,
        className
      )}
    >
      <Icon className={size === "xs" ? "size-3.5" : size === "sm" ? "size-4" : "size-5"} aria-hidden />
    </span>
  );
}

export function IconPicker({ value, onChange }: { value: Appearance; onChange: (next: Appearance) => void }) {
  return (
    <div className="w-[min(92vw,460px)] rounded-xl border border-border/70 bg-popover p-3 text-popover-foreground shadow-xl">
      <div className="grid max-h-64 grid-cols-10 gap-1 overflow-y-auto" role="listbox" aria-label="Icon">
        {Object.entries(AUTOMATION_ICONS).map(([name, Icon]) => (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={value.icon === name}
            aria-label={name.replace(/-/g, " ")}
            onClick={() => onChange({ ...value, icon: name })}
            className={cn(
              "grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              (value.icon ?? "zap") === name && "bg-accent text-foreground"
            )}
          >
            <Icon className="size-[18px]" aria-hidden />
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3" role="listbox" aria-label="Color">
        {Object.entries(AUTOMATION_COLORS).map(([name, color]) => (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={(value.color ?? "default") === name}
            aria-label={name}
            onClick={() => onChange({ ...value, color: name })}
            className={cn(
              "size-6 rounded-full ring-offset-2 ring-offset-popover transition-shadow",
              color.swatch,
              (value.color ?? "default") === name && "ring-2 ring-foreground"
            )}
          />
        ))}
      </div>
    </div>
  );
}

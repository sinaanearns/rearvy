import { RearvyLogo } from "@/components/brand/rearvy-logo";
import { cn } from "@/lib/utils";

const SIDEBAR_LOGO_MARK_SIZE = 36;
const SIDEBAR_LOGO_MARK_CLASS = "h-9 w-9";

interface SidebarBrandProps {
  collapsed: boolean;
}

export function SidebarBrand({ collapsed }: SidebarBrandProps) {
  return (
    <div
      className={cn(
        "flex h-14 shrink-0 items-center border-b transition-all duration-300",
        collapsed ? "justify-center px-2" : "gap-2 px-4"
      )}
    >
      <RearvyLogo
        markOnly={collapsed}
        priority
        markSize={SIDEBAR_LOGO_MARK_SIZE}
        markClassName={SIDEBAR_LOGO_MARK_CLASS}
        textClassName="text-xl"
      />
    </div>
  );
}

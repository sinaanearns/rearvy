import type { LucideIcon } from "lucide-react";
import { BrandLogo, brandLogoFiles, type BrandName } from "../brand-logo";

export type ConnectedTool = { name: string; icon: LucideIcon };

/** The row of connected services under a sky hero. */
export function ConnectedTools({
  tools,
  heading = "Works with the tools your business already runs on",
}: {
  tools: readonly ConnectedTool[];
  heading?: string;
}) {
  return (
    <div className="mt-20 w-full">
      <p className="text-center text-[17px] text-white/85 sm:text-[19px]">{heading}</p>
      <ul className="mx-auto mt-7 flex max-w-[1040px] flex-wrap items-center justify-center gap-x-8 gap-y-5 sm:gap-x-11">
        {tools.map((tool) => (
          <li key={tool.name} className="flex items-center gap-2 text-[18px] font-semibold tracking-[-0.01em] text-white sm:text-[21px]">
            {Object.hasOwn(brandLogoFiles, tool.name)
              ? <BrandLogo name={tool.name as BrandName} className="h-5 w-5 sm:h-[22px] sm:w-[22px]" />
              : <tool.icon className="h-5 w-5 text-white/80 sm:h-[22px] sm:w-[22px]" aria-hidden />}
            {tool.name}
          </li>
        ))}
        <li className="text-[18px] font-semibold tracking-[-0.01em] text-white/70 sm:text-[21px]">and many more</li>
      </ul>
      <p className="mt-5 text-center text-[17px] text-white/85 sm:text-[19px]">
        Work with your own websites directly inside Rearvy.
      </p>
    </div>
  );
}

import type { SkyFeature } from "@/components/public/sky/sky-feature-section";
import { MariaSlideshowMock, SlavesMock } from "./home-mocks";

export const mariaFeature: SkyFeature = {
    id: "maria",
    title: <>Start with Ask Maria</>,
    body: (
      <>
        Maria is Rearvy&apos;s voice in the desktop app. Ask how the business is doing, have her read what&apos;s on
        your screen, or ask Rearvy to open your website, apps, and files. Hold{" "}
        <span className="whitespace-nowrap">Ctrl + Win</span> to dictate into any app, and Rearvy turns what you say into a
        clear prompt.
      </>
    ),
    tone: "dawn",
    visualLabel:
      "Three example scenes show Maria answering a question, transcribing a Zoom meeting, and displaying a website-down alert while music plays.",
    visual: <MariaSlideshowMock />,
    interactiveVisual: true,
  };

export const slavesFeature: SkyFeature = {
    id: "automations",
    title: "Let your Employees run your business and personal life",
    body: "Give your Employees a goal and let them get it done. Promote your brand, create and publish content, run campaigns, bring in leads, or handle the difficult work across your business and personal life. Follow the action, step in when needed, and see the results.",
    tone: "dawn",
    visualLabel:
      "An animated example in the Employees workspace shows a Rearvy brand campaign: connected channels, a credit purchase request and demo wallet, a free desktop alternative, video creation and review, authorized publishing, and illustrative six-hour results.",
    visual: <SlavesMock />,
    interactiveVisual: true,
    visualClassName: "min-h-[680px]! sm:min-h-[580px]!",
  };

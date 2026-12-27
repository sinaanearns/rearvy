"use client";

import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BusinessTab } from "./business-tab";
import { CompetitorsTab } from "./competitors-tab";

const triggerClass =
  "relative h-11 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-4 text-sm font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-white dark:data-[state=active]:text-white";

/** Insights: the business and the competition. The team lives on its own Team page. */
export function InsightsList() {
  const [tab, setTab] = useState("business");

  return (
    <Tabs value={tab} onValueChange={setTab} className="w-full space-y-6">
      <TabsList className="flex h-auto w-full gap-1 rounded-none border-0 border-b border-border/60 bg-transparent p-0 shadow-none dark:border-white/[0.08]">
        <TabsTrigger value="business" className={triggerClass}>Business</TabsTrigger>
        <TabsTrigger value="competitors" className={triggerClass}>Competitors</TabsTrigger>
      </TabsList>
      <TabsContent value="business" className="outline-none"><BusinessTab /></TabsContent>
      <TabsContent value="competitors" className="outline-none"><CompetitorsTab /></TabsContent>
    </Tabs>
  );
}

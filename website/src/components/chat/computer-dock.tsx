"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

type Dock = {
  active: boolean;
  setActive: (active: boolean) => void;
  requested: boolean;
  request: (value: boolean) => void;
  target: HTMLDivElement | null;
  mount: (target: HTMLDivElement | null) => void;
};
const Context = createContext<Dock | null>(null);
export const useComputerDock = () => useContext(Context);

export function ComputerDockProvider({children}: {children: ReactNode}) {
  const [active, setActive] = useState(false);
  const [requested, request] = useState(false);
  const [target, mount] = useState<HTMLDivElement | null>(null);
  return <Context.Provider value={{active,setActive,requested,request,target,mount}}>{children}</Context.Provider>;
}

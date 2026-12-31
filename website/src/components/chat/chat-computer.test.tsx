import { existsSync } from "node:fs";
import { serviceIds, services, slug } from "@/lib/integrations/chat-services";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";
import { SidebarProvider, useSidebar } from "@/components/layout/sidebar-provider";
import { auth } from "@/lib/firebase/client";
import { ChatComputer } from "./chat-computer";
import { ComputerDockProvider, useComputerDock } from "./computer-dock";
import { IntegrationSuggestions } from "./integration-suggestions";

function Panel() {
  const dock = useComputerDock();
  const { isPanelsOpen } = useSidebar();
  return isPanelsOpen && dock?.active ? <div id="side" ref={dock.mount} /> : null;
}

test("approval precedes creation, the viewer precedes execution and docking preserves one session", async t => {
  await auth.authStateReady();
  const previous = Object.getOwnPropertyDescriptor(auth,"currentUser");
  Object.defineProperty(auth,"currentUser",{configurable:true,value:{getIdToken:async () => "test"}});
  t.after(() => {
    if (previous) Object.defineProperty(auth,"currentUser",previous);
    else Reflect.deleteProperty(auth,"currentUser");
  });
  await withDom(async ({ document, render }) => {
    const calls: string[] = [];
    const session = {id:"cc_test", isRunning:true, liveViewUrl:"about:blank", status:"running", task:"Open example.com"};
    const button = (label: string) => {
      const element = Array.from(document.querySelectorAll("button")).find(b => b.textContent === label);
      assert.ok(element,label);
      return element;
    };
    t.mock.method(globalThis,"fetch",async (path:string, init?:RequestInit) => {
      calls.push((init?.method ?? "GET") + " " + path);
      if (path === "/api/cloud-computer/sessions") return Response.json({session,commandDeferred:true});
      if (path.endsWith("/commands")) {
        assert.ok(document.querySelector("iframe"));
        return Response.json({session});
      }
      if (path === "/api/integrations/connected") return Response.json({integrations:[{id:"one",status:"active",provider:"gmail"}]});
      return Response.json(session);
    });
    let cancelled = false;
    await render(<SidebarProvider><ComputerDockProvider>
      <ChatComputer task={session.task} close={() => {cancelled=true;}} /><Panel/>
    </ComputerDockProvider></SidebarProvider>);
    assert.equal(calls.length,0);
    await act(async () => button("Cancel").click());
    assert.ok(cancelled);
    assert.equal(calls.length,0);
    await act(async () => button("Use cloud browser").click());
    const viewer = document.querySelector("iframe");
    assert.ok(viewer);
    await act(async () => button("Move to sidebar").click());
    assert.equal(document.querySelector("#side iframe"),viewer);
    await act(async () => button("Back to chat").click());
    assert.equal(document.querySelector("iframe"),viewer);
    assert.deepEqual(calls.filter(c=>c.startsWith("POST")),["POST /api/cloud-computer/sessions","POST /api/cloud-computer/sessions/cc_test/commands"]);
    await render(<IntegrationSuggestions question={"Connect " + Object.values(services).join(", ")} reply="" />);
    for (const service of serviceIds) {
      const logo="/brands/"+slug(service)+".svg";
      assert.ok(existsSync("public"+logo),logo);
      const connect=button(service==="gmail"?"Add another Gmail account":"Connect "+services[service]);
      assert.ok(connect.querySelector('img[src="'+logo+'"]'),service);
    }
    await act(async () => {button("Connect Shopify").click();});
    assert.ok(document.querySelector('input[aria-label="Shopify store"]'));
    await act(async () => {button("Cancel").click();});
    await render(<IntegrationSuggestions question="Check my Gmail and Google Calendar" reply="I cannot access them." />);
    assert.ok(button("Add another Gmail account"));
    assert.ok(button("Connect Google Calendar").querySelector('img[src="/brands/google-calendar.svg"]'));
    assert.ok(button("Add another Gmail account").querySelector('img[src="/brands/gmail.svg"]'));
    assert.equal(document.querySelector('input[name="code"]'), null);
    assert.doesNotMatch(document.body.textContent ?? "", /confirmation code|approve read-only/i);
  });
});

test("desktop authorization finishes automatically without a second prompt", async t => {
  await auth.authStateReady();
  const previous = Object.getOwnPropertyDescriptor(auth,"currentUser");
  Object.defineProperty(auth,"currentUser",{configurable:true,value:{getIdToken:async () => "test"}});
  const beforeLocation = Object.getOwnPropertyDescriptor(globalThis,"location");
  Object.defineProperty(globalThis,"location",{configurable:true,value:new URL("http://127.0.0.1:3010/chat")});
  t.after(() => {
    if (previous) Object.defineProperty(auth,"currentUser",previous);
    else Reflect.deleteProperty(auth,"currentUser");
    if (beforeLocation) Object.defineProperty(globalThis,"location",beforeLocation);
    else Reflect.deleteProperty(globalThis,"location");
  });
  await withDom(async ({window,document,render}) => {
    const opened: string[] = [];
    Object.assign(window,{electron:{system:{openExternal:async (url:string)=>opened.push(url)}}});
    const proof = "p".repeat(43);
    let linked = false;
    t.mock.method(globalThis,"fetch",async (path:string, init?:RequestInit) => {
      const data = JSON.parse(String(init?.body || "{}"));
      if (path.endsWith("/connected")) return Response.json({integrations:linked?[{id:"edge_test",provider:"gmail",status:"active"}]:[]});
      if (path === "/api/desktop/google") {
        assert.equal(data.purpose,"integration");
        if (data.action === "begin") return Response.json({browser:"b".repeat(64),key:"private"});
        assert.equal(data.key,"private");
        return Response.json({token:proof});
      }
      if (path.endsWith("/connect")) {
        assert.equal(new Headers(init?.headers).get("X-Rearvy-Handoff"),"3010:"+"b".repeat(64));
        return Response.json({desktopReturn:true,url:"https://accounts.google.com/oauth"});
      }
      assert.equal(path,"/api/integrations/google/confirm");
      assert.deepEqual(data,{provider:"gmail",code:proof});
      linked=true;
      return Response.json({ok:true});
    });
    await render(<IntegrationSuggestions question="Check my Gmail inbox" reply="Connect Gmail" />);
    const connect = document.querySelector("button");
    assert.equal(connect?.textContent,"Connect Gmail");
    await act(async () => {connect!.click();});
    assert.equal(opened.length,1);
    assert.equal(document.querySelector("input"),null);
    await act(async () => {await new Promise(resolve=>setTimeout(resolve,1500));});
    assert.equal(linked,true);
    assert.match(document.body.textContent ?? "",/Gmail is connected/);
    assert.ok(!document.body.textContent?.includes(proof));
  });
});

"use client";

import { useEffect, useRef, useState } from "react";
import { authHosts, slug } from "@/lib/integrations/chat-services";
import { normalizeShopifyDomain } from "@/lib/integrations/shopify/domain";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { getIdToken } from "@/lib/firebase/auth";
import { requireIntegrationNavigationUrl } from "@/lib/integrations/navigation-url";
import {
  activeConnections,
  recommendServices,
  services,
  type Service,
  type Connection,
} from "@/lib/chat/task-recommendations";

function connectionUrl(path: string) {
  // Firebase Hosting serves static files. Cross-origin redirects would strip the bearer header.
  return window.location.origin === "https://www.rearvy.com"
    ? "https://rearvy-chat.sinaan030.workers.dev" + path
    : path;
}

async function readConnections(signal?: AbortSignal): Promise<Connection[]> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to Rearvy first.");
  const res = await fetch(connectionUrl("/api/integrations/connected"), {
    signal,
    cache: "no-store",
    headers: { Authorization: "Bearer " + token },
  });
  if (!res.ok) throw new Error("Account status unavailable.");
  const { integrations } = await res.json();
  if (!Array.isArray(integrations)) throw new Error("Account status unavailable.");
  return integrations;
}

async function exchange(body: Record<string, string>, signal: AbortSignal) {
  const response = await fetch("/api/desktop/google", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, purpose: "integration" }),
  });
  if (!response.ok) throw Error("Desktop connection expired");
  return response.json();
}

export function IntegrationSuggestions({ question, reply }: { question: string; reply: string }) {
  const [shop, setShop] = useState("");
  const [showShop, setShowShop] = useState(false);
  const needed = recommendServices(question, reply);
  const [accounts, setAccounts] = useState<Connection[] | null>(null);
  const [busy, setBusy] = useState<Service | null>(null);
  const [notice, setNotice] = useState("");
  const previousIds = useRef(new Set<string>());
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  const [confirming, setConfirming] = useState(false);
  const relevant = needed.length > 0;
  useEffect(() => {
    if (!relevant) return;
    const controller = new AbortController();
    const refresh = () =>
      void readConnections(controller.signal)
        .then((entries) => {
          if (controller.signal.aborted) return;
          setAccounts(entries);
          if (
            busy &&
            !attempt.current &&
            activeConnections(entries, busy).some((a) => !previousIds.current.has(a.id))
          ) {
            setNotice(services[busy] + " connected. You can ask again when ready.");
            setBusy(null);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setNotice("I couldn’t verify your connected accounts.");
        });
    refresh();
    window.addEventListener("focus", refresh);
    const timer = busy && !attempt.current ? window.setInterval(refresh, 3000) : undefined;
    const timeout = busy
      ? window.setTimeout(() => {
          attempt.current?.abort();
          setBusy(null);
          setNotice("Connection timed out. Try again.");
        }, 600000)
      : undefined;
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
      window.clearTimeout(timeout);
    };
  }, [relevant, busy]);

  async function connect(provider: Service) {
    const store = provider === "shopify" ? normalizeShopifyDomain(shop) : null;
    if (provider === "shopify" && !store) {
      setShowShop(true);
      if (shop) setNotice("Enter your store name or myshopify.com address.");
      return;
    }
    setShowShop(false);
    setNotice("");
    previousIds.current = new Set(activeConnections(accounts ?? [], provider).map((a) => a.id));
    const open = window.electron?.system?.openExternal;
    const desktop = open && location.hostname === "127.0.0.1" && /^301[01]$/.test(location.port);
    const controller = new AbortController();
    const { signal } = controller;
    const hosted = !desktop && window.location.origin === "https://www.rearvy.com";
    const popup = hosted ? window.open("about:blank", "_blank", "width=540,height=740") : null;
    if (hosted && !popup) {
      setNotice("Allow pop-ups for Rearvy to connect this account.");
      return;
    }
    if (popup) popup.opener = null;
    const channelId = hosted
      ? crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "")
      : "";
    attempt.current = desktop || hosted ? controller : null;
    setBusy(provider);
    try {
      const token = await getIdToken();
      if (!token) throw Error();
      const headers: Record<string, string> = { Authorization: "Bearer " + token };
      const session = desktop ? await exchange({ action: "begin" }, signal) : null;
      if (session) headers["X-Rearvy-Handoff"] = location.port + ":" + session.browser;
      if (hosted) headers["X-Rearvy-Handoff"] = "web:" + channelId;
      const path = "/api/integrations/" + slug(provider) + "/connect";
      headers.Accept = "application/json";
      const res = await fetch(connectionUrl(path) + (store ? "?shop=" + encodeURIComponent(store) : ""), {
        cache: "no-store",
        signal,
        headers,
      });
      if (res.status === 503 || res.status === 501) {
        setNotice(services[provider] + " sign-in needs server setup.");
        setBusy(null);
        return;
      }
      if (!res.ok) throw Error();
      const link = await res.json();
      const target = requireIntegrationNavigationUrl(link.url);
      if (new URL(target).origin !== "https://" + (store || authHosts[provider]) || link.confirmCode)
        throw Error();
      if (hosted && popup) {
        if (!link.webReturn) throw Error();
        const channel = new BroadcastChannel("rearvy-" + channelId);
        try {
          const code = await new Promise<string>((resolve, reject) => {
            channel.onmessage = (event) => {
              if (typeof event.data === "string" && /^[A-Za-z0-9_-]{43}$/.test(event.data))
                resolve(event.data);
            };
            signal.addEventListener("abort", () => reject(Error("Cancelled")), { once: true });
            popup.location.replace(target);
          });
          await update("confirm", { provider, code }, signal);
        } finally {
          channel.close();
        }
        return;
      }
      if (session && open) {
        if (!link.desktopReturn) throw Error();
        await open(target);
        while (!signal.aborted) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
          const result = await exchange({ action: "poll", key: session.key }, signal);
          if (!result.token) continue;
          await update("confirm", { provider, code: result.token }, signal);
          break;
        }
        return;
      }
      const localPopup = window.open(target, "rearvy-connect", "width=540,height=740");
      if (!localPopup && !window.electron) window.location.assign(target);
    } catch {
      if (signal.aborted) return;
      setNotice("Couldn’t connect " + services[provider] + ". Try again.");
      setBusy(null);
    } finally {
      popup?.close();
      if (attempt.current === controller) attempt.current = null;
    }
  }
  async function update(action: "confirm" | "remove", data: Record<string, string>, signal?: AbortSignal) {
    if (confirming) return;
    setConfirming(true);
    try {
      const token = await getIdToken();
      if (!token) throw Error();
      const response = await fetch(connectionUrl("/api/integrations/google/" + action), {
        method: "POST",
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "X-Rearvy-Desktop": "1",
        },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw Error();
      setNotice(
        action === "confirm" ? "Connected. Ask again to check your account." : "Disconnected from Rearvy.",
      );
      setAccounts(await readConnections(signal));
    } catch {
      if (!signal?.aborted)
        setNotice(action === "confirm" ? "Couldn’t connect. Try again." : "Could not disconnect. Try again.");
    } finally {
      setConfirming(false);
      setBusy(null);
    }
  }
  if (!relevant) return null;
  const missing = needed.filter((id) => !activeConnections(accounts ?? [], id).length);
  const gmail = activeConnections(accounts ?? [], "gmail");
  const managed = (accounts ?? []).filter(
    (a) => a.id.startsWith("edge_") && needed.includes(a.provider as Service),
  );
  if (!missing.length && !needed.includes("gmail") && !notice && !managed.length) return null;
  return (
    <section
      aria-label="Suggested connections"
      className="space-y-2 rounded-lg border border-border/60 p-3 text-sm"
    >
      {missing.length > 0 && (
        <p>
          {accounts ? "Connect " : "Check or connect "}
          {missing.map((id) => services[id]).join(" and ")} to use your account data for this request.
        </p>
      )}
      {needed.includes("gmail") && gmail.length > 0 && (
        <p>
          {gmail.length === 1 ? "Gmail is connected." : gmail.length + " Gmail accounts are connected."} Name
          the inbox in your request to use a specific account.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {needed.map((id) => {
          const connected = activeConnections(accounts ?? [], id).length > 0;
          const retry = connected && /reconnect|unavailable|expired/i.test(reply);
          if (connected && id !== "gmail" && !retry) return null;
          return (
            <Button
              key={id}
              size="lg"
              className="px-4"
              variant="outline"
              disabled={!!busy || confirming}
              onClick={() => void connect(id)}
            >
              <Image
                unoptimized
                src={"/brands/" + slug(id) + ".svg"}
                width={20}
                height={20}
                className="size-5 object-contain"
                alt=""
              />
              {retry
                ? "Reconnect " + services[id]
                : connected
                  ? "Add another Gmail account"
                  : "Connect " + services[id]}
            </Button>
          );
        })}
        {busy && (
          <Button
            variant="ghost"
            size="sm"
            disabled={confirming}
            onClick={() => {
              attempt.current?.abort();
              setBusy(null);
            }}
          >
            Cancel
          </Button>
        )}
      </div>
      {showShop && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void connect("shopify");
          }}
        >
          <input
            autoFocus
            required
            maxLength={128}
            aria-label="Shopify store"
            placeholder="your-store.myshopify.com"
            className="h-10 rounded-md border bg-background px-3"
            value={shop}
            onChange={(event) => setShop(event.target.value)}
          />
          <Button type="submit" variant="outline" disabled={!!busy}>
            Continue
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setShowShop(false);
              setNotice("");
            }}
          >
            Cancel
          </Button>
        </form>
      )}
      {managed.length > 0 && (
        <details>
          <summary className="cursor-pointer">Manage connected accounts</summary>
          {managed.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-2">
              {services[a.provider as Service]} - {a.accountName}
              <Button
                size="sm"
                variant="outline"
                disabled={confirming}
                onClick={() => void update("remove", { id: a.id })}
              >
                Disconnect
              </Button>
            </div>
          ))}
        </details>
      )}
      {notice && (
        <p role="status" className="text-muted-foreground">
          {notice}
        </p>
      )}
    </section>
  );
}

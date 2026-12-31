"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Download, Link2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CLAUDE_LINKED_MODEL_TIER,
  DEFAULT_CHAT_MODEL_TIER,
  getAvailableChatModels,
  resolveChatModelOption,
  type ChatModelTier,
} from "@/lib/ai/models";
import { cn } from "@/lib/utils";
import { changeClaudeConnection, readClaudeConnection, type ClaudeConnection } from "@/lib/integrations/claude-client";
import { LocalAISetupDialog } from "./local-ai-setup-dialog";
import { desktopProvider, type Provider } from "@/lib/chat/desktop-provider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const names = { chatgpt: "ChatGPT", claude: "Claude" };
const providers = ["chatgpt", "claude"] as const;

export type ReasoningEffort =
  | "light"
  | "medium"
  | "high"
  | "extra-high"
  | "max"
  | "ultra";

export type ModelSpeed = "standard" | "fast";

interface ModelSelectorMenuProps {
  desktopProviders?: boolean;
  model: ChatModelTier;
  onModelChange: (model: ChatModelTier) => void;
  effort?: ReasoningEffort;
  onEffortChange?: (effort: ReasoningEffort) => void;
  speed?: ModelSpeed;
  onSpeedChange?: (speed: ModelSpeed) => void;
  className?: string;
  disabled?: boolean;
}

export function ModelSelectorMenu({
  desktopProviders = false,
  model,
  onModelChange,
  className,
  disabled = false,
}: ModelSelectorMenuProps) {
  const [localAISetupOpen, setLocalAISetupOpen] = useState(false);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const availableModels = useMemo(() => getAvailableChatModels("pro"), []);
  const { user } = useAuth();
  const [claudeStatus, setClaudeStatus] = useState<{ uid: string; connection: ClaudeConnection } | null>(null);
  const claude: ClaudeConnection = user && claudeStatus?.uid === user.uid
    ? claudeStatus.connection
    : { available: false };
  const [claudeNotice, setClaudeNotice] = useState("");
  const [claudeBusy, setClaudeBusy] = useState(false);
  const usingClaude = model === CLAUDE_LINKED_MODEL_TIER;
  const selected = desktopProvider(model);
  const [setup, setSetup] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [links, setLinks] = useState<{ uid: string; chatgpt: boolean; claude: boolean } | null>(null);
  const linked = user && links?.uid === user.uid ? links : null;
  useEffect(() => {
    const bridge = window.electron?.chatProvider;
    if (!desktopProviders || !user || !bridge) return;
    let active = true;
    const uid = user.uid;
    void Promise.all(providers.map(provider => bridge({ action: "status", provider, uid }).catch(() => false)))
      .then(([chatgpt, claude]) => {
        if (active) setLinks({ uid, chatgpt: chatgpt === true, claude: claude === true });
      });
    return () => { active = false; };
  }, [user, desktopProviders]);

  async function connect(key?: string) {
    const bridge = window.electron?.chatProvider;
    if (!setup || !linked || !bridge || busy) return;
    setBusy(true);
    setError("");
    try {
      const action = linked[setup] ? "disconnect" : "login";
      const connected = await bridge({ uid: linked.uid, provider: setup, action, key });
      setLinks({ ...linked, [setup]: connected === true });
      if (connected) onModelChange(`desktop:${setup}`);
      else if (selected === setup) onModelChange(DEFAULT_CHAT_MODEL_TIER);
      setSetup(null);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^.*?Error: /, "") : "Connection failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("claude_link");
    if (outcome) {
      const messages: Record<string, string> = {
        connected: "Claude organization linked. Select Claude to start a text chat.",
        cancelled: "Claude approval did not complete.",
        failed: "Claude linking failed. Start again from the model menu.",
      };
      setClaudeNotice(messages[outcome] ?? messages.failed);
      url.searchParams.delete("claude_link");
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const connection = await readClaudeConnection(user, abort.signal);
        if (!abort.signal.aborted) setClaudeStatus({ uid: user.uid, connection });
      } catch {
        // Model selection remains available while connection status is offline.
      }
    })();
    return () => abort.abort();
  }, [user]);

  async function changeClaudeLink(method: "POST" | "DELETE") {
    if (!user || claudeBusy) return;
    setClaudeBusy(true);
    setClaudeNotice("");
    try {
      await changeClaudeConnection(user, method);
      if (method === "DELETE") {
        setClaudeStatus({ uid: user.uid, connection: { ...claude, linked: false } });
        if (usingClaude) onModelChange(DEFAULT_CHAT_MODEL_TIER);
        setClaudeNotice("Claude organization disconnected.");
      }
    } catch (error) {
      setClaudeNotice(error instanceof Error ? error.message : "Could not update the Claude link.");
    } finally {
      setClaudeBusy(false);
    }
  }

  const currentModelOption = useMemo(
    () => ({
      ...resolveChatModelOption(model),
      label: selected ? names[selected] : usingClaude ? "Claude" : "Rearvy",
      description: "Rearvy automatically assigns the strongest healthy specialist",
    }),
    [model, usingClaude, selected]
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button
            ref={modelTriggerRef}
            type="button"
            aria-label="Select model"
            className={cn(
              "group inline-flex items-center gap-1.5 rounded-[8px] border border-border/60 bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground/90 transition-all hover:border-border hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:scale-[0.98]",
              className
            )}
          >
            <span className="truncate max-w-[140px]">{currentModelOption.label}</span>
            <ChevronRight className="h-3 w-3 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          onCloseAutoFocus={(event) => {
            if (localAISetupOpen || setup) event.preventDefault();
          }}
          align="end"
          side="top"
          sideOffset={8}
          className="w-56 rounded-xl border border-border/80 bg-popover/95 p-1.5 shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/95"
        >
          <DropdownMenuGroup>
            {/* Model Submenu */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium text-foreground hover:bg-accent focus:bg-accent">
                <span className="text-muted-foreground">Model</span>
                <span className="font-semibold text-foreground">
                  {currentModelOption.label}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent
                  sideOffset={6}
                  className="max-h-[min(70vh,32rem)] w-64 overflow-y-auto rounded-xl border border-border/80 bg-popover/95 p-1.5 shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-neutral-900/95"
                >
                  <DropdownMenuLabel className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Available Models
                  </DropdownMenuLabel>
                  {availableModels.map((opt) => {
                    const isSelected = !selected && !usingClaude && opt.id === DEFAULT_CHAT_MODEL_TIER;
                    const isPrimary = opt.id === DEFAULT_CHAT_MODEL_TIER;

                    return (
                      <DropdownMenuItem
                        key={opt.id}
                        onClick={() => onModelChange(opt.id)}
                        className={cn(
                          "flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors hover:bg-accent focus:bg-accent",
                          isSelected && "bg-accent/80 font-semibold"
                        )}
                      >
                        <div className="flex flex-col min-w-0 pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate">{opt.label}</span>
                            {isPrimary && (
                              <span className="shrink-0 rounded bg-primary/10 px-1 py-0.2 text-[10px] font-bold text-primary dark:bg-primary/20">
                                Official
                              </span>
                            )}
                          </div>
                          {opt.description && (
                            <span className="text-[10px] text-muted-foreground truncate max-w-[190px]">
                              {opt.description}
                            </span>
                          )}
                        </div>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                  {linked && providers.map(provider => linked[provider] && (
                    <DropdownMenuItem key={provider} onSelect={() => onModelChange(`desktop:${provider}`)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs">
                      <span className="flex flex-col">{names[provider]}
                        <span className="text-[10px] text-muted-foreground">{provider === "claude" ? "Sonnet · API billing" : "Via Codex"} · Text only</span>
                      </span>
                      {selected === provider && <Check className="h-3.5 w-3.5" />}
                    </DropdownMenuItem>
                  ))}
                  {user && claude.linked && (
                    <DropdownMenuItem
                      onSelect={() => onModelChange(CLAUDE_LINKED_MODEL_TIER)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium">Claude</span>
                        <span className="text-[10px] text-muted-foreground">Text chat with linked billing</span>
                      </span>
                      {usingClaude && <Check aria-hidden="true" className="h-3.5 w-3.5" />}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            {linked && providers.map(provider => (
              <DropdownMenuItem key={provider} onSelect={() => { setError(""); setSetup(provider); }}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium">
                <span>{linked[provider] ? "Disconnect " : provider === "claude" ? "Connect " : "Log in with "}{names[provider]}</span>
                <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </DropdownMenuItem>
            ))}
            {user && claude.available && claude.canManage && (
              <DropdownMenuItem
                disabled={claudeBusy}
                onSelect={() => void changeClaudeLink(claude.linked ? "DELETE" : "POST")}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium"
              >
                <span>{claude.linked ? "Disconnect Claude" : "Link your Claude organization"}</span>
                <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => setLocalAISetupOpen(true)}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium hover:bg-accent focus:bg-accent"
            >
              <span>Run local Rearvy AI</span>
              <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {setup && linked && (
        <Dialog open onOpenChange={open => {
          if (open) return;
          if (busy) {
            void window.electron?.chatProvider?.({ uid: linked.uid, provider: setup, action: "cancel" }).catch(() => {});
          }
          setSetup(null);
        }}>
          <DialogContent onCloseAutoFocus={() => modelTriggerRef.current?.focus()}>
            <DialogHeader>
              <DialogTitle>{linked[setup] ? "Disconnect " : "Connect "}{names[setup]}</DialogTitle>
              <DialogDescription>
                {linked[setup] ? "Remove this connection from Rearvy on this computer?"
                  : (setup === "chatgpt" ? "Sign in through the installed Codex CLI in your browser. ChatGPT plan limits apply."
                    : "Sign in to Claude Console and create an API key. API usage is billed separately. The key stays in memory until you disconnect or quit Rearvy.") +
                    " Selecting this model sends up to 40 recent messages as text to " + (setup === "claude" ? "Anthropic." : "OpenAI.")}
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              const key = new FormData(event.currentTarget).get("key");
              event.currentTarget.reset();
              void connect(typeof key === "string" ? key.trim() : undefined);
            }}>
              {!linked[setup] && setup === "claude" && <>
                <Button type="button" variant="outline" onClick={() => void window.electron?.system?.openExternal("https://platform.claude.com/settings/keys")}>Sign in to Claude Console</Button>
                <Input name="key" type="password" autoComplete="off" required aria-label="Claude API key" placeholder="Claude API key" />
              </>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button type="submit" disabled={busy}>{busy ? "Please wait…" : linked[setup] ? "Disconnect" : setup === "chatgpt" ? "Log in with ChatGPT" : "Connect Claude"}</Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {claudeNotice && <p role="status" className="text-xs text-muted-foreground">{claudeNotice}</p>}
      <LocalAISetupDialog
        open={localAISetupOpen}
        onOpenChange={setLocalAISetupOpen}
        onReturnFocus={() => modelTriggerRef.current?.focus()}
      />
    </>
  );
}

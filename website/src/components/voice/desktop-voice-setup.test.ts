import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import type { User } from "firebase/auth";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { auth } from "@/lib/firebase/client";
import type { DesktopVoicePermissionState } from "@/lib/desktop/voice-permissions";
import { fireEvent, withDom } from "@/app/dictation-overlay/notch/notch-test-support";
import { RearvyLoginForm } from "@/components/auth/rearvy-login-form";
import { DesktopVoiceSetup } from "./desktop-voice-setup";

function createPermissionState(): DesktopVoicePermissionState {
  return {
    version: 1,
    completed: false,
    platform: "win32",
    updatedAt: null,
    os: { microphone: "not-required", screenContext: "not-required", textInsertion: "not-required" },
    grants: {
      microphone: false,
      textInsertion: false,
      screenContext: false,
      wakeListening: false,
      notifications: false,
      mediaPlayback: true,
      powerStatus: true,
    },
    preferences: { displayName: "Alex", microphoneDeviceId: "", ambience: true, spokenWelcome: true },
  };
}

function createRouterStub(calls: { replace: string[]; refresh: number }): AppRouterInstance {
  return {
    back: () => {},
    forward: () => {},
    refresh: () => { calls.refresh += 1; },
    push: () => {},
    replace: (href: string) => { calls.replace.push(href); },
    prefetch: () => {},
    bfcacheId: "test",
  };
}

function wrapNextNavigation(
  node: ReturnType<typeof createElement>,
  search: string,
  router: AppRouterInstance
) {
  return createElement(
    AppRouterContext.Provider,
    { value: router },
    createElement(SearchParamsContext.Provider, { value: new URLSearchParams(search) }, node)
  );
}

async function withNextDom(run: Parameters<typeof withDom>[0]) {
  return withDom(async (harness) => {
    const previousSelf = Object.getOwnPropertyDescriptor(globalThis, "self");
    Object.defineProperty(globalThis, "self", { configurable: true, writable: true, value: harness.window });
    try {
      await run(harness);
    } finally {
      if (previousSelf) Object.defineProperty(globalThis, "self", previousSelf);
      else Reflect.deleteProperty(globalThis, "self");
    }
  });
}

test("desktop voice setup embeds the Rearvy login form directly and advances to permissions on sign-in", async (t) => {
  const authListeners = new Set<(user: User | null) => void>();
  let signedInUser: User | null = null;
  const notifyAuth = (user: User | null) => {
    signedInUser = user;
    for (const listener of authListeners) listener(user);
  };
  const authMock = auth as unknown as {
    onAuthStateChanged: (cb: (user: User | null) => void) => () => void;
  };
  t.mock.method(authMock, "onAuthStateChanged", (cb: (user: User | null) => void) => {
    authListeners.add(cb);
    queueMicrotask(() => cb(signedInUser));
    return () => {
      authListeners.delete(cb);
    };
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));

  await withNextDom(async ({ document, window, render }) => {
    const state = createPermissionState();
    const routerCalls = { replace: [] as string[], refresh: 0 };
    const router = createRouterStub(routerCalls);
    Object.assign(window as unknown as { electron?: unknown }, {
      electron: {
        system: { openExternal: async () => ({ ok: true as const }) },
        voicePermissions: {
          get: async () => state,
          set: async () => state,
          preferences: async () => state,
          selectMicrophone: async () => state,
          complete: async () => ({ ...state, completed: true }),
          openSetup: async () => ({ ok: true }),
          openAudioSettings: async () => ({ ok: true }),
          onChange: () => () => {},
        },
      },
    });

    // Step through welcome -> name -> account on first-run launch.
    await render(
      wrapNextNavigation(
        createElement(DesktopVoiceSetup),
        "redirect=%2Fchat%2Fnew",
        router
      )
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const beginButton = Array.from(document.querySelectorAll("button")).find((b) =>
      /Begin setup/.test(b.textContent ?? "")
    );
    assert.ok(beginButton);
    await act(async () => {
      fireEvent(window, beginButton, "Event", "click");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const nameForm = document.querySelector("form");
    assert.ok(nameForm);
    await act(async () => {
      fireEvent(window, nameForm, "Event", "submit", { cancelable: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    assert.doesNotMatch(document.body.textContent, /Your Rearvy account/);
    assert.doesNotMatch(document.body.textContent, /Sign in with email/);
    assert.match(document.body.textContent, /Sign in to Rearvy/);
    assert.ok(document.querySelector('input[name="email"]'));
    assert.ok(document.querySelector('input[name="password"]'));
    assert.match(document.body.textContent, /Sign in with Rearvy/);
    assert.match(document.body.textContent, /Sign in with Google/);
    assert.match(document.body.textContent, /Sign in with Apple/);

    const signupLink = document.querySelector("a");
    assert.ok(signupLink);
    const parsedSignup = new URL(signupLink.getAttribute("href") ?? "", "http://localhost:3000");
    assert.equal(parsedSignup.pathname, "/signup");
    assert.equal(
      parsedSignup.searchParams.get("redirect"),
      "/desktop-setup?permissions=1&redirect=%2Fchat%2Fnew"
    );

    signedInUser = {
      uid: "user-1",
      email: "alex@example.com",
      displayName: "Alex",
      photoURL: "",
      getIdToken: async () => "id-token",
    } as unknown as User;
    await act(async () => {
      notifyAuth(signedInUser);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    assert.match(document.body.textContent, /Choose your permissions/);
    assert.deepEqual(routerCalls.replace, []);
    assert.equal(routerCalls.refresh, 0);
  });
});

test("RearvyLoginForm honors redirect query params when preferDefaultRedirect is false and ignores them when true", async (t) => {
  const authMock = auth as unknown as {
    onAuthStateChanged: (cb: (user: User | null) => void) => () => void;
  };
  let notifyAuth: ((user: User | null) => void) | null = null;
  t.mock.method(authMock, "onAuthStateChanged", (cb: (user: User | null) => void) => {
    notifyAuth = cb;
    queueMicrotask(() => cb(null));
    return () => {
      notifyAuth = null;
    };
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));

  await withNextDom(async ({ render }) => {
    const fakeUser = {
      uid: "user-2",
      displayName: "Sam",
      photoURL: "",
      getIdToken: async () => "token",
    } as unknown as User;

    const redirectCalls = { replace: [] as string[], refresh: 0 };
    await render(
      wrapNextNavigation(
        createElement(RearvyLoginForm, {
          key: "default",
          defaultRedirect: "/chat",
          title: "Welcome back",
          description: "Sign in to Rearvy AI",
        }),
        "redirect=%2Fdesktop-setup%3Fpermissions%3D1%26redirect%3D%2Fchat%2Fnew",
        createRouterStub(redirectCalls)
      )
    );
    await act(async () => {
      notifyAuth?.(fakeUser);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(redirectCalls.replace, ["/desktop-setup?permissions=1&redirect=/chat/new"]);

    const lockedCalls = { replace: [] as string[], refresh: 0 };
    await render(
      wrapNextNavigation(
        createElement(RearvyLoginForm, {
          key: "locked",
          defaultRedirect: "/glims-auth?state=abc",
          preferDefaultRedirect: true,
          title: "Sign in with Rearvy",
          description: "Continue to Glims",
        }),
        "redirect=%2Fother",
        createRouterStub(lockedCalls)
      )
    );
    await act(async () => {
      notifyAuth?.(fakeUser);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(lockedCalls.replace, ["/glims-auth?state=abc"]);
  });
});

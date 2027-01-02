// Run against the dedicated local demo pair only. See docs/MANPOWER.md.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { chromium, _electron } = require("playwright-core");
const host = "http://localhost:3000";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const desktop = path.resolve(__dirname, "../../desktop-app");

async function account() {
  const email = "chat-" + randomUUID() + "@example.test",
    password = randomUUID();
  const result = await fetch(
    "http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-rearvy-staffing",
    {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  assert.ok(result.ok, "Local Auth emulator required");
  const { idToken } = await result.json();
  assert.equal(
    JSON.parse(Buffer.from(idToken.split(".")[1], "base64url")).aud,
    "demo-rearvy-staffing",
  );
  return { email, password };
}

async function main() {
  const target = process.argv[2];
  assert.ok(["web", "win", "installed"].includes(target), "Choose web, win or installed");
  const installed = target === "installed";
  const user = await account();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-chat-test-"));
  let app, browser;
  try {
    let page;
    if (target === "win" || installed) {
      app = await _electron.launch({
        executablePath: installed
          ? path.join(process.env.LOCALAPPDATA, "Programs", "Rearvy", "Rearvy.exe")
          : path.join(desktop, "node_modules/electron/dist/electron.exe"),
        args: ["--disable-gpu", "--user-data-dir=" + dir, ...(installed ? [] : [desktop])],
        env: {
          ...process.env,
          REARVY_DESKTOP_OPEN_DEVTOOLS: "0",
          REARVY_DESKTOP_DEV_URL: host + "/login",
          REARVY_DESKTOP_APP_URL: host + "/login",
          REARVY_DESKTOP_AUTO_START_WEBSITE: "0",
          REARVY_DESKTOP_REMOTE_FALLBACK_URL: host + "/login",
          REARVY_DESKTOP_WAIT_FOR_APP_URL: "0",
        },
        timeout: 120000,
      });
      await app.firstWindow({ timeout: 120000 });
      const runtime = await app.evaluate(({ app }) => ({
        packaged: app.isPackaged,
        profile: app.getPath("userData"),
        version: app.getVersion(),
      }));
      assert.equal(runtime.packaged, installed);
      assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(dir).toLowerCase());
      console.log("Desktop runtime", runtime.version, installed ? "installed" : "development");
      const isMain = (w) =>
        w.url().startsWith(host + "/") &&
        !/dictation|devtools|overlay/.test(w.url());
      for (let i = 0; i < 240 && !page; i++) {
        page = app.context().pages().find(isMain);
        if (!page) await wait(500);
      }
      assert.ok(page, "Local Electron window did not open");
    } else {
      browser = await chromium.launch({ channel: "chrome", headless: true });
      page = await browser.newPage({
        viewport: { width: 1300, height: 840 },
        acceptDownloads: true,
      });
    }
    page.setDefaultTimeout(65000);
    await page.goto(host + "/chat/new", {
      waitUntil: "domcontentloaded",
      timeout: 120000,
    });
    await page.locator("#email").waitFor();
    assert.equal(new URL(page.url()).origin, host);
    await page
      .getByText(/Running in emulator mode/)
      .first()
      .waitFor({ state: "attached" });
    await page.locator("#email").fill(user.email);
    await page.locator("#password").fill(user.password);
    await page.locator("#password").press("Enter");
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await box.waitFor();
    await page
      .getByText("Context tokens", { exact: true })
      .first()
      .waitFor({ state: "attached", timeout: 110000 });
    const close = page.getByText("Close notch", { exact: true });
    if (await close.isVisible()) await close.click();
    await page.bringToFront();
    // Allow the authenticated Chat route to finish switching from the login shell.
    await page.waitForURL(/\/chat(?:\/|$)/);
    await wait(1800);
    async function send(prompt, files) {
      assert.equal(new URL(page.url()).origin, host);
      await box.fill(prompt);
      if (files.length) {
        await page
          .locator("input[type=file]:not([accept])")
          .first()
          .setInputFiles(files);
        await wait(500);
      }
      if ((await box.inputValue()) !== prompt) await box.fill(prompt);
      const submit = page.getByRole("button", { name: "Send message", exact: true });
      await submit.click();
    }
    try {
      await workflows({ page, app, dir, send });
    } catch (error) {
      console.error((await page.locator("body").innerText()).slice(-450));
      throw error;
    }
  } finally {
    if (app) await app.close();
    if (browser) await browser.close();
    // This directory is allocated by mkdtemp for this invocation only.
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}

async function workflows({ page, app, dir, send }) {
  const client = "Demo" + randomUUID().slice(0, 8);
  const state = {};
  const record = (kind, fields) => ({
    op: "save",
    data: { kind, client, ...fields },
  });
  const file = (name, text) => ({
    name,
    mimeType: name.endsWith("csv") ? "text/csv" : "text/plain",
    buffer: Buffer.from(text),
  });
  async function reply(prompt, check, files = []) {
    console.log("Checking", String(check));
    const sent = typeof prompt === "string" ? prompt : JSON.stringify(prompt);
    let active;
    const observed = page
      .waitForResponse(
        (r) => {
          if (
            new URL(r.url()).pathname !== "/api/manpower" ||
            !r.request().headers()["content-type"]?.includes("application/json")
          )
            return false;
          const d = r.request().postDataJSON();
          if (d.action === "run") {
            active = d.id;
            return !r.ok();
          }
          return d.action === "result" && d.id === active;
        },
        { timeout: 125000 },
      )
      .catch((error) => {
        if (error.name !== "TimeoutError") throw error;
        return null;
      });
    if (prompt === null)
      await page
        .getByRole("button", { name: "Confirm changes" })
        .last()
        .click();
    else
      await send(
        typeof prompt === "string" ? sent : "/manpower " + sent,
        files,
      );
    const r = await observed;
    if (!r)
      throw Error(
        active
          ? "Request completed but protected result was not displayed"
          : "Chat did not submit the staffing request",
      );
    const data = await r.json();
    console.log(data.text?.slice(0, 110));
    assert.ok(r.ok(), data.error || "Failed request");
    await page
      .getByText(data.text.split("\n")[0].slice(0, 55), { exact: false })
      .last()
      .waitFor({ timeout: 35000 });
    await page
      .getByText("Preparing workspace reply…", { exact: false })
      .first()
      .waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.hidden);
    await page.waitForURL((url) => url.origin === host &&
      /^\/chat\/[^/]+$/.test(url.pathname) && url.pathname !== "/chat/new");
    await page.getByRole("button", { name: "Send message", exact: true }).last().waitFor();
    await page
      .getByText(check)
      .last()
      .waitFor({ state: "visible", timeout: 25000 });

    assert.match(JSON.stringify(data), check);

    if (data.confirm) return reply(null, /saved|processed|invitation|updated/i);
    return data;
  }
  if (process.argv[3]) {
    if (process.argv[3] === "connections") {
      const apps = await reply("/checkapps", /Connection checks/);
      assert.equal(apps.grid.length, 4);
      assert.ok(apps.grid.every((row) => row.status === "Connect account"));
      for (const [label, slug] of [
        ["Google Sheets", "google-drive"],
        ["Excel for Business", "excel"],
        ["Gmail", "gmail"],
        ["Google Calendar", "google-calendar"],
      ]) {
        const pending = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
            "/api/integrations/" + slug + "/connect",
        );
        await page
          .getByRole("button", { name: "Connect " + label, exact: true })
          .last()
          .click();
        const res = await pending;
        assert.equal(res.status(), 200, label + " initiation");
        const url = new URL((await res.json()).url);
        const ms = slug === "excel";
        assert.equal(
          url.origin,
          ms
            ? "https://login.microsoftonline.com"
            : "https://accounts.google.com",
        );
        assert.equal(
          url.searchParams.get("redirect_uri"),
          host +
            "/api/integrations/" +
            (ms ? "excel" : "google-analytics") +
            "/callback",
        );
        assert.ok(url.searchParams.get("state"));
        console.log("PASS", label, "OAuth start");
        for (const tab of page.context().pages())
          if (tab !== page && (!app || tab.url().startsWith(url.origin)))
            await tab.close();
        await page.bringToFront();
      }
      await reply("/broker", /Alpaca paper/);
      const candle = await reply(
        "/market BTCUSDT H1",
        /Latest available candle/,
      );
      assert.ok(candle.grid[0].close > 0);
      console.log("PASS market and broker status");
    }
    if (["estate", "industry"].includes(process.argv[3])) {
      const lead = await reply(
        "/estate lead Mira | rent | AED 95000 | Business Bay | 1",
        /Review personal lead/,
      );
      const listing = await reply(
        "/estate property Bay One | rent | AED 90000 | apartment | Business Bay | Dubai | UAE | 1",
        /Review personal active listing/,
      );
      const matches = await reply(
        "/estate match " + lead.grid[0].id,
        /Listing matches/,
      );
      assert.equal(matches.grid[0].id, listing.grid[0].id);
      assert.equal(matches.grid[0].score, 100);
      await reply(
        "/estate viewing " +
          lead.grid[0].id +
          " " +
          listing.grid[0].id +
          " 2035-01-06T14:00:00+04:00 30 Asia/Dubai",
        /Review proposed viewing/,
      );
      const briefing = await reply(
        "/estate list",
        /Personal real estate briefing/,
      );
      assert.equal(briefing.grid.length, 3);
      console.log("PASS estate");
    }
    if (["commercial", "industry"].includes(process.argv[3])) {
      const purchase = await reply(
        "/commercial purchase BOLT 20 AED 10 from Gulf Supply",
        /Review Purchase order/,
      );
      await reply(
        "/commercial receive BOLT " + purchase.grid[0].id,
        /Review Goods receipt/,
      );
      const quote = await reply(
        "/commercial quote BOLT 5 AED 16 to City Works",
        /Review Quotation/,
      );
      const invoice = await reply(
        "/commercial sell BOLT " + quote.grid[0].id,
        /Review Invoice/,
      );
      assert.match(invoice.pdf, /Subtotal AED 80.00/);
      await reply(
        "/commercial paid BOLT " + quote.grid[0].id,
        /Review Payment received/,
      );
      await reply("/commercial stock BOLT", /15 in stock.*30.00 gross profit/);
      console.log("PASS commercial");
    }
    if (["paper", "industry"].includes(process.argv[3])) {
      await reply("/paper buy ACME 10 USD 20", /Review paper buy/);
      await reply("/paper sell ACME 4 USD 23", /Review paper sell/);
      const position = await reply(
        "/paper position ACME at 22",
        /unrealized USD 12.00/,
      );
      assert.equal(position.grid[0].realized, "12.00");
      await reply(
        "/market BTCUSDT H1",
        /Latest available candle|Market data unavailable/,
      );
      console.log("PASS paper");
    }
    return;
  }
  async function download(format) {
    if (app) {
      const filename = dir + "/test-" + Date.now() + "." + format.toLowerCase();
      const win = await app.browserWindow(page);
      await win.evaluate(
        (w, filename) =>
          w.webContents.session.once("will-download", (event, item) =>
            item.setSavePath(filename),
          ) && true,
        filename,
      );
      await page
        .getByRole("button", { name: "Download " + format, exact: true })
        .last()
        .click();
      for (let i = 0; i < 100 && !fs.existsSync(filename); i++) await wait(300);
      const bytes = fs.readFileSync(filename);
      assert.equal(
        bytes.subarray(0, 2).toString(),
        format === "PDF" ? "%P" : "PK",
      );
      console.log(format, bytes.length);
      return;
    }
    const [d] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }),
      page
        .getByRole("button", { name: "Download " + format, exact: true })
        .last()
        .click(),
    ]);
    const bytes = fs.readFileSync(await d.path());
    assert.equal(
      bytes.subarray(0, 2).toString(),
      format === "PDF" ? "%P" : "PK",
    );
    console.log(format, bytes.length);
  }
  async function step(i, fn) {
    await fn();
    console.log("PASS", i);
  }
  await step(1, async () => {
    const result = await reply(
      "Read demand letter for client " + client,
      /Missing.*rate/i,
      [
        file(
          "letter.txt",
          "Demand letter\nClient: " +
            client +
            "\nRole: Electrician\nHeadcount: 20\nLocation: Dubai\nStart: 2027-03-01\nRequirements: Wiring\nTerms: 8 hours per day\n",
        ),
      ],
    );
    state.job = result.grid[0].id;
    assert.equal(result.grid[0].headcount, 20);
    assert.equal(result.grid[0].rate, undefined);
    // Open the saved receipt from its preview without submitting a second change.
    const receipt = page
      .getByRole("button", { name: "View saved result" })
      .first();
    await receipt.click();
    await receipt.waitFor({ state: "detached" });
    await page
      .getByText(/1 record[s]? saved/)
      .first()
      .waitFor({ state: "visible" });
  });
  await step(2, async () => {
    const roster =
      "name,skills,available,email\nRavi,Wiring,yes,ravi@example.test\nBen,Wiring,no,ben@example.test\nSam,Testing,yes,sam@example.test\n";
    const res = await reply(
      "Import CVs for client " + client,
      /3 records ready/,
      [
        file("roster.csv", roster),
        file("copy.csv", roster),
        file("bad.csv", "missing\nunknown"),
      ],
    );
    state.ids = res.grid.slice(0, 3).map((g) => g.id);
    assert.equal(state.ids.length, 3);
    assert.ok(state.ids.every(Boolean));
    assert.match(res.text, /3 skipped/);
    assert.match(res.text, /failed file numbers: 3/);
    await download("XLSX");
  });
  const job = state.job,
    [candidate, ben, sam] = state.ids;
  await step(3, async () => {
    const m = await reply(
      "Find available candidates with Wiring skills for vacancy " + job,
      /1 available/,
    );
    assert.equal(m.grid.find((r) => r.id === ben).availability, "Unavailable");
  });
  await step(4, async () => {
    const interviews = await reply(
      "Prepare interviews for candidates " +
        [candidate, ben, sam].join(", ") +
        " for vacancy " +
        job +
        " at 2027-02-20T10:00:00+04:00",
      /Draft invitation/,
    );
    assert.equal(interviews.grid.length, 3);
  });
  await step(5, async () => {
    const r = await reply(
      "Create a client submission PDF named Shortlist for vacancy " +
        job +
        " using only candidates " +
        candidate +
        " and " +
        sam,
      /Shortlist/,
    );
    assert.match(r.pdf, /Ravi/);
    assert.doesNotMatch(r.pdf, /@|Ben/);
    await download("PDF");
  });
  await step(6, async () => {
    await reply(
      record("document", {
        name: "Passport",
        candidate,
        type: "passport",
        status: "received",
        expires: "2023-01-01",
      }),
      /Passport/,
    );
    const docs = await reply(
      "Check candidates for missing visas and expired passports",
      /Agency checklist/,
    );
    assert.ok(
      docs.grid.some((g) => g.id === candidate && g.status === "Expired"),
    );
    assert.ok(
      docs.grid.some((g) => g.id === candidate && g.status === "Missing"),
    );
  });
  await step(7, async () => {
    const r = await reply(
      "Mark candidate " +
        candidate +
        " as Deployed for vacancy " +
        job +
        " on 2027-03-01",
      /Deployed/,
    );
    assert.equal(r.grid[0].candidate, candidate);
  });
  await step(8, async () => {
    const r = await reply(
      "Quote 20 workers for 2 days at AED 100 per worker per day with AED 80 cost per worker per day",
      /Gross profit 800/,
    );
    assert.match(r.pdf, /4000/);
    assert.doesNotMatch(r.pdf, /cost|profit|margin/);
  });
  await step(9, async () => {
    await reply(
      record("shift", {
        name: "Night",
        start: "2027-03-01T21:00:00+04:00",
        end: "2027-03-02T05:00:00+04:00",
        required: 4,
        workers: [candidate, sam],
      }),
      /Night/,
    );
    await reply(
      record("shift", {
        name: "Other",
        start: "2027-03-02T01:00:00+04:00",
        end: "2027-03-02T06:00:00+04:00",
        required: 1,
        workers: [sam],
      }),
      /Other/,
    );
    const r = await reply(
      "Check shift coverage on 2027-03-02",
      /Shift coverage/,
    );
    assert.ok(r.grid.some((g) => g.shortage === 2 && g.overlap === sam));
  });
  await step(10, async () => {
    for (const [i, hours] of [20, 20, 20, 20, 5].entries()) {
      await reply(
        record("time", {
          name: "Shift " + i,
          candidate,
          on: "2027-03-0" + (i + 1),
          hours,
          approved: true,
          disputed: i === 4,
        }),
        /Shift \d/,
      );
    }
    const r = await reply(
      "Draft an invoice for client " +
        client +
        " for March 2027 at AED 25 per hour",
      /2000\.00/,
    );
    assert.ok(r.grid.some((g) => g.hours === 5 && g.state === "Disputed"));
    assert.match(r.pdf, /80 approved hours/);
  });
  await reply("/manpower sync now", /Choose a connected account/);
}
// Playwright can keep idle timers alive after the local client has closed.
// Wait for the workflow and its cleanup before exiting this standalone CLI.
main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  },
);

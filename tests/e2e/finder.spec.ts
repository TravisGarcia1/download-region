import { expect, test, type Page } from "@playwright/test";
import { pageHeaders } from "../../headers";

const regions = [
  { cell: 1, name: "US - Chicago", load: 60, hosts: ["cache1-ord1.steamcontent.com"] },
  { cell: 4, name: "UK - London", load: 40, hosts: ["cache1-lhr1.steamcontent.com"] },
  { cell: 52, name: "Australia - Sydney", load: 20, hosts: ["cache1-syd1.steamcontent.com"] },
];
const paris = {
  cell: 14,
  name: "France - Paris",
  load: 30,
  hosts: ["cache1-par1.steamcontent.com"],
};
const tokyo = {
  cell: 32,
  name: "Japan - Tokyo",
  load: 30,
  hosts: ["cache1-tyo1.steamcontent.com"],
};
const pingDelayMs: Record<string, number> = {
  ord1: 120,
  lhr1: 20,
  syd1: 250,
  par1: 300,
  tyo1: 350,
};
const chunkDelayMs: Record<string, number> = {
  ord1: 10,
  lhr1: 1100,
  syd1: 1200,
  par1: 200,
  tyo1: 1200,
};

async function mockSteam(page: Page, listed = regions): Promise<void> {
  await page.route("**/api/servers", (route) =>
    route.fulfill({ json: { regions: listed, chunksOk: true } }),
  );
  await page.route("https://*.steamcontent.com/**", async (route) => {
    const url = route.request().url();
    const site = /-([a-z]{3}\d)\./.exec(url)?.[1] ?? "";
    const delays = url.includes("/chunk/") ? chunkDelayMs : pingDelayMs;
    await new Promise((resolve) => setTimeout(resolve, delays[site] ?? 0));
    await route.fulfill({ status: 200, body: "" });
  });
}

test("one click recommends the region with the fastest download", async ({ page }) => {
  await mockSteam(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await expect(page.locator("#speed-stat")).toContainText("Mbps");
  const rows = page.locator("#list li");
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toContainText("Australia - Sydney");
});

test("gives every region a short download and the 3 fastest a full test", async ({ page }) => {
  await mockSteam(page, [...regions, paris]);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await expect(page.locator("#list li")).toHaveCount(3);
  await expect(page.locator("#list")).toContainText("France - Paris");
  await expect(page.getByRole("heading", { name: "Short download" })).toBeVisible();
  await expect(page.locator("#rest li:not([aria-hidden])")).toHaveText([
    /Australia - Sydney\s*\d+ Mbps/,
  ]);
});

test("downloads from several regions at once when the line has room", async ({ page }) => {
  await mockSteam(page, [...regions, tokyo]);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  const downloading = page.locator("#rest li", { hasText: "Downloading…" });
  await expect(downloading).toHaveText([/Australia - Sydney/, /Japan - Tokyo/], {
    timeout: 30_000,
  });
  await expect(page.locator("#status")).toHaveText("Testing the fastest again", {
    timeout: 10_000,
  });
  await expect(downloading).toHaveCount(1);
});

test("times a region's next server when the first stops answering", async ({ page }) => {
  await mockSteam(page);
  let asked = 0;
  await page.route("https://cache2-ord1.steamcontent.com/**", (route) =>
    asked++ === 0 ? route.fulfill({ status: 200, body: "" }) : route.abort(),
  );
  const chicago = {
    cell: 1,
    name: "US - Chicago",
    load: 60,
    hosts: ["cache2-ord1.steamcontent.com", "cache1-ord1.steamcontent.com"],
  };
  await page.route("**/api/servers", (route) =>
    route.fulfill({ json: { regions: [chicago], chunksOk: false } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago");
  expect(asked).toBeGreaterThan(1);
});

test("starts timing when one server never answers", async ({ page }) => {
  await mockSteam(page);
  await page.route("https://cache1-syd1.steamcontent.com/**", () => undefined);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#readout")).toHaveText("2", { timeout: 4500 });
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
});

test("measures a line too slow to finish a chunk within the short download", async ({ page }) => {
  await mockSteam(page, [paris]);
  await page.route("https://*.steamcontent.com/**/chunk/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2200));
    await route.fulfill({ status: 200, body: "" });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best-speed")).toContainText("Mbps", { timeout: 25_000 });
});

test("says so when no download finished", async ({ page }) => {
  await mockSteam(page);
  await page.route("https://*.steamcontent.com/**/chunk/**", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("UK - London", { timeout: 30_000 });
  await expect(page.locator("#rank-note")).toContainText("No full download finished");
});

test("ranks by response time when Steam's test files are missing", async ({ page }) => {
  await mockSteam(page);
  await page.route("**/api/servers", (route) =>
    route.fulfill({ json: { regions, chunksOk: false } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("UK - London", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Response time only" })).toBeVisible();
  await expect(page.locator("#rest li:not([aria-hidden])").first()).toHaveText(
    /UK - London\s*\d+ ms/,
  );
});

test("offers the heavier test when the quick test hits its data limit", async ({ page }) => {
  await mockSteam(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best-speed")).toContainText("+ Mbps", { timeout: 30_000 });
  await page
    .getByRole("button", { name: "Run the heavier test to measure your full speed" })
    .click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await expect(page.locator("#capped-note")).toBeHidden();
});

test("keeps the screen on only while the test runs", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.wakeLock.request = () => {
      document.documentElement.dataset.screen = "kept on";
      const release = () => {
        document.documentElement.dataset.screen = "released";
        return Promise.resolve();
      };
      return Promise.resolve(Object.assign(new EventTarget(), { release }) as WakeLockSentinel);
    };
  });
  await mockSteam(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-screen", "kept on");
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 25_000 });
  await expect(page.locator("html")).toHaveAttribute("data-screen", "released");
});

test("starts even when the screen request never settles", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.wakeLock.request = () => new Promise(() => undefined);
  });
  await page.route("**/api/servers", (route) => route.fulfill({ status: 502, json: {} }));
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#error-text")).toContainText("Couldn't reach Steam's server list");
});

test("shows a clear error when the server list is down", async ({ page }) => {
  await page.route("**/api/servers", (route) => route.fulfill({ status: 502, json: {} }));
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#error-text")).toContainText("Couldn't reach Steam's server list");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("selects the region name when copying is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () =>
      Promise.reject(new DOMException("denied", "NotAllowedError"));
  });
  await mockSteam(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await page.getByRole("button", { name: "Copy region name" }).click();
  await expect(page.getByRole("button", { name: /Couldn't copy/ })).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("US - Chicago");
});

test("copies the region name", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = (text: string) => {
      document.documentElement.dataset.copied = text;
      return Promise.resolve();
    };
  });
  await mockSteam(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await page.getByRole("button", { name: "Copy region name" }).click();
  await expect(page.getByRole("button", { name: "Region name copied" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-copied", "US - Chicago");
});

test("remembers a light or dark theme choice", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  const toggle = page.getByRole("button", { name: "Dark theme" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    "rgb(18, 13, 12)",
  );

  await toggle.click();
  await page.reload();
  await expect(html).not.toHaveAttribute("data-theme");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
});

test("simple view keeps the answer box, lists every region after a test and stays on", async ({
  page,
}) => {
  await mockSteam(page);
  await page.goto("/");
  const simple = page.getByRole("switch", { name: /Simple/ });
  const extras = [".map", "#about", "#questions"].map((s) => page.locator(s));
  const lists = page.locator(".lists");
  const heavier = page.getByRole("button", { name: /heavier test/ });
  await expect(simple).toHaveAttribute("aria-checked", "false");
  for (const extra of extras) await expect(extra).toBeVisible();

  await simple.click();
  await page.reload();
  await expect(simple).toHaveAttribute("aria-checked", "true");
  for (const extra of extras) await expect(extra).toBeHidden();
  await expect(lists).toBeHidden();
  await expect(heavier).toBeVisible();

  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await expect(lists).toBeVisible();
  await expect(page.locator("#list li").first()).toContainText("Mbps");

  await simple.click();
  await page.reload();
  for (const extra of extras) await expect(extra).toBeVisible();
});

test("how it works and the questions start collapsed and open on request", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  const answer = page.getByText("In Steam, open Settings, then Downloads");
  await expect(answer).toBeHidden();
  await page.getByText("Questions", { exact: true }).click();
  await expect(answer).toBeVisible();

  const about = page.getByText("Your browser times how quickly");
  await expect(about).toBeHidden();
  if (isMobile) return;
  await page.getByRole("link", { name: "How it works" }).click();
  await expect(about).toBeVisible();
});

test("footer links reach the privacy and terms pages", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "More pages" })
    .getByRole("link", { name: "Privacy" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
  await page.getByRole("link", { name: "Terms" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Terms" })).toBeVisible();
  const theme = page.getByRole("button", { name: "Dark theme" });
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("runs a whole test under the site's real security headers", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await mockSteam(page);
  const response = await page.goto("/");
  const served = response?.headers() ?? {};
  for (const [name, value] of Object.entries(pageHeaders())) {
    expect(served[name.toLowerCase()], name).toBe(value);
  }
  await page.getByRole("button", { name: "Dark theme" }).click();
  await page.getByRole("button", { name: "Find my fastest server" }).click();
  await expect(page.locator("#best")).toHaveText("US - Chicago", { timeout: 30_000 });
  await page.getByRole("button", { name: "Copy region name" }).click();
  expect(errors).toEqual([]);
});

test("names the closest regions for a chosen place without moving the page", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/best-steam-download-region/");
  const answer = page.locator("#closest");
  const height = (await answer.boundingBox())?.height;
  const place = page.getByLabel("Your state, province or country");
  await place.selectOption("Minnesota");
  await expect(answer).toHaveText(
    "Start with US - Minneapolis, then try US - Chicago or US - Dallas.",
  );
  expect((await answer.boundingBox())?.height).toBe(height);
  await place.selectOption("Choose a place");
  await expect(answer).toBeEmpty();
  expect(errors).toEqual([]);
});

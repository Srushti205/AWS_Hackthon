import "dotenv/config";
import { chromium } from "playwright-core";

const BROWSERLESS_ENDPOINT = "wss://production-sfo.browserless.io";
const TARGET_URL = "https://example.com/";

async function main() {
  const token = process.env.BROWSERLESS_TOKEN;
  if (!token) {
    console.error("BROWSERLESS_TOKEN is not set. Add it to server/.env and try again.");
    process.exitCode = 1;
    return;
  }

  // Connect to Browserless over CDP. The token stays in the env, never in code.
  const browser = await chromium.connectOverCDP(
    `${BROWSERLESS_ENDPOINT}?token=${encodeURIComponent(token)}`
  );
  try {
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = await context.newPage();
    await page.goto(TARGET_URL);
    console.log(`The page's title is: ${await page.title()}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("Browserless example failed:", error.message);
  process.exitCode = 1;
});
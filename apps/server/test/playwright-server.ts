// All Playwright browsers share one loopback address. A burst of unrelated
// guests joining consecutive matches must not spend the next game's quota.
// The production limiter is exercised separately in server.test.ts.
import { createApp } from "../src/app.js";
import { mailConfigFromEnv } from "../src/mail.js";

const email = mailConfigFromEnv(process.env);
const app = createApp({
  dbPath: ":memory:",
  webDist: null,
  aiDelayMs: 50,
  rateLimitPerSecond: 80,
  ...(email ? { email } : {}),
});
app.server.listen(Number(process.env.PORT), "localhost");

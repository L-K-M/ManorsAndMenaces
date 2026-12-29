import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MatchNotice } from "@manors-menaces/protocol";
import { createApp } from "../src/app.js";
import type { Mail } from "../src/mail.js";
import { actorOf } from "../src/notices.js";

// After a restart, a waiting player's turn notice is sent only if it was
// never handed over before (durably remembered per match, seat, kind and
// revision), so a crash loop cannot re-mail every waiting player, and a
// notice no channel took is retried, up to a limit.

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function tempDb(): string {
  dir = mkdtempSync(join(tmpdir(), "mm-renotify-"));
  return join(dir, "test.sqlite");
}

interface Sent {
  userId: string;
  notice: MatchNotice;
}

/** An app whose notice transport records (and by default accepts) every notice. */
async function makeApp(dbPath: string, sent: Sent[], accept = true): Promise<ReturnType<typeof createApp>> {
  const app = createApp({
    dbPath,
    webDist: null,
    aiDelayMs: 5,
    rateLimitPerSecond: 10_000,
    notify: (userId, notice) => {
      if (accept) sent.push({ userId, notice });
      return accept;
    },
  });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  return app;
}

/** Creates a two-player match through the service and returns its id and players. */
function twoPlayerMatch(app: ReturnType<typeof createApp>): { matchId: string; aliceId: string; bobId: string } {
  const alice = app.service.createGuest("Alice");
  const bob = app.service.createGuest("Bob");
  const aliceUser = app.service.authenticate(alice.token);
  const bobUser = app.service.authenticate(bob.token);
  const { matchId, inviteCode } = app.service.createMatch(aliceUser, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
  app.service.joinMatch(bobUser, inviteCode, "Bob");
  return { matchId, aliceId: alice.userId, bobId: bob.userId };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("notices handed over durably across restarts", () => {
  it("sends the waiting-turn notice once, and never again after later restarts", async () => {
    const db = tempDb();
    const sent: Sent[] = [];
    let app = await makeApp(db, sent);
    twoPlayerMatch(app);
    await flush(); // the match-start notice is marked sent
    await app.close();

    // Ten quick restarts: the first may re-send only if the first start never
    // handed it over, and after that nothing.
    for (let i = 0; i < 10; i++) {
      app = await makeApp(db, sent);
      await flush();
      await app.close();
    }
    expect(sent.length).toBeLessThanOrEqual(1);
    expect(sent[0]?.notice.kind).toBe("your_turn");
  }, 30_000); // ten app restarts

  it("sends a notice that was never handed over, and not again after that", async () => {
    const db = tempDb();
    const failed: Sent[] = [];
    // First "run": no channel takes the notice (server crashed before sending).
    let app = await makeApp(db, failed, false);
    const { matchId, aliceId, bobId } = twoPlayerMatch(app);
    await flush();
    await app.close();

    const sent: Sent[] = [];
    app = await makeApp(db, sent); // restart with a working channel
    await flush();
    const state = app.store.match(matchId)?.state;
    const actor = state ? actorOf(state) : null;
    await app.close();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.userId).toBe(actor === "P2" ? bobId : aliceId);
    expect(sent[0]?.notice.kind).toBe("your_turn");

    const sent2: Sent[] = [];
    app = await makeApp(db, sent2); // another restart: already handed over
    await flush();
    await app.close();
    expect(sent2).toEqual([]);
  });

  it("retries a notice whose hand-over failed, up to a limit, then gives up", async () => {
    const db = tempDb();
    const sent: Sent[] = [];
    const app = await makeApp(db, sent, false);
    const { matchId } = twoPlayerMatch(app);
    await flush();
    const matchRow = app.store.match(matchId);
    if (!matchRow?.state) throw new Error("match or state missing");
    const actor = actorOf(matchRow.state) as string;
    // The match-start notice used one try; further restarts retry it while
    // under the limit (5 tries total), then stop calling the transport.
    let calls = 0;
    app.service.notify = () => {
      calls++;
      return false;
    };
    for (let i = 0; i < 10; i++) {
      app.service.resumeAll();
      await flush();
    }
    expect(calls).toBe(4); // tries 2..5 after the match-start try
    const row = app.store.sentNotice(matchId, actor, "your_turn", 0);
    expect(row?.tries).toBe(5);
    expect(row?.sent_at).toBeNull();
    // A working channel afterwards is not bothered either: given up.
    const sent2: Sent[] = [];
    app.service.notify = (userId, notice) => {
      sent2.push({ userId, notice });
      return true;
    };
    app.service.resumeAll();
    await flush();
    expect(sent2).toHaveLength(0);
    await app.close();
  });

  it("a crash between sending and remembering can duplicate a notice, but never past MAX_NOTICE_TRIES (5)", async () => {
    const db = tempDb();
    const sent: Sent[] = [];
    // Every run — including the one that starts the match — "crashes" right
    // after the transport delivered: the returned promise never resolves, so
    // markNoticeSent never runs (the process died between send and remember).
    // Ten such runs must deliver the waiting-turn notice exactly
    // MAX_NOTICE_TRIES times, then give up.
    let app: ReturnType<typeof createApp> | null = null;
    let created = false;
    for (let run = 0; run < 10; run++) {
      app = createApp({
        dbPath: db,
        webDist: null,
        aiDelayMs: 5,
        rateLimitPerSecond: 10_000,
        notify: (userId, notice) => {
          sent.push({ userId, notice });
          return new Promise<boolean>(() => {}); // crash before the mark
        },
      });
      await new Promise<void>((r) => app!.server.listen(0, "127.0.0.1", r));
      if (!created) {
        twoPlayerMatch(app); // the match-start notice also goes through the crashing transport
        created = true;
      }
      await flush(); // resumeAll() runs inside createApp
      await app.close();
    }
    expect(sent.length).toBe(5); // MAX_NOTICE_TRIES in service.ts, not 10
    expect(sent.every((s2) => s2.notice.kind === "your_turn")).toBe(true);
  }, 30_000); // ten app restarts

  it("a later successful hand-over is remembered", async () => {
    const db = tempDb();
    const sent: Sent[] = [];
    const app = await makeApp(db, sent, false);
    twoPlayerMatch(app);
    await flush();
    app.service.notify = (userId, notice) => {
      sent.push({ userId, notice });
      return true;
    };
    app.service.resumeAll();
    await flush();
    expect(sent).toHaveLength(1);
    app.service.resumeAll();
    await flush();
    expect(sent).toHaveLength(1); // marked sent: not re-sent
    await app.close();
  });
});

describe("quest notices are not emailed", () => {
  it("turn email carries your_turn but not quest_claimed (wired transport)", async () => {
    const db = tempDb();
    const mails: Mail[] = [];
    const app = createApp({
      dbPath: db,
      webDist: null,
      rateLimitPerSecond: 10_000,
      email: {
        from: "Manors & Menaces <turns@example.test>",
        publicUrl: "http://localhost:8788",
        transport: async (mail) => {
          mails.push(mail);
        },
      },
    });
    const alice = app.service.createGuest("Alice");
    const user = app.service.authenticate(alice.token);
    // A confirmed email address for the guest.
    const now = new Date().toISOString();
    app.store.db.prepare("INSERT INTO email_addresses (user_id, address, confirm_hash, requested_at, confirmed_at) VALUES (?, ?, NULL, ?, ?)").run(user.id, "a@b.test", now, now);
    await flush();

    await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
    const base = { matchId: "m_x", revision: 3 };
    const turnOk = await app.service.notify(user.id, { ...base, kind: "your_turn", title: "Your turn", body: "go" });
    const questOk = await app.service.notify(user.id, { ...base, kind: "quest_claimed", title: "Royal Quest claimed", body: "x claimed y" });
    await flush();
    expect(turnOk).toBe(true);
    expect(questOk).toBe(false);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.subject).toContain("Your turn");
    await app.close();
  });
});

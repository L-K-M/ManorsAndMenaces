import { describe, expect, it } from "vitest";
import { emailableNotice } from "../src/index.js";

describe("emailableNotice", () => {
  it("mails turn and match-end notices, but not Quest claims (turn emails were agreed as turn emails)", () => {
    expect(emailableNotice("your_turn")).toBe(true);
    expect(emailableNotice("match_over")).toBe(true);
    expect(emailableNotice("quest_claimed")).toBe(false);
  });
});

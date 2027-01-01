import { describe, expect, it, vi } from "vitest";
import { clearChat, loadChat } from "@/modules/assistant/application";
import type { AskChatRepository } from "@/modules/assistant/application/ports";
import type { ChatTurn } from "@/modules/assistant/domain";
import type { Actor } from "@/modules/shared/application";
import type { Instant } from "@/modules/shared/domain";
import { USER_ID } from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const turn = (i: number): ChatTurn => ({
  id: `t${i}`,
  question: `q${i}`,
  answer: { ai: false, lines: [], note: null, asks: false, plans: [] },
  createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, 0) - i * 60_000).toISOString() as Instant,
});
const repo = (rows: ChatTurn[]) =>
  ({
    list: vi.fn(async () => rows),
    clear: vi.fn(async () => undefined),
  }) as unknown as AskChatRepository & {
    list: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };

describe("loadChat and clearChat", () => {
  it("51 rows (newest first) give 50 turns oldest first and more", async () => {
    const chat = repo(Array.from({ length: 51 }, (_, i) => turn(i)));
    const { turns, more } = await loadChat(actor, {}, { chat });
    expect(more).toBe(true);
    expect(turns).toHaveLength(50);
    expect(turns[0]!.id).toBe("t49");
    expect(turns[49]!.id).toBe("t0");
    expect(chat.list).toHaveBeenCalledWith(USER_ID, { limit: 51, before: undefined });
  });

  it("50 rows or fewer: no more, and before is passed through", async () => {
    const chat = repo([turn(1), turn(0)]);
    const before = "2027-01-01T00:00:00Z" as Instant;
    const { turns, more } = await loadChat(actor, { before }, { chat });
    expect(more).toBe(false);
    expect(turns.map((t) => t.id)).toEqual(["t0", "t1"]);
    expect(chat.list).toHaveBeenCalledWith(USER_ID, { limit: 51, before });
  });

  it("clearChat clears the actor's chat", async () => {
    const chat = repo([]);
    await clearChat(actor, { chat });
    expect(chat.clear).toHaveBeenCalledWith(USER_ID);
  });
});

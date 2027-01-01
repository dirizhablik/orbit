import { requireActor, type Actor } from "@/modules/shared/application";
import type { Instant } from "@/modules/shared/domain";
import type { ChatTurn } from "../domain";
import type { AskChatRepository } from "./ports";

export const CHAT_PAGE = 50;

/** One page of the saved chat, oldest first; `before` pages further back. */
export async function loadChat(
  actor: Actor | null,
  input: { before?: Instant },
  deps: { chat: AskChatRepository },
): Promise<{ turns: ChatTurn[]; more: boolean }> {
  const { userId } = requireActor(actor);
  const rows = await deps.chat.list(userId, { limit: CHAT_PAGE + 1, before: input.before });
  return { turns: rows.slice(0, CHAT_PAGE).reverse(), more: rows.length > CHAT_PAGE };
}

export async function clearChat(actor: Actor | null, deps: { chat: AskChatRepository }) {
  await deps.chat.clear(requireActor(actor).userId);
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AskChatRepository } from "@/modules/assistant/application/ports";
import { SavedAnswerSchema, type ChatTurn, type SavedAnswer } from "@/modules/assistant/domain";
import { DomainError, canonicalInstant, type UserId } from "@/modules/shared/domain";
import type { Database, Json } from "./database.types";

function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `Ask chat ${what} failed: ${error.code}`);
}

const COLUMNS = "id, question, answer, created_at";

/** Rows whose answer no longer parses (an older shape) are dropped, not shown. */
function toTurns(
  rows: { id: string; question: string; answer: Json; created_at: string }[],
): ChatTurn[] {
  return rows.flatMap((r) => {
    const answer = SavedAnswerSchema.safeParse(r.answer);
    return answer.success
      ? [
          {
            id: r.id,
            question: r.question,
            answer: answer.data,
            createdAt: canonicalInstant(r.created_at),
          },
        ]
      : [];
  });
}

export class SupabaseAskChatRepository implements AskChatRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async add(
    userId: UserId,
    turn: { question: string; answer: SavedAnswer; createdAt: string },
  ): Promise<string> {
    const { data, error } = await this.db
      .from("ask_turns")
      .insert({
        owner_id: userId,
        question: turn.question,
        answer: SavedAnswerSchema.parse(turn.answer),
        created_at: turn.createdAt,
      })
      .select("id")
      .single();
    if (error) fail("save", error);
    return data.id;
  }

  async update(userId: UserId, id: string, answer: SavedAnswer): Promise<boolean> {
    const { data, error } = await this.db
      .from("ask_turns")
      .update({ answer: SavedAnswerSchema.parse(answer) })
      .eq("id", id)
      .eq("owner_id", userId)
      .select("id");
    if (error) fail("save", error);
    return data.length > 0;
  }

  async list(userId: UserId, opts: { limit: number; before?: string; since?: string }) {
    let query = this.db.from("ask_turns").select(COLUMNS).eq("owner_id", userId);
    if (opts.before) query = query.lt("created_at", opts.before);
    if (opts.since) query = query.gte("created_at", opts.since);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(opts.limit);
    if (error) fail("read", error);
    return toTurns(data);
  }

  async clear(userId: UserId): Promise<void> {
    const { error } = await this.db.from("ask_turns").delete().eq("owner_id", userId);
    if (error) fail("clear", error);
  }

  async listAll(userId: UserId) {
    const { data, error } = await this.db
      .from("ask_turns")
      .select(COLUMNS)
      .eq("owner_id", userId)
      .order("created_at")
      .order("id");
    if (error) fail("read", error);
    return toTurns(data);
  }
}

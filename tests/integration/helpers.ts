import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SupabaseAreaExampleRepository } from "@/infrastructure/db/area-example-repository";
import { SupabaseCalendarSourceRepository } from "@/infrastructure/db/calendar-source-repository";
import type { Database } from "@/infrastructure/db/database.types";
import { SupabasePeopleRepository } from "@/infrastructure/db/people-repository";
import { DomainError } from "@/modules/shared/domain";

// Env comes from `pnpm supabase status -o env` (see global-setup.ts).
function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run pnpm db:start.`);
  return value;
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };

export function adminClient(): SupabaseClient<Database> {
  return createClient<Database>(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), options);
}

export function anonClient(): SupabaseClient<Database> {
  return createClient<Database>(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), options);
}

export async function createTestUser(
  label: string,
): Promise<{ id: string; client: SupabaseClient<Database> }> {
  const email = `rls-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomUUID();
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const client = anonClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { id: data.user.id, client };
}

/**
 * The area-guessing ports on a client, with an embedder that is down (as without the model), so
 * guesses come from examples, defaults, People and keywords only, and no model loads.
 */
export function guessingDeps(db: SupabaseClient<Database>) {
  return {
    embedder: {
      embed: async () => {
        throw new DomainError("unavailable", "no model in this test");
      },
    },
    examples: new SupabaseAreaExampleRepository(db),
    people: new SupabasePeopleRepository(db),
    sources: new SupabaseCalendarSourceRepository(db),
    warn: () => {},
  };
}

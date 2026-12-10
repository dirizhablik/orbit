import type { SupabaseClient } from "@supabase/supabase-js";
import type { PeopleRepository } from "@/modules/life-areas/application/life-area-repository";
import type { Person } from "@/modules/life-areas/domain";
import { DomainError, type Instant, type PersonId, type UserId } from "@/modules/shared/domain";
import type { Database } from "./database.types";
import { personFromRow } from "./mappers";

function fail(what: string, error: { code: string }): never {
  throw new DomainError("storage_failed", `Person ${what} failed: ${error.code}`);
}

export class SupabasePeopleRepository implements PeopleRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async list(userId: UserId): Promise<Person[]> {
    const { data, error } = await this.db
      .from("people")
      .select("*")
      .eq("owner_id", userId)
      .order("created_at");
    if (error) fail("read", error);
    return data.map(personFromRow);
  }

  async insert(
    userId: UserId,
    person: Omit<Person, "id" | "createdAt">,
    now: Instant,
  ): Promise<Person> {
    const { data, error } = await this.db
      .from("people")
      .insert({
        owner_id: userId,
        life_area_id: person.lifeAreaId,
        name: person.name,
        every_days: person.everyDays,
        last_seen_on: person.lastSeenOn,
        created_at: now,
      })
      .select()
      .single();
    if (error) fail("insert", error);
    return personFromRow(data);
  }

  async update(
    userId: UserId,
    id: PersonId,
    fields: Partial<Pick<Person, "name" | "everyDays" | "lastSeenOn">>,
  ) {
    const { everyDays, lastSeenOn, ...rest } = fields;
    const { error } = await this.db
      .from("people")
      .update({
        ...rest,
        ...(everyDays !== undefined && { every_days: everyDays }),
        ...(lastSeenOn !== undefined && { last_seen_on: lastSeenOn }),
      })
      .eq("owner_id", userId)
      .eq("id", id);
    if (error) fail("update", error);
  }

  async remove(userId: UserId, id: PersonId) {
    const { error } = await this.db.from("people").delete().eq("owner_id", userId).eq("id", id);
    if (error) fail("delete", error);
  }
}

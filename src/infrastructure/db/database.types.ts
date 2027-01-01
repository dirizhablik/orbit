
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "area_example_extras": {
                  Row: {
                    "life_area_id": string,"owner_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "life_area_id": string,"owner_id": string,"title": string
                  }
                  Update: {
                    "life_area_id"?: string,"owner_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_example_extras_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "area_example_extras_owner_id_title_fkey"
      columns: ["owner_id","title"]
isOneToOne: false
      referencedRelation: "area_examples"
      referencedColumns: ["owner_id","title"]
    }
                  ]
                },"area_examples": {
                  Row: {
                    "created_at": string,"life_area_id": string | null,"owner_id": string,"title": string,"updated_at": string,"vector": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"life_area_id"?: string | null,"owner_id": string,"title": string,"updated_at"?: string,"vector": (number)[]
                  }
                  Update: {
                    "created_at"?: string,"life_area_id"?: string | null,"owner_id"?: string,"title"?: string,"updated_at"?: string,"vector"?: (number)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_examples_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"ask_turns": {
                  Row: {
                    "answer": NonNullable<Json>,"created_at": string,"id": string,"owner_id": string,"question": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": NonNullable<Json>,"created_at"?: string,"id"?: string,"owner_id": string,"question": string
                  }
                  Update: {
                    "answer"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"owner_id"?: string,"question"?: string
                  }
                  Relationships: [
                    
                  ]
                },"basic_overrides": {
                  Row: {
                    "date": string,"meal": string,"moved_minute": number | null,"owner_id": string,"skipped": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "date": string,"meal": string,"moved_minute"?: number | null,"owner_id": string,"skipped"?: boolean
                  }
                  Update: {
                    "date"?: string,"meal"?: string,"moved_minute"?: number | null,"owner_id"?: string,"skipped"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"calendar_sources": {
                  Row: {
                    "color": string | null,"connection_id": string,"created_at": string,"default_life_area_id": string | null,"etag": string | null,"external_id": string,"id": string,"included": boolean,"last_synced_at": string | null,"name": string,"owner_id": string,"sync_token": string | null,"time_zone": string | null,"updated_at": string,"window_pulled_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string | null,"connection_id": string,"created_at"?: string,"default_life_area_id"?: string | null,"etag"?: string | null,"external_id": string,"id"?: string,"included"?: boolean,"last_synced_at"?: string | null,"name": string,"owner_id": string,"sync_token"?: string | null,"time_zone"?: string | null,"updated_at"?: string,"window_pulled_at"?: string | null
                  }
                  Update: {
                    "color"?: string | null,"connection_id"?: string,"created_at"?: string,"default_life_area_id"?: string | null,"etag"?: string | null,"external_id"?: string,"id"?: string,"included"?: boolean,"last_synced_at"?: string | null,"name"?: string,"owner_id"?: string,"sync_token"?: string | null,"time_zone"?: string | null,"updated_at"?: string,"window_pulled_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_sources_owner_id_connection_id_fkey"
      columns: ["owner_id","connection_id"]
isOneToOne: false
      referencedRelation: "connections"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "calendar_sources_owner_id_default_life_area_id_fkey"
      columns: ["owner_id","default_life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"checklist_items": {
                  Row: {
                    "created_at": string,"done": boolean,"id": string,"life_area_id": string,"owner_id": string,"sort_order": number,"text": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"done"?: boolean,"id"?: string,"life_area_id": string,"owner_id": string,"sort_order": number,"text": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"done"?: boolean,"id"?: string,"life_area_id"?: string,"owner_id"?: string,"sort_order"?: number,"text"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklist_items_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"connection_secrets": {
                  Row: {
                    "auth_tag": string,"ciphertext": string,"connection_id": string,"iv": string,"key_version": number,"owner_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_tag": string,"ciphertext": string,"connection_id": string,"iv": string,"key_version": number,"owner_id": string,"updated_at"?: string
                  }
                  Update: {
                    "auth_tag"?: string,"ciphertext"?: string,"connection_id"?: string,"iv"?: string,"key_version"?: number,"owner_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "connection_secrets_owner_id_connection_id_fkey"
      columns: ["owner_id","connection_id"]
isOneToOne: false
      referencedRelation: "connections"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"connections": {
                  Row: {
                    "account_label": string | null,"created_at": string,"id": string,"last_error_code": string | null,"last_synced_at": string | null,"owner_id": string,"provider": string,"status": string,"sync_started_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_label"?: string | null,"created_at"?: string,"id"?: string,"last_error_code"?: string | null,"last_synced_at"?: string | null,"owner_id": string,"provider": string,"status"?: string,"sync_started_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "account_label"?: string | null,"created_at"?: string,"id"?: string,"last_error_code"?: string | null,"last_synced_at"?: string | null,"owner_id"?: string,"provider"?: string,"status"?: string,"sync_started_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"event_extra_areas": {
                  Row: {
                    "event_id": string,"life_area_id": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"life_area_id": string,"owner_id": string
                  }
                  Update: {
                    "event_id"?: string,"life_area_id"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_extra_areas_owner_id_event_id_fkey"
      columns: ["owner_id","event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "event_extra_areas_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"events": {
                  Row: {
                    "area_guess": string | null,"area_set_by_user": boolean,"busy": boolean,"cancelled": boolean,"created_at": string,"end_at": string | null,"end_date": string | null,"id": string,"life_area_id": string | null,"location": string | null,"meeting_link": string | null,"notes": string | null,"original_start_at": string | null,"original_start_date": string | null,"owner_id": string,"recurrence": string | null,"recurring_event_id": string | null,"start_at": string | null,"start_date": string | null,"task_id": string | null,"time_zone": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "area_guess"?: string | null,"area_set_by_user"?: boolean,"busy"?: boolean,"cancelled"?: boolean,"created_at"?: string,"end_at"?: string | null,"end_date"?: string | null,"id"?: string,"life_area_id"?: string | null,"location"?: string | null,"meeting_link"?: string | null,"notes"?: string | null,"original_start_at"?: string | null,"original_start_date"?: string | null,"owner_id": string,"recurrence"?: string | null,"recurring_event_id"?: string | null,"start_at"?: string | null,"start_date"?: string | null,"task_id"?: string | null,"time_zone"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "area_guess"?: string | null,"area_set_by_user"?: boolean,"busy"?: boolean,"cancelled"?: boolean,"created_at"?: string,"end_at"?: string | null,"end_date"?: string | null,"id"?: string,"life_area_id"?: string | null,"location"?: string | null,"meeting_link"?: string | null,"notes"?: string | null,"original_start_at"?: string | null,"original_start_date"?: string | null,"owner_id"?: string,"recurrence"?: string | null,"recurring_event_id"?: string | null,"start_at"?: string | null,"start_date"?: string | null,"task_id"?: string | null,"time_zone"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "events_owner_id_task_id_fkey"
      columns: ["owner_id","task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "events_recurring_event_fkey"
      columns: ["owner_id","recurring_event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"habit_checkoffs": {
                  Row: {
                    "created_at": string,"date": string,"habit_id": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date": string,"habit_id": string,"owner_id": string
                  }
                  Update: {
                    "created_at"?: string,"date"?: string,"habit_id"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "habit_checkoffs_owner_id_habit_id_fkey"
      columns: ["owner_id","habit_id"]
isOneToOne: false
      referencedRelation: "habits"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"habits": {
                  Row: {
                    "active": boolean,"cadence_kind": string,"cadence_n": number,"counting": string,"created_at": string,"id": string,"keyword": string | null,"life_area_id": string,"owner_id": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"cadence_kind": string,"cadence_n": number,"counting": string,"created_at"?: string,"id"?: string,"keyword"?: string | null,"life_area_id": string,"owner_id": string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "active"?: boolean,"cadence_kind"?: string,"cadence_n"?: number,"counting"?: string,"created_at"?: string,"id"?: string,"keyword"?: string | null,"life_area_id"?: string,"owner_id"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "habits_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"hidden_suggestions": {
                  Row: {
                    "created_at": string,"key": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"key": string,"owner_id": string
                  }
                  Update: {
                    "created_at"?: string,"key"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"imports": {
                  Row: {
                    "calendar_external_id": string,"calendar_name": string,"calendar_source_id": string | null,"event_id": string | null,"external_id": string,"ical_uid": string | null,"id": string,"imported_at": string,"owner_id": string,"provider": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_external_id": string,"calendar_name": string,"calendar_source_id"?: string | null,"event_id"?: string | null,"external_id": string,"ical_uid"?: string | null,"id"?: string,"imported_at"?: string,"owner_id": string,"provider": string
                  }
                  Update: {
                    "calendar_external_id"?: string,"calendar_name"?: string,"calendar_source_id"?: string | null,"event_id"?: string | null,"external_id"?: string,"ical_uid"?: string | null,"id"?: string,"imported_at"?: string,"owner_id"?: string,"provider"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "imports_owner_id_calendar_source_id_fkey"
      columns: ["owner_id","calendar_source_id"]
isOneToOne: false
      referencedRelation: "calendar_sources"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "imports_owner_id_event_id_fkey"
      columns: ["owner_id","event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"life_areas": {
                  Row: {
                    "archived_at": string | null,"color": string,"counts": boolean,"created_at": string,"description": string | null,"id": string,"kind": string,"name": string,"owner_id": string,"sort_order": number,"updated_at": string,"weight": number
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"color": string,"counts"?: boolean,"created_at"?: string,"description"?: string | null,"id"?: string,"kind": string,"name": string,"owner_id": string,"sort_order": number,"updated_at"?: string,"weight": number
                  }
                  Update: {
                    "archived_at"?: string | null,"color"?: string,"counts"?: boolean,"created_at"?: string,"description"?: string | null,"id"?: string,"kind"?: string,"name"?: string,"owner_id"?: string,"sort_order"?: number,"updated_at"?: string,"weight"?: number
                  }
                  Relationships: [
                    
                  ]
                },"notice_dismissals": {
                  Row: {
                    "created_at": string,"date": string,"notice_id": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date": string,"notice_id": string,"owner_id": string
                  }
                  Update: {
                    "created_at"?: string,"date"?: string,"notice_id"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"people": {
                  Row: {
                    "created_at": string,"every_days": number,"id": string,"last_seen_on": string | null,"life_area_id": string,"name": string,"owner_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"every_days": number,"id"?: string,"last_seen_on"?: string | null,"life_area_id": string,"name": string,"owner_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"every_days"?: number,"id"?: string,"last_seen_on"?: string | null,"life_area_id"?: string,"name"?: string,"owner_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "people_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"place_walks": {
                  Row: {
                    "minutes": number,"owner_id": string,"place_a": string,"place_b": string,"source": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "minutes": number,"owner_id": string,"place_a": string,"place_b": string,"source": string,"updated_at"?: string
                  }
                  Update: {
                    "minutes"?: number,"owner_id"?: string,"place_a"?: string,"place_b"?: string,"source"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "place_walks_owner_id_place_a_fkey"
      columns: ["owner_id","place_a"]
isOneToOne: false
      referencedRelation: "places"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "place_walks_owner_id_place_b_fkey"
      columns: ["owner_id","place_b"]
isOneToOne: false
      referencedRelation: "places"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                },"places": {
                  Row: {
                    "address": string | null,"created_at": string,"geocoded_at": string | null,"id": string,"is_home": boolean,"key": string,"lat": number | null,"lng": number | null,"name": string,"owner_id": string,"source": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"created_at"?: string,"geocoded_at"?: string | null,"id"?: string,"is_home"?: boolean,"key": string,"lat"?: number | null,"lng"?: number | null,"name": string,"owner_id": string,"source": string,"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"created_at"?: string,"geocoded_at"?: string | null,"id"?: string,"is_home"?: boolean,"key"?: string,"lat"?: number | null,"lng"?: number | null,"name"?: string,"owner_id"?: string,"source"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "ai_enabled": boolean,"created_at": string,"display_name": string,"id": string,"onboarding_status": string,"time_format": string,"time_zone": string,"updated_at": string,"week_starts_on": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_enabled"?: boolean,"created_at"?: string,"display_name": string,"id": string,"onboarding_status"?: string,"time_format"?: string,"time_zone"?: string,"updated_at"?: string,"week_starts_on"?: string
                  }
                  Update: {
                    "ai_enabled"?: boolean,"created_at"?: string,"display_name"?: string,"id"?: string,"onboarding_status"?: string,"time_format"?: string,"time_zone"?: string,"updated_at"?: string,"week_starts_on"?: string
                  }
                  Relationships: [
                    
                  ]
                },"routine_settings": {
                  Row: {
                    "owner_id": string,"settings": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "owner_id": string,"settings": NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "owner_id"?: string,"settings"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"sleep_overrides": {
                  Row: {
                    "bed_minute": number,"night": string,"owner_id": string,"wake_minute": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bed_minute": number,"night": string,"owner_id": string,"wake_minute": number
                  }
                  Update: {
                    "bed_minute"?: number,"night"?: string,"owner_id"?: string,"wake_minute"?: number
                  }
                  Relationships: [
                    
                  ]
                },"suggestion_log": {
                  Row: {
                    "created_at": string,"date": string,"hour": number,"id": string,"kind": string,"life_area_id": string | null,"outcome": string,"owner_id": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"date": string,"hour": number,"id"?: string,"kind": string,"life_area_id"?: string | null,"outcome": string,"owner_id": string,"weekday": number
                  }
                  Update: {
                    "created_at"?: string,"date"?: string,"hour"?: number,"id"?: string,"kind"?: string,"life_area_id"?: string | null,"outcome"?: string,"owner_id"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "suggestion_log_life_area_id_fkey"
      columns: ["life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["id"]
    }
                  ]
                },"tasks": {
                  Row: {
                    "calendar_source_id": string | null,"completed_at": string | null,"created_at": string,"due_at": string | null,"due_date": string | null,"due_time_zone": string | null,"estimate_minutes": number | null,"external_id": string | null,"id": string,"life_area_id": string | null,"owner_id": string,"source": string,"status": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_source_id"?: string | null,"completed_at"?: string | null,"created_at"?: string,"due_at"?: string | null,"due_date"?: string | null,"due_time_zone"?: string | null,"estimate_minutes"?: number | null,"external_id"?: string | null,"id"?: string,"life_area_id"?: string | null,"owner_id": string,"source": string,"status"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "calendar_source_id"?: string | null,"completed_at"?: string | null,"created_at"?: string,"due_at"?: string | null,"due_date"?: string | null,"due_time_zone"?: string | null,"estimate_minutes"?: number | null,"external_id"?: string | null,"id"?: string,"life_area_id"?: string | null,"owner_id"?: string,"source"?: string,"status"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tasks_owner_id_calendar_source_id_fkey"
      columns: ["owner_id","calendar_source_id"]
isOneToOne: false
      referencedRelation: "calendar_sources"
      referencedColumns: ["owner_id","id"]
    },{
      foreignKeyName: "tasks_owner_id_life_area_id_fkey"
      columns: ["owner_id","life_area_id"]
isOneToOne: false
      referencedRelation: "life_areas"
      referencedColumns: ["owner_id","id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "apply_series_edit":
{ Args: { "p_writes": Json }; Returns: undefined
                           },
"import_events":
{ Args: { "p_events": Json,"p_imports": Json,"p_owner": string,"p_replace": (string)[] }; Returns: number
                           },
"insert_event":
{ Args: { "p_event": Json }; Returns: undefined
                           },
"restore_event":
{ Args: { "p_event": Json,"p_import_id": string }; Returns: undefined
                           },
"set_event_extras":
{ Args: { "p_area_ids": (string)[],"p_event_ids": (string)[] }; Returns: undefined
                           },
"set_example_extras":
{ Args: { "p_area_ids": (string)[],"p_title": string }; Returns: undefined
                           },
"set_guessed_areas":
{ Args: { "p_owner": string,"p_updates": Json }; Returns: undefined
                           },
"upsert_synced_tasks":
{ Args: { "p_rows": Json }; Returns: number
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const

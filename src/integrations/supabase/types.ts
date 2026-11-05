export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      project_files: {
        Row: {
          id: string
          user_id: string
          project_id: string | null
          name: string
          mime_type: string
          size_bytes: number
          content: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          project_id?: string | null
          name: string
          mime_type?: string
          size_bytes?: number
          content?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          project_id?: string | null
          name?: string
          mime_type?: string
          size_bytes?: number
          content?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      artifacts: {
        Row: {
          id: string
          user_id: string
          project_id: string | null
          title: string
          kind: string
          content: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          project_id?: string | null
          title: string
          kind?: string
          content?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          project_id?: string | null
          title?: string
          kind?: string
          content?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      memories: {
        Row: {
          id: string
          user_id: string
          project_id: string | null
          scope: string
          content: string
          tags: string[]
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          project_id?: string | null
          scope?: string
          content: string
          tags?: string[]
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          project_id?: string | null
          scope?: string
          content?: string
          tags?: string[]
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      scheduled_agents: {
        Row: {
          id: string
          user_id: string
          name: string
          goal: string
          schedule_type: string
          task_kind: string
          schedule_time: string
          schedule_timezone: string
          schedule_day: number | null
          enabled: boolean
          last_run_at: string | null
          last_run_status: string
          last_run_error: string | null
          next_run_at: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          name: string
          goal: string
          schedule_type?: string
          task_kind?: string
          schedule_time?: string
          schedule_timezone?: string
          schedule_day?: number | null
          enabled?: boolean
          last_run_at?: string | null
          last_run_status?: string
          last_run_error?: string | null
          next_run_at?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          name?: string
          goal?: string
          schedule_type?: string
          task_kind?: string
          schedule_time?: string
          schedule_timezone?: string
          schedule_day?: number | null
          enabled?: boolean
          last_run_at?: string | null
          last_run_status?: string
          last_run_error?: string | null
          next_run_at?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_notifications: {
        Row: {
          id: string
          user_id: string
          schedule_id: string | null
          title: string
          body: string
          kind: string
          href: string | null
          dedupe_key: string
          read_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          schedule_id?: string | null
          title: string
          body: string
          kind: string
          href?: string | null
          dedupe_key: string
          read_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          schedule_id?: string | null
          title?: string
          body?: string
          kind?: string
          href?: string | null
          dedupe_key?: string
          read_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      activity_log: {
        Row: {
          id: string
          user_id: string
          category: string
          action: string
          summary: string
          metadata: Json
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          category: string
          action: string
          summary: string
          metadata?: Json
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          category?: string
          action?: string
          summary?: string
          metadata?: Json
          created_at?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          content: string
          created_at: string
          id: string
          role: string
          thread_id: string
          user_id: string
        }
        Insert: {
          content?: string
          created_at?: string
          id?: string
          role: string
          thread_id: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          role?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "threads"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          created_at: string
          description: string
          id: string
          instructions: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          description?: string
          id?: string
          instructions?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          instructions?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          ai_mode: string
          created_at: string
          date_of_birth: string | null
          email: string | null
          id: string
          terms_accepted_at: string | null
          updated_at: string
        }
        Insert: {
          ai_mode?: string
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          id: string
          terms_accepted_at?: string | null
          updated_at?: string
        }
        Update: {
          ai_mode?: string
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          id?: string
          terms_accepted_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          current_period_end: string | null
          plan: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          current_period_end?: string | null
          plan?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          current_period_end?: string | null
          plan?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      threads: {
        Row: {
          created_at: string
          id: string
          project_id: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          project_id?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          project_id?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "threads_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_counters: {
        Row: {
          locked_until: string | null
          minute_count: number
          minute_start: string | null
          subject: string
          updated_at: string
          window_count: number
        }
        Insert: {
          locked_until?: string | null
          minute_count?: number
          minute_start?: string | null
          subject: string
          updated_at?: string
          window_count?: number
        }
        Update: {
          locked_until?: string | null
          minute_count?: number
          minute_start?: string | null
          subject?: string
          updated_at?: string
          window_count?: number
        }
        Relationships: []
      }
      agent_tasks: {
        Row: {
          id: string
          user_id: string
          kind: string
          status: string
          title: string
          instructions: Json
          result: Json | null
          error: string | null
          created_at: string
          started_at: string | null
          completed_at: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          kind: string
          status?: string
          title: string
          instructions?: Json
          result?: Json | null
          error?: string | null
          created_at?: string
          started_at?: string | null
          completed_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          kind?: string
          status?: string
          title?: string
          instructions?: Json
          result?: Json | null
          error?: string | null
          created_at?: string
          started_at?: string | null
          completed_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      agent_devices: {
        Row: {
          id: string
          user_id: string
          name: string
          token_hash: string
          last_seen_at: string | null
          created_at: string
          revoked_at: string | null
          expires_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          name?: string
          token_hash: string
          last_seen_at?: string | null
          created_at?: string
          revoked_at?: string | null
          expires_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          name?: string
          token_hash?: string
          last_seen_at?: string | null
          created_at?: string
          revoked_at?: string | null
          expires_at?: string | null
        }
        Relationships: []
      }
      google_connections: {
        Row: {
          id: string
          user_id: string
          google_email: string | null
          scopes: string[]
          refresh_token_encrypted: string
          created_at: string
          updated_at: string
          revoked_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          google_email?: string | null
          scopes?: string[]
          refresh_token_encrypted: string
          created_at?: string
          updated_at?: string
          revoked_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          google_email?: string | null
          scopes?: string[]
          refresh_token_encrypted?: string
          created_at?: string
          updated_at?: string
          revoked_at?: string | null
        }
        Relationships: []
      }
      miradge_gmail_drafts: {
        Row: {
          id: string
          user_id: string
          google_email: string
          gmail_draft_id: string
          recipient_email: string
          subject: string
          created_at: string
          sent_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          google_email: string
          gmail_draft_id: string
          recipient_email: string
          subject: string
          created_at?: string
          sent_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          google_email?: string
          gmail_draft_id?: string
          recipient_email?: string
          subject?: string
          created_at?: string
          sent_at?: string | null
        }
        Relationships: []
      }
      mcp_connections: {
        Row: {
          id: string
          user_id: string
          name: string
          endpoint_url: string
          auth_type: string
          auth_header_name: string | null
          auth_secret_encrypted: string | null
          status: string
          chat_read_only_enabled: boolean
          server_info: Json
          tools: Json
          last_error: string | null
          last_checked_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          name: string
          endpoint_url: string
          auth_type?: string
          auth_header_name?: string | null
          auth_secret_encrypted?: string | null
          status?: string
          chat_read_only_enabled?: boolean
          server_info?: Json
          tools?: Json
          last_error?: string | null
          last_checked_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          name?: string
          endpoint_url?: string
          auth_type?: string
          auth_header_name?: string | null
          auth_secret_encrypted?: string | null
          status?: string
          chat_read_only_enabled?: boolean
          server_info?: Json
          tools?: Json
          last_error?: string | null
          last_checked_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      miradge_credit_plans: {
        Row: {
          plan: string
          request_credits: number
          image_credits: number
          video_credits: number
          audio_minutes: number
          research_credits: number
          cowork_credits: number
          updated_at: string
        }
        Insert: {
          plan: string
          request_credits: number
          image_credits: number
          video_credits: number
          audio_minutes: number
          research_credits: number
          cowork_credits: number
          updated_at?: string
        }
        Update: {
          plan?: string
          request_credits?: number
          image_credits?: number
          video_credits?: number
          audio_minutes?: number
          research_credits?: number
          cowork_credits?: number
          updated_at?: string
        }
        Relationships: []
      }
      miradge_credit_usage: {
        Row: {
          subject: string
          period_start: string
          resource: string
          used: number
        }
        Insert: {
          subject: string
          period_start: string
          resource: string
          used?: number
        }
        Update: {
          subject?: string
          period_start?: string
          resource?: string
          used?: number
        }
        Relationships: []
      }
      miradge_research_jobs: {
        Row: {
          id: string
          interaction_id: string
          subject: string
          status: string
          created_at: string
          expires_at: string
        }
        Insert: {
          id?: string
          interaction_id: string
          subject: string
          status?: string
          created_at?: string
          expires_at?: string
        }
        Update: {
          id?: string
          interaction_id?: string
          subject?: string
          status?: string
          created_at?: string
          expires_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      consume_quota: {
        Args: {
          _free_limit?: number
          _lock_seconds?: number
          _per_minute?: number
          _subject: string
        }
        Returns: Json
      }
      peek_quota: {
        Args: { _free_limit?: number; _subject: string }
        Returns: Json
      }
      miradge_credit_plan: {
        Args: { _user_id: string }
        Returns: string
      }
      miradge_credit_limit: {
        Args: { _plan: string; _resource: string }
        Returns: number
      }
      miradge_consume_credit: {
        Args: { _subject: string; _user_id: string; _resource: string; _units: number }
        Returns: Json
      }
      miradge_peek_credits: {
        Args: { _subject: string; _user_id: string }
        Returns: Json
      }
      consume_auth_attempt_quota: {
        Args: { _subject: string; _per_minute?: number; _free_limit?: number; _lock_seconds?: number }
        Returns: Json
      }
      miradge_refund_credit: {
        Args: { _subject: string; _user_id: string; _resource: string; _units: number }
        Returns: Json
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

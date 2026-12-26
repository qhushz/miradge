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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      activity_log: {
        Row: {
          action: string
          category: string
          created_at: string
          id: string
          metadata: Json
          summary: string
          user_id: string
        }
        Insert: {
          action: string
          category: string
          created_at?: string
          id?: string
          metadata?: Json
          summary: string
          user_id: string
        }
        Update: {
          action?: string
          category?: string
          created_at?: string
          id?: string
          metadata?: Json
          summary?: string
          user_id?: string
        }
        Relationships: []
      }
      agent_devices: {
        Row: {
          created_at: string
          expires_at: string | null
          id: string
          last_seen_at: string | null
          name: string
          platform: string
          capabilities: Json
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          id?: string
          last_seen_at?: string | null
          name?: string
          platform?: string
          capabilities?: Json
          revoked_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          id?: string
          last_seen_at?: string | null
          name?: string
          platform?: string
          capabilities?: Json
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      agent_tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          error: string | null
          id: string
          instructions: Json
          kind: string
          result: Json | null
          started_at: string | null
          status: string
          title: string
          target_device_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          instructions?: Json
          kind: string
          result?: Json | null
          started_at?: string | null
          status?: string
          title: string
          target_device_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          error?: string | null
          id?: string
          instructions?: Json
          kind?: string
          result?: Json | null
          started_at?: string | null
          status?: string
          title?: string
          target_device_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      artifact_versions: {
        Row: {
          artifact_id: string
          artifact_key: string | null
          author_user_id: string | null
          change_summary: string
          content: string
          content_sha256: string
          created_at: string
          file_path: string | null
          id: string
          kind: string
          metadata: Json
          mime_type: string
          source: string
          title: string
          version_number: number
        }
        Insert: {
          artifact_id: string
          artifact_key?: string | null
          author_user_id?: string | null
          change_summary?: string
          content: string
          content_sha256: string
          created_at?: string
          file_path?: string | null
          id?: string
          kind: string
          metadata?: Json
          mime_type: string
          source?: string
          title: string
          version_number: number
        }
        Update: {
          artifact_id?: string
          artifact_key?: string | null
          author_user_id?: string | null
          change_summary?: string
          content?: string
          content_sha256?: string
          created_at?: string
          file_path?: string | null
          id?: string
          kind?: string
          metadata?: Json
          mime_type?: string
          source?: string
          title?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "artifact_versions_artifact_id_fkey"
            columns: ["artifact_id"]
            isOneToOne: false
            referencedRelation: "artifacts"
            referencedColumns: ["id"]
          },
        ]
      }
      artifacts: {
        Row: {
          artifact_key: string | null
          content: string
          created_at: string
          current_version: number
          file_path: string | null
          id: string
          kind: string
          metadata: Json
          mime_type: string
          project_id: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          artifact_key?: string | null
          content?: string
          created_at?: string
          current_version?: number
          file_path?: string | null
          id?: string
          kind?: string
          metadata?: Json
          mime_type?: string
          project_id?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          artifact_key?: string | null
          content?: string
          created_at?: string
          current_version?: number
          file_path?: string | null
          id?: string
          kind?: string
          metadata?: Json
          mime_type?: string
          project_id?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "artifacts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      autonomous_task_events: {
        Row: {
          created_at: string
          data: Json
          event_type: string
          id: number
          message: string
          task_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          data?: Json
          event_type: string
          id?: never
          message: string
          task_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          data?: Json
          event_type?: string
          id?: never
          message?: string
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autonomous_task_events_parent_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "autonomous_tasks"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      autonomous_task_steps: {
        Row: {
          action_type: string
          attempt_number: number
          completed_at: string | null
          created_at: string
          error_message: string | null
          id: string
          input: Json
          output: Json | null
          started_at: string | null
          status: string
          step_index: number
          task_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          action_type: string
          attempt_number: number
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          input?: Json
          output?: Json | null
          started_at?: string | null
          status?: string
          step_index: number
          task_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          action_type?: string
          attempt_number?: number
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          input?: Json
          output?: Json | null
          started_at?: string | null
          status?: string
          step_index?: number
          task_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autonomous_task_steps_parent_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "autonomous_tasks"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      autonomous_tasks: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string | null
          last_error: string | null
          lease_expires_at: string | null
          lease_token: string | null
          max_retries: number
          payload: Json
          payload_version: number
          project_id: string | null
          requires_approval: boolean
          result: Json | null
          run_after: string
          scheduled_agent_id: string | null
          started_at: string | null
          status: string
          task_type: string
          title: string
          trigger_time: string
          updated_at: string
          user_id: string
          worker_id: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          max_retries?: number
          payload?: Json
          payload_version?: number
          project_id?: string | null
          requires_approval?: boolean
          result?: Json | null
          run_after: string
          scheduled_agent_id?: string | null
          started_at?: string | null
          status?: string
          task_type: string
          title: string
          trigger_time: string
          updated_at?: string
          user_id: string
          worker_id?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          max_retries?: number
          payload?: Json
          payload_version?: number
          project_id?: string | null
          requires_approval?: boolean
          result?: Json | null
          run_after?: string
          scheduled_agent_id?: string | null
          started_at?: string | null
          status?: string
          task_type?: string
          title?: string
          trigger_time?: string
          updated_at?: string
          user_id?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "autonomous_tasks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autonomous_tasks_scheduled_agent_id_fkey"
            columns: ["scheduled_agent_id"]
            isOneToOne: false
            referencedRelation: "scheduled_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      google_connections: {
        Row: {
          created_at: string
          google_email: string | null
          id: string
          refresh_token_encrypted: string
          revoked_at: string | null
          scopes: string[]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          google_email?: string | null
          id?: string
          refresh_token_encrypted: string
          revoked_at?: string | null
          scopes?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          google_email?: string | null
          id?: string
          refresh_token_encrypted?: string
          revoked_at?: string | null
          scopes?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      memories: {
        Row: {
          content: string
          created_at: string
          id: string
          project_id: string | null
          scope: string
          tags: string[]
          updated_at: string
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string
          id?: string
          project_id?: string | null
          scope?: string
          tags?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          project_id?: string | null
          scope?: string
          tags?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memories_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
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
      miradge_auth_attempt_limits: {
        Row: {
          attempts: number
          locked_until: string | null
          subject: string
          window_started_at: string
        }
        Insert: {
          attempts?: number
          locked_until?: string | null
          subject: string
          window_started_at?: string
        }
        Update: {
          attempts?: number
          locked_until?: string | null
          subject?: string
          window_started_at?: string
        }
        Relationships: []
      }
      miradge_byo_passes: {
        Row: {
          current_period_end: string | null
          plan: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          current_period_end?: string | null
          plan: string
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
      miradge_byo_payments: {
        Row: {
          amount_paise: number
          created_at: string
          currency: string
          expires_at: string | null
          id: string
          paid_at: string | null
          plan: string
          razorpay_payment_id: string | null
          razorpay_payment_link_id: string
          short_url: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paise: number
          created_at?: string
          currency?: string
          expires_at?: string | null
          id?: string
          paid_at?: string | null
          plan: string
          razorpay_payment_id?: string | null
          razorpay_payment_link_id: string
          short_url: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paise?: number
          created_at?: string
          currency?: string
          expires_at?: string | null
          id?: string
          paid_at?: string | null
          plan?: string
          razorpay_payment_id?: string | null
          razorpay_payment_link_id?: string
          short_url?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      miradge_byo_rate_limits: {
        Row: {
          request_count: number
          updated_at: string
          user_id: string
          window_start: string
        }
        Insert: {
          request_count?: number
          updated_at?: string
          user_id: string
          window_start: string
        }
        Update: {
          request_count?: number
          updated_at?: string
          user_id?: string
          window_start?: string
        }
        Relationships: []
      }
      miradge_credit_plans: {
        Row: {
          audio_minutes: number
          cowork_credits: number
          image_credits: number
          plan: string
          request_credits: number
          research_credits: number
          updated_at: string
          video_credits: number
        }
        Insert: {
          audio_minutes: number
          cowork_credits: number
          image_credits: number
          plan: string
          request_credits: number
          research_credits: number
          updated_at?: string
          video_credits: number
        }
        Update: {
          audio_minutes?: number
          cowork_credits?: number
          image_credits?: number
          plan?: string
          request_credits?: number
          research_credits?: number
          updated_at?: string
          video_credits?: number
        }
        Relationships: []
      }
      miradge_credit_usage: {
        Row: {
          period_start: string
          resource: string
          subject: string
          used: number
        }
        Insert: {
          period_start: string
          resource: string
          subject: string
          used?: number
        }
        Update: {
          period_start?: string
          resource?: string
          subject?: string
          used?: number
        }
        Relationships: []
      }
      miradge_gmail_drafts: {
        Row: {
          created_at: string
          gmail_draft_id: string
          google_email: string
          id: string
          recipient_email: string
          sent_at: string | null
          subject: string
          user_id: string
        }
        Insert: {
          created_at?: string
          gmail_draft_id: string
          google_email: string
          id?: string
          recipient_email: string
          sent_at?: string | null
          subject: string
          user_id: string
        }
        Update: {
          created_at?: string
          gmail_draft_id?: string
          google_email?: string
          id?: string
          recipient_email?: string
          sent_at?: string | null
          subject?: string
          user_id?: string
        }
        Relationships: []
      }
      miradge_internal_cron_tokens: {
        Row: {
          created_at: string
          enabled: boolean
          id: string
          token_hash: string
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          id?: string
          token_hash: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          id?: string
          token_hash?: string
        }
        Relationships: []
      }
      miradge_plan_payments: {
        Row: {
          amount_paise: number
          created_at: string
          currency: string
          expires_at: string | null
          id: string
          paid_at: string | null
          plan: string
          razorpay_payment_id: string | null
          razorpay_payment_link_id: string
          short_url: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paise: number
          created_at?: string
          currency?: string
          expires_at?: string | null
          id?: string
          paid_at?: string | null
          plan: string
          razorpay_payment_id?: string | null
          razorpay_payment_link_id: string
          short_url: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paise?: number
          created_at?: string
          currency?: string
          expires_at?: string | null
          id?: string
          paid_at?: string | null
          plan?: string
          razorpay_payment_id?: string | null
          razorpay_payment_link_id?: string
          short_url?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      miradge_research_jobs: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          interaction_id: string
          status: string
          subject: string
        }
        Insert: {
          created_at?: string
          expires_at?: string
          id?: string
          interaction_id: string
          status?: string
          subject: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          interaction_id?: string
          status?: string
          subject?: string
        }
        Relationships: []
      }
      miradge_vault_credentials: {
        Row: {
          created_at: string
          id: string
          key_hint: string
          provider: string
          secret_id: string
          updated_at: string
          user_id: string
          verified_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          key_hint: string
          provider: string
          secret_id: string
          updated_at?: string
          user_id: string
          verified_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          key_hint?: string
          provider?: string
          secret_id?: string
          updated_at?: string
          user_id?: string
          verified_at?: string
        }
        Relationships: []
      }
      miradge_vault_verify_limits: {
        Row: {
          request_count: number
          updated_at: string
          user_id: string
          window_start: string
        }
        Insert: {
          request_count?: number
          updated_at?: string
          user_id: string
          window_start: string
        }
        Update: {
          request_count?: number
          updated_at?: string
          user_id?: string
          window_start?: string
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
          legal_documents_version: string | null
          terms_accepted_at: string | null
          updated_at: string
        }
        Insert: {
          ai_mode?: string
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          id: string
          legal_documents_version?: string | null
          terms_accepted_at?: string | null
          updated_at?: string
        }
        Update: {
          ai_mode?: string
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          id?: string
          legal_documents_version?: string | null
          terms_accepted_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      project_files: {
        Row: {
          content: string
          created_at: string
          id: string
          mime_type: string
          name: string
          project_id: string | null
          size_bytes: number
          updated_at: string
          user_id: string
        }
        Insert: {
          content?: string
          created_at?: string
          id?: string
          mime_type?: string
          name: string
          project_id?: string | null
          size_bytes?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          mime_type?: string
          name?: string
          project_id?: string | null
          size_bytes?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_files_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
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
      scheduled_agents: {
        Row: {
          created_at: string
          enabled: boolean
          goal: string
          id: string
          last_run_at: string | null
          last_run_error: string | null
          last_run_status: string
          name: string
          next_run_at: string
          schedule_day: number | null
          schedule_time: string
          schedule_timezone: string
          schedule_type: string
          task_kind: string
          target_platform: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          goal: string
          id?: string
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_status?: string
          name: string
          next_run_at?: string
          schedule_day?: number | null
          schedule_time?: string
          schedule_timezone?: string
          schedule_type?: string
          task_kind?: string
          target_platform?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          goal?: string
          id?: string
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_status?: string
          name?: string
          next_run_at?: string
          schedule_day?: number | null
          schedule_time?: string
          schedule_timezone?: string
          schedule_type?: string
          task_kind?: string
          target_platform?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      scheduled_gmail_sends: {
        Row: {
          attempts: number
          body: string
          created_at: string
          gmail_message_id: string | null
          google_email: string
          id: string
          last_error: string | null
          recipient_email: string
          send_at: string
          sent_at: string | null
          status: string
          subject: string
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          attempts?: number
          body?: string
          created_at?: string
          gmail_message_id?: string | null
          google_email: string
          id?: string
          last_error?: string | null
          recipient_email: string
          send_at: string
          sent_at?: string | null
          status?: string
          subject: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          body?: string
          created_at?: string
          gmail_message_id?: string | null
          google_email?: string
          id?: string
          last_error?: string | null
          recipient_email?: string
          send_at?: string
          sent_at?: string | null
          status?: string
          subject?: string
          timezone?: string
          updated_at?: string
          user_id?: string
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
      user_notifications: {
        Row: {
          body: string
          created_at: string
          dedupe_key: string
          href: string | null
          id: string
          kind: string
          read_at: string | null
          schedule_id: string | null
          title: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          dedupe_key: string
          href?: string | null
          id?: string
          kind: string
          read_at?: string | null
          schedule_id?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          dedupe_key?: string
          href?: string | null
          id?: string
          kind?: string
          read_at?: string | null
          schedule_id?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_notifications_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "scheduled_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      user_push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          expiration_time: number | null
          id: string
          p256dh: string
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          expiration_time?: number | null
          id?: string
          p256dh: string
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          expiration_time?: number | null
          id?: string
          p256dh?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_autonomous_tasks: {
        Args: {
          p_batch_size?: number
          p_lease_seconds?: number
          p_worker_id: string
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string | null
          last_error: string | null
          lease_expires_at: string | null
          lease_token: string | null
          max_retries: number
          payload: Json
          payload_version: number
          project_id: string | null
          requires_approval: boolean
          result: Json | null
          run_after: string
          scheduled_agent_id: string | null
          started_at: string | null
          status: string
          task_type: string
          title: string
          trigger_time: string
          updated_at: string
          user_id: string
          worker_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "autonomous_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      complete_autonomous_task: {
        Args: {
          p_artifact_content: string
          p_artifact_kind: string
          p_artifact_metadata: Json
          p_artifact_title: string
          p_lease_token: string
          p_task_id: string
          p_task_result: Json
          p_user_id: string
        }
        Returns: {
          artifact_id: string
          artifact_version: number
        }[]
      }
      consume_auth_attempt_quota: {
        Args: {
          _free_limit?: number
          _lock_seconds?: number
          _per_minute?: number
          _subject: string
        }
        Returns: Json
      }
      consume_quota: {
        Args: {
          _free_limit?: number
          _lock_seconds?: number
          _per_minute?: number
          _subject: string
        }
        Returns: Json
      }
      miradge_activate_byo_pass: {
        Args: {
          _amount_paid: number
          _currency: string
          _payment_id: string
          _payment_link_id: string
        }
        Returns: Json
      }
      miradge_activate_plan_payment: {
        Args: {
          _amount_paid: number
          _currency: string
          _payment_id: string
          _payment_link_id: string
        }
        Returns: Json
      }
      miradge_consume_byo_rate: {
        Args: { _limit?: number; _user_id: string }
        Returns: boolean
      }
      miradge_consume_credit: {
        Args: {
          _resource: string
          _subject: string
          _units: number
          _user_id: string
        }
        Returns: Json
      }
      miradge_consume_vault_verify_rate: {
        Args: { _limit?: number; _user_id: string }
        Returns: boolean
      }
      miradge_consume_vault_verify_rate_weighted: {
        Args: { _cost?: number; _limit?: number; _user_id: string }
        Returns: boolean
      }
      miradge_credit_limit: {
        Args: { _plan: string; _resource: string }
        Returns: number
      }
      miradge_credit_plan: { Args: { _user_id: string }; Returns: string }
      miradge_peek_credits: {
        Args: { _subject: string; _user_id: string }
        Returns: Json
      }
      miradge_refund_credit: {
        Args: {
          _resource: string
          _subject: string
          _units: number
          _user_id: string
        }
        Returns: Json
      }
      miradge_vault_delete: {
        Args: { _provider: string; _user_id: string }
        Returns: boolean
      }
      miradge_vault_get_secret: {
        Args: { _provider: string; _user_id: string }
        Returns: string
      }
      miradge_vault_save: {
        Args: {
          _api_key: string
          _key_hint: string
          _provider: string
          _user_id: string
        }
        Returns: Json
      }
      miradge_webpush_vapid_config: { Args: never; Returns: Json }
      peek_quota: {
        Args: { _free_limit?: number; _subject: string }
        Returns: Json
      }
      restore_artifact_version: {
        Args: {
          p_artifact_id: string
          p_expected_current_version: number
          p_user_id: string
          p_version_number: number
        }
        Returns: {
          artifact_key: string | null
          content: string
          created_at: string
          current_version: number
          file_path: string | null
          id: string
          kind: string
          metadata: Json
          mime_type: string
          project_id: string | null
          title: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "artifacts"
          isOneToOne: true
          isSetofReturn: false
        }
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

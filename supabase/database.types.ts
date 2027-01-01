
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "public": {
          Tables: {
            "account_deletion_requests": {
                  Row: {
                    "erasure_started_at": string | null,"processed_at": string | null,"requested_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "erasure_started_at"?: string | null,"processed_at"?: string | null,"requested_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "erasure_started_at"?: string | null,"processed_at"?: string | null,"requested_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"community_blocks": {
                  Row: {
                    "blocked_id": string,"blocker_id": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_id": string,"blocker_id": string,"created_at"?: string
                  }
                  Update: {
                    "blocked_id"?: string,"blocker_id"?: string,"created_at"?: string
                  }
                  Relationships: [

                  ]
                },"community_comments": {
                  Row: {
                    "author_id": string,"author_role": string,"body": string,"body_hash": string,"created_at": string,"helpful_count": number,"id": string,"idempotency_key": string,"parent_id": string | null,"post_id": string,"published_at": string | null,"reason_code": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"author_role": string,"body": string,"body_hash": string,"created_at"?: string,"helpful_count"?: number,"id": string,"idempotency_key": string,"parent_id"?: string | null,"post_id": string,"published_at"?: string | null,"reason_code"?: string | null,"status"?: string
                  }
                  Update: {
                    "author_id"?: string,"author_role"?: string,"body"?: string,"body_hash"?: string,"created_at"?: string,"helpful_count"?: number,"id"?: string,"idempotency_key"?: string,"parent_id"?: string | null,"post_id"?: string,"published_at"?: string | null,"reason_code"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "community_comments_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "community_comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "community_comments_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "community_posts"
      referencedColumns: ["id"]
    }
                  ]
                },"community_follows": {
                  Row: {
                    "created_at": string,"followee_id": string,"follower_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"followee_id": string,"follower_id": string
                  }
                  Update: {
                    "created_at"?: string,"followee_id"?: string,"follower_id"?: string
                  }
                  Relationships: [

                  ]
                },"community_moderation_decisions": {
                  Row: {
                    "cost_micros": number,"created_at": string,"decided_by": string,"decision_key": string,"id": string,"labels": NonNullable<Json>,"latency_ms": number | null,"model_id": string | null,"reason_code": string | null,"target_id": string,"target_kind": string,"verdict": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cost_micros"?: number,"created_at"?: string,"decided_by": string,"decision_key": string,"id"?: string,"labels"?: NonNullable<Json>,"latency_ms"?: number | null,"model_id"?: string | null,"reason_code"?: string | null,"target_id": string,"target_kind": string,"verdict": string
                  }
                  Update: {
                    "cost_micros"?: number,"created_at"?: string,"decided_by"?: string,"decision_key"?: string,"id"?: string,"labels"?: NonNullable<Json>,"latency_ms"?: number | null,"model_id"?: string | null,"reason_code"?: string | null,"target_id"?: string,"target_kind"?: string,"verdict"?: string
                  }
                  Relationships: [

                  ]
                },"community_post_media": {
                  Row: {
                    "author_id": string,"created_at": string,"id": string,"path": string,"position": number,"post_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"created_at"?: string,"id"?: string,"path": string,"position": number,"post_id": string
                  }
                  Update: {
                    "author_id"?: string,"created_at"?: string,"id"?: string,"path"?: string,"position"?: number,"post_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "community_post_media_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "community_posts"
      referencedColumns: ["id"]
    }
                  ]
                },"community_posts": {
                  Row: {
                    "author_id": string,"author_role": string,"body": string,"body_hash": string,"comment_count": number,"created_at": string,"helpful_count": number,"id": string,"idempotency_key": string,"media_count": number,"published_at": string | null,"reason_code": string | null,"status": string,"topic": string,"topic_label": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"author_role": string,"body": string,"body_hash": string,"comment_count"?: number,"created_at"?: string,"helpful_count"?: number,"id": string,"idempotency_key": string,"media_count"?: number,"published_at"?: string | null,"reason_code"?: string | null,"status"?: string,"topic": string,"topic_label"?: string | null
                  }
                  Update: {
                    "author_id"?: string,"author_role"?: string,"body"?: string,"body_hash"?: string,"comment_count"?: number,"created_at"?: string,"helpful_count"?: number,"id"?: string,"idempotency_key"?: string,"media_count"?: number,"published_at"?: string | null,"reason_code"?: string | null,"status"?: string,"topic"?: string,"topic_label"?: string | null
                  }
                  Relationships: [

                  ]
                },"community_reactions": {
                  Row: {
                    "created_at": string,"target_id": string,"target_kind": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"target_id": string,"target_kind": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"target_id"?: string,"target_kind"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"community_reports": {
                  Row: {
                    "created_at": string,"detail": string,"id": string,"reason": string,"reporter_id": string,"target_id": string,"target_kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"detail"?: string,"id"?: string,"reason": string,"reporter_id": string,"target_id": string,"target_kind": string
                  }
                  Update: {
                    "created_at"?: string,"detail"?: string,"id"?: string,"reason"?: string,"reporter_id"?: string,"target_id"?: string,"target_kind"?: string
                  }
                  Relationships: [

                  ]
                },"community_sanctions": {
                  Row: {
                    "created_at": string,"ends_at": string,"id": string,"kind": string,"reason_code": string,"revoked_at": string | null,"scope": string,"source": string,"starts_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"ends_at": string,"id"?: string,"kind": string,"reason_code": string,"revoked_at"?: string | null,"scope"?: string,"source": string,"starts_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"ends_at"?: string,"id"?: string,"kind"?: string,"reason_code"?: string,"revoked_at"?: string | null,"scope"?: string,"source"?: string,"starts_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"community_worker_eligibility_events": {
                  Row: {
                    "created_at": string,"eligible": boolean,"seq": number,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"eligible": boolean,"seq"?: never,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"eligible"?: boolean,"seq"?: never,"worker_id"?: string
                  }
                  Relationships: [

                  ]
                },"consent_events": {
                  Row: {
                    "granted": boolean,"id": number,"policy_version": string,"purpose": string,"recorded_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted": boolean,"id"?: never,"policy_version": string,"purpose": string,"recorded_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "granted"?: boolean,"id"?: never,"policy_version"?: string,"purpose"?: string,"recorded_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"customer_profiles": {
                  Row: {
                    "address": string,"avatar_path": string,"bio": string,"contact_phone": string,"display_name": string,"email": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string,"avatar_path"?: string,"bio"?: string,"contact_phone"?: string,"display_name"?: string,"email"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "address"?: string,"avatar_path"?: string,"bio"?: string,"contact_phone"?: string,"display_name"?: string,"email"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"customer_saved_workers": {
                  Row: {
                    "created_at": string,"customer_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"customer_id"?: string,"profile_id": string
                  }
                  Update: {
                    "created_at"?: string,"customer_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "customer_saved_workers_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "worker_public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"customer_settings": {
                  Row: {
                    "messages": boolean,"promotions": boolean,"push": boolean,"quotes": boolean,"reduce_motion": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "messages"?: boolean,"promotions"?: boolean,"push"?: boolean,"quotes"?: boolean,"reduce_motion"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "messages"?: boolean,"promotions"?: boolean,"push"?: boolean,"quotes"?: boolean,"reduce_motion"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"job_change_requests": {
                  Row: {
                    "created_at": string,"decided_at": string | null,"decided_by": string | null,"id": string,"job_id": string,"kind": string,"operation_key": string | null,"proposed_for": string | null,"reason": string | null,"requested_by": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: string,"job_id": string,"kind": string,"operation_key"?: string | null,"proposed_for"?: string | null,"reason"?: string | null,"requested_by"?: string,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"id"?: string,"job_id"?: string,"kind"?: string,"operation_key"?: string | null,"proposed_for"?: string | null,"reason"?: string | null,"requested_by"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "job_change_requests_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_autonomy": {
                  Row: {
                    "mode": string,"role": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "mode": string,"role": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "mode"?: string,"role"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"kael_conversations": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"deleted_at": string | null,"id": string,"mode": string,"owner_id": string,"pinned_at": string | null,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"mode": string,"owner_id": string,"pinned_at"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"mode"?: string,"owner_id"?: string,"pinned_at"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"kael_knowledge_sources": {
                  Row: {
                    "content_hash": string,"corpus_version": string,"effective_at": string | null,"expires_at": string | null,"ingested_at": string,"is_current": boolean,"locale": string,"normalized_aliases": (string)[],"normalized_text": string,"owner_id": string | null,"provenance": string,"public_source": Json | null,"publication": string,"region": string,"review_state": string,"revision": number,"search_vector": unknown,"source": NonNullable<Json>,"source_id": string,"source_kind": string,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_hash": string,"corpus_version": string,"effective_at"?: string | null,"expires_at"?: string | null,"ingested_at"?: string,"is_current"?: boolean,"locale": string,"normalized_aliases": (string)[],"normalized_text": string,"owner_id"?: string | null,"provenance": string,"public_source"?: never,"publication": string,"region": string,"review_state": string,"revision": number,"search_vector"?: never,"source": NonNullable<Json>,"source_id": string,"source_kind": string,"visibility": string
                  }
                  Update: {
                    "content_hash"?: string,"corpus_version"?: string,"effective_at"?: string | null,"expires_at"?: string | null,"ingested_at"?: string,"is_current"?: boolean,"locale"?: string,"normalized_aliases"?: (string)[],"normalized_text"?: string,"owner_id"?: string | null,"provenance"?: string,"public_source"?: never,"publication"?: string,"region"?: string,"review_state"?: string,"revision"?: number,"search_vector"?: never,"source"?: NonNullable<Json>,"source_id"?: string,"source_kind"?: string,"visibility"?: string
                  }
                  Relationships: [

                  ]
                },"kael_media": {
                  Row: {
                    "byte_size": number,"cleanup_attempts": number,"cleanup_retry_at": string | null,"content_hash": string,"conversation_id": string | null,"created_at": string,"deleting_at": string | null,"id": string,"message_id": string | null,"mode": string,"owner_id": string | null,"path": string,"position": number,"request_id": string,"requested_conversation_id": string | null,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "byte_size": number,"cleanup_attempts"?: number,"cleanup_retry_at"?: string | null,"content_hash": string,"conversation_id"?: string | null,"created_at"?: string,"deleting_at"?: string | null,"id"?: string,"message_id"?: string | null,"mode": string,"owner_id"?: string | null,"path": string,"position"?: number,"request_id": string,"requested_conversation_id"?: string | null,"state"?: string
                  }
                  Update: {
                    "byte_size"?: number,"cleanup_attempts"?: number,"cleanup_retry_at"?: string | null,"content_hash"?: string,"conversation_id"?: string | null,"created_at"?: string,"deleting_at"?: string | null,"id"?: string,"message_id"?: string | null,"mode"?: string,"owner_id"?: string | null,"path"?: string,"position"?: number,"request_id"?: string,"requested_conversation_id"?: string | null,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_media_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "kael_conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "kael_media_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "kael_messages"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_memory_modes": {
                  Row: {
                    "enabled_at": string,"mode": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "enabled_at"?: string,"mode": string,"owner_id"?: string
                  }
                  Update: {
                    "enabled_at"?: string,"mode"?: string,"owner_id"?: string
                  }
                  Relationships: [

                  ]
                },"kael_memory_preferences": {
                  Row: {
                    "mode": string,"owner_id": string,"preference": string,"source": string,"updated_at": string,"value": string
                  }
                  ComputedFields: never
                  Insert: {
                    "mode": string,"owner_id"?: string,"preference": string,"source"?: string,"updated_at"?: string,"value": string
                  }
                  Update: {
                    "mode"?: string,"owner_id"?: string,"preference"?: string,"source"?: string,"updated_at"?: string,"value"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_memory_preferences_owner_id_mode_fkey"
      columns: ["owner_id","mode"]
isOneToOne: false
      referencedRelation: "kael_memory_modes"
      referencedColumns: ["owner_id","mode"]
    }
                  ]
                },"kael_message_feedback": {
                  Row: {
                    "message_id": string,"owner_id": string,"rating": string,"reason": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "message_id": string,"owner_id": string,"rating": string,"reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "message_id"?: string,"owner_id"?: string,"rating"?: string,"reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_message_feedback_message_id_fkey"
      columns: ["message_id"]
isOneToOne: true
      referencedRelation: "kael_messages"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_messages": {
                  Row: {
                    "content": string,"conversation_id": string,"created_at": string,"id": string,"owner_id": string,"role": string,"run_id": string,"seq": number,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"conversation_id": string,"created_at"?: string,"id"?: string,"owner_id": string,"role": string,"run_id": string,"seq": number,"status"?: string
                  }
                  Update: {
                    "content"?: string,"conversation_id"?: string,"created_at"?: string,"id"?: string,"owner_id"?: string,"role"?: string,"run_id"?: string,"seq"?: number,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_messages_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "kael_conversations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "kael_messages_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "kael_runs"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_runs": {
                  Row: {
                    "conversation_id": string,"error_code": string | null,"finished_at": string | null,"id": string,"input_tokens": number,"model": string | null,"output_tokens": number,"owner_id": string,"provider": string | null,"request_id": string,"started_at": string,"status": string,"steps": number
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id": string,"error_code"?: string | null,"finished_at"?: string | null,"id"?: string,"input_tokens"?: number,"model"?: string | null,"output_tokens"?: number,"owner_id": string,"provider"?: string | null,"request_id": string,"started_at"?: string,"status"?: string,"steps"?: number
                  }
                  Update: {
                    "conversation_id"?: string,"error_code"?: string | null,"finished_at"?: string | null,"id"?: string,"input_tokens"?: number,"model"?: string | null,"output_tokens"?: number,"owner_id"?: string,"provider"?: string | null,"request_id"?: string,"started_at"?: string,"status"?: string,"steps"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_runs_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "kael_conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_task_events": {
                  Row: {
                    "created_at": string,"event": string,"from_status": string | null,"id": string,"owner_id": string,"run_id": string | null,"task_id": string,"to_status": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event": string,"from_status"?: string | null,"id"?: string,"owner_id": string,"run_id"?: string | null,"task_id": string,"to_status": string,"version": number
                  }
                  Update: {
                    "created_at"?: string,"event"?: string,"from_status"?: string | null,"id"?: string,"owner_id"?: string,"run_id"?: string | null,"task_id"?: string,"to_status"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_task_events_run_id_fkey"
      columns: ["run_id"]
isOneToOne: false
      referencedRelation: "kael_runs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "kael_task_events_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "kael_tasks"
      referencedColumns: ["id"]
    }
                  ]
                },"kael_tasks": {
                  Row: {
                    "artifact": NonNullable<Json>,"conversation_id": string,"created_at": string,"id": string,"kind": string,"owner_id": string,"status": string,"summary": string,"title": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "artifact"?: NonNullable<Json>,"conversation_id": string,"created_at"?: string,"id"?: string,"kind": string,"owner_id": string,"status": string,"summary"?: string,"title": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "artifact"?: NonNullable<Json>,"conversation_id"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"owner_id"?: string,"status"?: string,"summary"?: string,"title"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "kael_tasks_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "kael_conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"kind": string,"read_at": string | null,"recipient_id": string,"request_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"kind": string,"read_at"?: string | null,"recipient_id": string,"request_id": string,"title": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"read_at"?: string | null,"recipient_id"?: string,"request_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"push_tokens": {
                  Row: {
                    "auth_session": string | null,"platform": string,"registered_at": string,"token": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_session"?: string | null,"platform": string,"registered_at"?: string,"token": string,"user_id"?: string
                  }
                  Update: {
                    "auth_session"?: string | null,"platform"?: string,"registered_at"?: string,"token"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"request_photos": {
                  Row: {
                    "bucket": string,"created_at": string,"id": string,"media_id": string | null,"owner_id": string,"path": string,"position": number,"request_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket"?: string,"created_at"?: string,"id"?: string,"media_id"?: string | null,"owner_id"?: string,"path": string,"position"?: number,"request_id": string
                  }
                  Update: {
                    "bucket"?: string,"created_at"?: string,"id"?: string,"media_id"?: string | null,"owner_id"?: string,"path"?: string,"position"?: number,"request_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "request_photos_media_id_fkey"
      columns: ["media_id"]
isOneToOne: true
      referencedRelation: "kael_media"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "request_photos_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"request_pins": {
                  Row: {
                    "created_at": string,"owner_id": string,"request_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"owner_id"?: string,"request_id": string
                  }
                  Update: {
                    "created_at"?: string,"owner_id"?: string,"request_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "request_pins_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"review_reactions": {
                  Row: {
                    "created_at": string,"reaction": string,"review_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"reaction": string,"review_id": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"reaction"?: string,"review_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_reactions_review_id_fkey"
      columns: ["review_id"]
isOneToOne: false
      referencedRelation: "worker_reviews"
      referencedColumns: ["id"]
    }
                  ]
                },"service_areas": {
                  Row: {
                    "code": string,"label": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"label": string,"position": number
                  }
                  Update: {
                    "code"?: string,"label"?: string,"position"?: number
                  }
                  Relationships: [

                  ]
                },"service_booking_holds": {
                  Row: {
                    "created_at": string,"expires_at": string,"hold_key": string,"id": string,"invitation_id": string,"owner_id": string,"quote_id": string,"quote_version": number,"request_id": string,"resolved_at": string | null,"state": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at": string,"hold_key": string,"id"?: string,"invitation_id": string,"owner_id": string,"quote_id": string,"quote_version": number,"request_id": string,"resolved_at"?: string | null,"state"?: string,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"hold_key"?: string,"id"?: string,"invitation_id"?: string,"owner_id"?: string,"quote_id"?: string,"quote_version"?: number,"request_id"?: string,"resolved_at"?: string | null,"state"?: string,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_booking_holds_invitation_id_fkey"
      columns: ["invitation_id"]
isOneToOne: false
      referencedRelation: "service_invitations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_booking_holds_quote_id_fkey"
      columns: ["quote_id"]
isOneToOne: false
      referencedRelation: "service_quotes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_booking_holds_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_cases": {
                  Row: {
                    "created_at": string,"escalated_at": string | null,"escalated_by": string | null,"id": string,"job_id": string,"kind": string,"opened_by": string,"operation_key": string,"reason": string,"submission_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"escalated_at"?: string | null,"escalated_by"?: string | null,"id"?: string,"job_id": string,"kind": string,"opened_by": string,"operation_key": string,"reason": string,"submission_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"escalated_at"?: string | null,"escalated_by"?: string | null,"id"?: string,"job_id"?: string,"kind"?: string,"opened_by"?: string,"operation_key"?: string,"reason"?: string,"submission_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_cases_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_cases_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: false
      referencedRelation: "service_submissions"
      referencedColumns: ["id"]
    }
                  ]
                },"service_deposit_intents": {
                  Row: {
                    "amount_minor": number,"confirmation_error": string | null,"confirmed_at": string | null,"consented_at": string | null,"created_at": string,"currency": string,"expires_at": string,"hold_id": string,"id": string,"merchant_id": string,"owner_id": string,"processor_contract_id": string,"quote_id": string,"quote_version": number,"reference": string,"refund_terms": string | null,"refund_terms_version": string | null,"request_id": string,"sandbox": boolean,"status": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"confirmation_error"?: string | null,"confirmed_at"?: string | null,"consented_at"?: string | null,"created_at"?: string,"currency"?: string,"expires_at": string,"hold_id": string,"id"?: string,"merchant_id": string,"owner_id": string,"processor_contract_id": string,"quote_id": string,"quote_version": number,"reference"?: string,"refund_terms"?: string | null,"refund_terms_version"?: string | null,"request_id": string,"sandbox"?: boolean,"status"?: string,"worker_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"confirmation_error"?: string | null,"confirmed_at"?: string | null,"consented_at"?: string | null,"created_at"?: string,"currency"?: string,"expires_at"?: string,"hold_id"?: string,"id"?: string,"merchant_id"?: string,"owner_id"?: string,"processor_contract_id"?: string,"quote_id"?: string,"quote_version"?: number,"reference"?: string,"refund_terms"?: string | null,"refund_terms_version"?: string | null,"request_id"?: string,"sandbox"?: boolean,"status"?: string,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_deposit_intents_hold_id_fkey"
      columns: ["hold_id"]
isOneToOne: true
      referencedRelation: "service_booking_holds"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_deposit_intents_quote_id_fkey"
      columns: ["quote_id"]
isOneToOne: false
      referencedRelation: "service_quotes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_deposit_intents_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_dispatch_rounds": {
                  Row: {
                    "created_at": string,"id": string,"invited_count": number,"outcome": string,"quote_id": string,"reason": string,"request_id": string,"round": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"invited_count": number,"outcome"?: string,"quote_id": string,"reason": string,"request_id": string,"round": number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"invited_count"?: number,"outcome"?: string,"quote_id"?: string,"reason"?: string,"request_id"?: string,"round"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_dispatch_rounds_quote_id_request_id_fkey"
      columns: ["quote_id","request_id"]
isOneToOne: false
      referencedRelation: "service_quotes"
      referencedColumns: ["id","request_id"]
    },{
      foreignKeyName: "service_dispatch_rounds_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_invitations": {
                  Row: {
                    "basis": string,"closed_reason": string | null,"created_at": string,"expires_at": string,"id": string,"invited_by": string | null,"quote_id": string,"request_id": string,"resolved_at": string | null,"state": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "basis"?: string,"closed_reason"?: string | null,"created_at"?: string,"expires_at": string,"id"?: string,"invited_by"?: string | null,"quote_id": string,"request_id": string,"resolved_at"?: string | null,"state"?: string,"worker_id": string
                  }
                  Update: {
                    "basis"?: string,"closed_reason"?: string | null,"created_at"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"quote_id"?: string,"request_id"?: string,"resolved_at"?: string | null,"state"?: string,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_invitations_quote_id_request_id_fkey"
      columns: ["quote_id","request_id"]
isOneToOne: false
      referencedRelation: "service_quotes"
      referencedColumns: ["id","request_id"]
    },{
      foreignKeyName: "service_invitations_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_job_escalations": {
                  Row: {
                    "created_at": string,"id": string,"job_id": string,"job_version": number,"kind": string,"note": string | null,"operation_key": string,"raised_by": string,"request_id": string,"resolution": string | null,"resolution_note": string | null,"resolve_key": string | null,"resolved_at": string | null,"resolved_by": string | null,"review_history": NonNullable<Json>,"review_key": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"status": string,"takeover_count": number,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"job_id": string,"job_version": number,"kind": string,"note"?: string | null,"operation_key": string,"raised_by": string,"request_id": string,"resolution"?: string | null,"resolution_note"?: string | null,"resolve_key"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"review_history"?: NonNullable<Json>,"review_key"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"takeover_count"?: number,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"job_id"?: string,"job_version"?: number,"kind"?: string,"note"?: string | null,"operation_key"?: string,"raised_by"?: string,"request_id"?: string,"resolution"?: string | null,"resolution_note"?: string | null,"resolve_key"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"review_history"?: NonNullable<Json>,"review_key"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"takeover_count"?: number,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_job_escalations_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_job_events": {
                  Row: {
                    "actor_id": string,"created_at": string,"event": string,"id": string,"job_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"event": string,"id"?: string,"job_id": string,"version": number
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"event"?: string,"id"?: string,"job_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_job_events_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"service_job_pauses": {
                  Row: {
                    "category": string,"clearance_key": string | null,"clearance_note": string | null,"cleared_at": string | null,"cleared_by": string | null,"created_at": string,"escalated_at": string | null,"escalated_from_version": number | null,"id": string,"job_id": string,"paused_by": string,"paused_from_version": number,"prior_stage": string,"resume_requested_at": string | null,"resume_requested_by": string | null,"resume_requested_from_version": number | null,"resumed_at": string | null,"resumed_by": string | null,"resumed_from_version": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"clearance_key"?: string | null,"clearance_note"?: string | null,"cleared_at"?: string | null,"cleared_by"?: string | null,"created_at"?: string,"escalated_at"?: string | null,"escalated_from_version"?: number | null,"id"?: string,"job_id": string,"paused_by": string,"paused_from_version": number,"prior_stage": string,"resume_requested_at"?: string | null,"resume_requested_by"?: string | null,"resume_requested_from_version"?: number | null,"resumed_at"?: string | null,"resumed_by"?: string | null,"resumed_from_version"?: number | null
                  }
                  Update: {
                    "category"?: string,"clearance_key"?: string | null,"clearance_note"?: string | null,"cleared_at"?: string | null,"cleared_by"?: string | null,"created_at"?: string,"escalated_at"?: string | null,"escalated_from_version"?: number | null,"id"?: string,"job_id"?: string,"paused_by"?: string,"paused_from_version"?: number,"prior_stage"?: string,"resume_requested_at"?: string | null,"resume_requested_by"?: string | null,"resume_requested_from_version"?: number | null,"resumed_at"?: string | null,"resumed_by"?: string | null,"resumed_from_version"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_job_pauses_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"service_job_releases": {
                  Row: {
                    "change_requests": NonNullable<Json>,"events": NonNullable<Json>,"id": string,"invitation_id": string,"job_id": string,"job_version": number,"note": string | null,"operation_key": string,"pauses": NonNullable<Json>,"quote_id": string,"reason": string,"released_at": string,"released_by": string,"released_by_role": string,"reports": NonNullable<Json>,"request_id": string,"stage": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "change_requests"?: NonNullable<Json>,"events"?: NonNullable<Json>,"id"?: string,"invitation_id": string,"job_id": string,"job_version": number,"note"?: string | null,"operation_key": string,"pauses"?: NonNullable<Json>,"quote_id": string,"reason": string,"released_at"?: string,"released_by": string,"released_by_role": string,"reports"?: NonNullable<Json>,"request_id": string,"stage": string,"worker_id": string
                  }
                  Update: {
                    "change_requests"?: NonNullable<Json>,"events"?: NonNullable<Json>,"id"?: string,"invitation_id"?: string,"job_id"?: string,"job_version"?: number,"note"?: string | null,"operation_key"?: string,"pauses"?: NonNullable<Json>,"quote_id"?: string,"reason"?: string,"released_at"?: string,"released_by"?: string,"released_by_role"?: string,"reports"?: NonNullable<Json>,"request_id"?: string,"stage"?: string,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_job_releases_invitation_id_fkey"
      columns: ["invitation_id"]
isOneToOne: false
      referencedRelation: "service_invitations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_job_releases_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_job_reports": {
                  Row: {
                    "actor_id": string,"created_at": string,"details": string,"id": string,"job_id": string,"kind": string,"report_key": string,"reported_from_version": number,"resolved_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"details": string,"id"?: string,"job_id": string,"kind": string,"report_key": string,"reported_from_version": number,"resolved_at"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"details"?: string,"id"?: string,"job_id"?: string,"kind"?: string,"report_key"?: string,"reported_from_version"?: number,"resolved_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_job_reports_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"service_jobs": {
                  Row: {
                    "created_at": string,"id": string,"invitation_id": string,"order_reference": string | null,"quote_id": string,"request_id": string,"stage": string,"version": number,"warranty_until": string | null,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"invitation_id": string,"order_reference"?: string | null,"quote_id": string,"request_id": string,"stage"?: string,"version"?: number,"warranty_until"?: string | null,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"invitation_id"?: string,"order_reference"?: string | null,"quote_id"?: string,"request_id"?: string,"stage"?: string,"version"?: number,"warranty_until"?: string | null,"worker_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_jobs_invitation_id_fkey"
      columns: ["invitation_id"]
isOneToOne: true
      referencedRelation: "service_invitations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "service_jobs_quote_id_request_id_fkey"
      columns: ["quote_id","request_id"]
isOneToOne: false
      referencedRelation: "service_quotes"
      referencedColumns: ["id","request_id"]
    },{
      foreignKeyName: "service_jobs_request_id_fkey"
      columns: ["request_id"]
isOneToOne: true
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_quotes": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"amount_minor": number,"basis": string,"currency": string,"expires_at": string,"id": string,"issue_key": string | null,"issued_by": string | null,"price_provenance": Json | null,"rejected_at": string | null,"rejected_by": string | null,"request_id": string,"scope": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"amount_minor": number,"basis"?: string,"currency": string,"expires_at": string,"id"?: string,"issue_key"?: string | null,"issued_by"?: string | null,"price_provenance"?: Json | null,"rejected_at"?: string | null,"rejected_by"?: string | null,"request_id": string,"scope": string,"version": number
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"amount_minor"?: number,"basis"?: string,"currency"?: string,"expires_at"?: string,"id"?: string,"issue_key"?: string | null,"issued_by"?: string | null,"price_provenance"?: Json | null,"rejected_at"?: string | null,"rejected_by"?: string | null,"request_id"?: string,"scope"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_quotes_request_id_fkey"
      columns: ["request_id"]
isOneToOne: false
      referencedRelation: "service_requests"
      referencedColumns: ["id"]
    }
                  ]
                },"service_requests": {
                  Row: {
                    "area_code": string | null,"cancelled_at": string | null,"cancelled_by": string | null,"created_at": string,"description": string,"id": string,"location": string,"order_reference": string,"owner_id": string,"photo_note": string,"photos_locked": boolean,"preferred_visit_at": string | null,"service_id": string | null,"submission_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "area_code"?: string | null,"cancelled_at"?: string | null,"cancelled_by"?: string | null,"created_at"?: string,"description": string,"id"?: string,"location"?: string,"order_reference": string,"owner_id"?: string,"photo_note"?: string,"photos_locked"?: boolean,"preferred_visit_at"?: string | null,"service_id"?: string | null,"submission_key": string
                  }
                  Update: {
                    "area_code"?: string | null,"cancelled_at"?: string | null,"cancelled_by"?: string | null,"created_at"?: string,"description"?: string,"id"?: string,"location"?: string,"order_reference"?: string,"owner_id"?: string,"photo_note"?: string,"photos_locked"?: boolean,"preferred_visit_at"?: string | null,"service_id"?: string | null,"submission_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_requests_area_code_fkey"
      columns: ["area_code"]
isOneToOne: false
      referencedRelation: "service_areas"
      referencedColumns: ["code"]
    }
                  ]
                },"service_scope_changes": {
                  Row: {
                    "basis": string,"created_at": string,"currency": string,"decided_at": string | null,"decided_by": string | null,"decided_from_version": number | null,"decision": string,"id": string,"job_id": string,"labour_minor": number | null,"new_amount_minor": number,"new_scope": string,"old_amount_minor": number,"old_scope": string,"proposal_key": string,"proposed_by": string,"proposed_from_version": number,"rationale": string,"sequence": number
                  }
                  ComputedFields: never
                  Insert: {
                    "basis": string,"created_at"?: string,"currency": string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_from_version"?: number | null,"decision"?: string,"id"?: string,"job_id": string,"labour_minor"?: number | null,"new_amount_minor": number,"new_scope": string,"old_amount_minor": number,"old_scope": string,"proposal_key": string,"proposed_by": string,"proposed_from_version": number,"rationale": string,"sequence": number
                  }
                  Update: {
                    "basis"?: string,"created_at"?: string,"currency"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_from_version"?: number | null,"decision"?: string,"id"?: string,"job_id"?: string,"labour_minor"?: number | null,"new_amount_minor"?: number,"new_scope"?: string,"old_amount_minor"?: number,"old_scope"?: string,"proposal_key"?: string,"proposed_by"?: string,"proposed_from_version"?: number,"rationale"?: string,"sequence"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_scope_changes_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"service_scope_materials": {
                  Row: {
                    "amount_minor": number | null,"name": string,"position": number,"quantity": number,"receipt_attached_at": string | null,"receipt_path": string | null,"scope_change_id": string,"unit_price_minor": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor"?: never,"name": string,"position": number,"quantity": number,"receipt_attached_at"?: string | null,"receipt_path"?: string | null,"scope_change_id": string,"unit_price_minor": number
                  }
                  Update: {
                    "amount_minor"?: never,"name"?: string,"position"?: number,"quantity"?: number,"receipt_attached_at"?: string | null,"receipt_path"?: string | null,"scope_change_id"?: string,"unit_price_minor"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_scope_materials_scope_change_id_fkey"
      columns: ["scope_change_id"]
isOneToOne: false
      referencedRelation: "service_scope_changes"
      referencedColumns: ["id"]
    }
                  ]
                },"service_submissions": {
                  Row: {
                    "auto_accepted": boolean,"correction_note": string | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"decided_from_version": number | null,"decision": string,"decision_reason": string | null,"evidence": string,"id": string,"job_id": string,"review_due_at": string,"submission_key": string,"submitted_by": string,"submitted_from_version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_accepted"?: boolean,"correction_note"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_from_version"?: number | null,"decision"?: string,"decision_reason"?: string | null,"evidence": string,"id"?: string,"job_id": string,"review_due_at"?: string,"submission_key": string,"submitted_by": string,"submitted_from_version": number
                  }
                  Update: {
                    "auto_accepted"?: boolean,"correction_note"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decided_from_version"?: number | null,"decision"?: string,"decision_reason"?: string | null,"evidence"?: string,"id"?: string,"job_id"?: string,"review_due_at"?: string,"submission_key"?: string,"submitted_by"?: string,"submitted_from_version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_submissions_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"support_requests": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"owner_id": string,"subject": string,"submission_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"owner_id"?: string,"subject": string,"submission_key": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"owner_id"?: string,"subject"?: string,"submission_key"?: string
                  }
                  Relationships: [

                  ]
                },"terms_acceptances": {
                  Row: {
                    "accepted_at": string,"document": string,"user_id": string,"version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string,"document": string,"user_id"?: string,"version": string
                  }
                  Update: {
                    "accepted_at"?: string,"document"?: string,"user_id"?: string,"version"?: string
                  }
                  Relationships: [

                  ]
                },"worker_access_grants": {
                  Row: {
                    "granted_at": string,"revoked_at": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"revoked_at"?: string | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "granted_at"?: string,"revoked_at"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"worker_certificates": {
                  Row: {
                    "created_at": string,"id": string,"status": string,"title": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"status"?: string,"title": string,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"status"?: string,"title"?: string,"worker_id"?: string
                  }
                  Relationships: [

                  ]
                },"worker_documents": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"path": string,"status": string,"title": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": string,"path": string,"status"?: string,"title": string,"worker_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"path"?: string,"status"?: string,"title"?: string,"worker_id"?: string
                  }
                  Relationships: [

                  ]
                },"worker_payout_accounts": {
                  Row: {
                    "account_holder": string,"account_number": string,"bank_code": string,"bank_name": string,"created_at": string,"qr_path": string,"status": string,"updated_at": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_holder": string,"account_number": string,"bank_code": string,"bank_name": string,"created_at"?: string,"qr_path": string,"status"?: string,"updated_at"?: string,"worker_id": string
                  }
                  Update: {
                    "account_holder"?: string,"account_number"?: string,"bank_code"?: string,"bank_name"?: string,"created_at"?: string,"qr_path"?: string,"status"?: string,"updated_at"?: string,"worker_id"?: string
                  }
                  Relationships: [

                  ]
                },"worker_public_profiles": {
                  Row: {
                    "about": string,"accepting_jobs": boolean,"area": string,"area_codes": (string)[],"basis": string,"display_name": string,"experience_years": number,"id": string,"listed": boolean,"radius_km": number,"service_areas": (string)[],"service_ids": (string)[],"skills": (string)[],"trade": string,"worker_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "about"?: string,"accepting_jobs"?: boolean,"area": string,"area_codes"?: (string)[],"basis"?: string,"display_name": string,"experience_years": number,"id"?: string,"listed"?: boolean,"radius_km"?: number,"service_areas"?: (string)[],"service_ids"?: (string)[],"skills"?: (string)[],"trade": string,"worker_id": string
                  }
                  Update: {
                    "about"?: string,"accepting_jobs"?: boolean,"area"?: string,"area_codes"?: (string)[],"basis"?: string,"display_name"?: string,"experience_years"?: number,"id"?: string,"listed"?: boolean,"radius_km"?: number,"service_areas"?: (string)[],"service_ids"?: (string)[],"skills"?: (string)[],"trade"?: string,"worker_id"?: string
                  }
                  Relationships: [

                  ]
                },"worker_reviews": {
                  Row: {
                    "author_label": string,"basis": string,"body": string,"created_at": string,"id": string,"job_id": string | null,"profile_id": string,"rating": number,"service_label": string,"tags": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "author_label": string,"basis"?: string,"body"?: string,"created_at"?: string,"id"?: string,"job_id"?: string | null,"profile_id": string,"rating": number,"service_label": string,"tags"?: (string)[]
                  }
                  Update: {
                    "author_label"?: string,"basis"?: string,"body"?: string,"created_at"?: string,"id"?: string,"job_id"?: string | null,"profile_id"?: string,"rating"?: number,"service_label"?: string,"tags"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "worker_reviews_job_id_fkey"
      columns: ["job_id"]
isOneToOne: true
      referencedRelation: "service_jobs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "worker_reviews_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "worker_public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_or_hold_outcome":
{ Args: { "p_invitation_id": string,"p_key": string }; Returns: Json
                           },
"accept_or_hold_service_invitation":
{ Args: { "p_invitation_id": string,"p_key": string,"p_quote_id": string,"p_quote_version": number }; Returns: Json
                           },
"accept_service_invitation":
{ Args: { "p_invitation_id": string,"p_quote_id": string,"p_quote_version": number }; Returns: string
                           },
"accept_service_quote":
{ Args: { "p_quote_id": string,"p_version": number }; Returns: string
                           },
"accept_terms":
{ Args: { "p_document": string,"p_version": string }; Returns: string
                           },
"account_phone":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"add_request_photo":
{ Args: { "p_path": string,"p_request_id": string }; Returns: string
                           },
"add_worker_certificate":
{ Args: { "p_title": string }; Returns: string
                           },
"add_worker_document":
{ Args: { "p_kind": string,"p_path": string,"p_title": string }; Returns: string
                           },
"admin_access":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"admin_decide_conduct_event":
{ Args: { "p_decision": string,"p_event": string,"p_note": string }; Returns: string
                           },
"admin_decide_worker_qualification":
{ Args: { "p_decision": string,"p_reason": string,"p_version": number,"p_worker": string }; Returns: Json
                           },
"admin_finance_cash_refund_basis":
{ Args: { "p_job": string }; Returns: Json
                           },
"admin_finance_collection_review":
{ Args: { "p_action": string,"p_event": string,"p_note": string,"p_reconcile": boolean }; Returns: string
                           },
"admin_finance_collection_reviews":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_finance_confirm_debt_collection":
{ Args: { "p_amount": number,"p_bank_reference": string,"p_reference": string }; Returns: Json
                           },
"admin_finance_debt_collections":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_finance_refund_allocate":
{ Args: { "p_approval": string,"p_commission": number,"p_job": string,"p_promotion": number,"p_rationale": string,"p_reconcile": boolean,"p_worker": number }; Returns: Json
                           },
"admin_finance_refund_cancel_allocation":
{ Args: { "p_approval": string,"p_job": string,"p_note": string }; Returns: Json
                           },
"admin_finance_refund_review":
{ Args: { "p_amount"?: number,"p_evidence"?: string,"p_job": string,"p_note"?: string }; Returns: Json
                           },
"admin_finance_refund_reviews":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_finance_sandbox_summary":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_finance_sandbox_withdrawal_update":
{ Args: { "p_account"?: string,"p_amount"?: number,"p_bank_time"?: string,"p_memo"?: string,"p_reason": string,"p_request": string,"p_state": string,"p_statement"?: string,"p_transaction"?: string }; Returns: Json
                           },
"admin_finance_sandbox_withdrawals":
{ Args: { "p_request"?: string }; Returns: Json
                           },
"admin_finance_summary":
{ Args: { "p_sandbox"?: boolean }; Returns: Json
                           },
"admin_finance_withdrawal_update":
{ Args: { "p_account"?: string,"p_amount"?: number,"p_bank_time"?: string,"p_memo"?: string,"p_reason": string,"p_request": string,"p_state": string,"p_statement"?: string,"p_transaction"?: string }; Returns: Json
                           },
"admin_finance_withdrawals":
{ Args: { "p_request"?: string }; Returns: Json
                           },
"admin_issue_quote":
{ Args: { "p_amount_minor": number,"p_key": string,"p_request": string,"p_scope": string,"p_valid_hours": number }; Returns: string
                           },
"admin_journey_events":
{ Args: { "p_offset": number,"p_request": string }; Returns: Json
                           },
"admin_journeys":
{ Args: { "p_from"?: string,"p_offset": number,"p_request"?: string,"p_status": string,"p_to"?: string }; Returns: Json
                           },
"admin_journeys_with_references":
{ Args: { "p_from"?: string,"p_offset": number,"p_reference"?: string,"p_request"?: string,"p_status": string,"p_to"?: string }; Returns: Json
                           },
"admin_overview":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_quality_review":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_quote_queue":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_support":
{ Args: { "p_from"?: string,"p_offset": number,"p_source": string,"p_to"?: string }; Returns: Json
                           },
"admin_worker_qualification_detail":
{ Args: { "p_worker": string }; Returns: Json
                           },
"admin_worker_qualifications":
{ Args: { "p_offset": number,"p_status": string }; Returns: Json
                           },
"admin_workers":
{ Args: { "p_offset": number,"p_search": string,"p_status": string }; Returns: Json
                           },
"advance_service_job":
{ Args: { "p_job_id": string,"p_next": string,"p_version": number }; Returns: number
                           },
"appeal_conduct_event":
{ Args: { "p_event": string,"p_note": string }; Returns: string
                           },
"approve_service_refund":
{ Args: { "p_refund_id": string }; Returns: Json
                           },
"approve_worker_payout":
{ Args: { "p_payout_id": string }; Returns: Json
                           },
"attach_material_receipt":
{ Args: { "p_path": string,"p_positions": (number)[],"p_scope_change": string }; Returns: number
                           },
"begin_service_refund":
{ Args: { "p_refund_id": string }; Returns: Json
                           },
"begin_worker_payout":
{ Args: { "p_payout_id": string }; Returns: Json
                           },
"booking_v3_mode":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"cancel_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"cancel_service_request":
{ Args: { "p_request_id": string }; Returns: string
                           },
"claim_push_deliveries":
{ Args: { "p_limit": number }; Returns: Json
                           },
"clear_kael_history":
{ Args: { "p_mode": string }; Returns: number
                           },
"community_access":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"community_apply_verdict":
{ Args: { "p_cost_micros": number,"p_decided_by": string,"p_decision_key": string,"p_kind": string,"p_labels": Json,"p_latency_ms": number,"p_model_id": string,"p_reason_code": string,"p_target": string,"p_verdict": string }; Returns: boolean
                           },
"community_author_profile":
{ Args: { "p_user": string }; Returns: Json
                           },
"community_create_comment":
{ Args: { "p_body": string,"p_comment_id": string,"p_idempotency_key": string,"p_parent_id": string,"p_post_id": string }; Returns: string
                           },
"community_create_post":
{ Args: { "p_body": string,"p_idempotency_key": string,"p_media_paths"?: (string)[],"p_post_id": string,"p_topic": string,"p_topic_label"?: string }; Returns: string
                           },
"community_delete_post":
{ Args: { "p_post_id": string }; Returns: boolean
                           },
"community_feed":
{ Args: { "p_before"?: string,"p_following_only"?: boolean,"p_limit"?: number,"p_topic"?: string }; Returns: Json
                           },
"community_my_post_history":
{ Args: { "p_post_id": string }; Returns: Json
                           },
"community_my_posts":
{ Args: { "p_limit"?: number }; Returns: Json
                           },
"community_pending_for_moderation":
{ Args: { "p_limit"?: number }; Returns: {
              "age_seconds": number,"author_id": string,"created_at": string,"id": string,"kind": string
            }[]
                           },
"community_post_comments":
{ Args: { "p_limit"?: number,"p_post_id": string }; Returns: Json
                           },
"community_post_detail":
{ Args: { "p_post_id": string }; Returns: Json
                           },
"community_report":
{ Args: { "p_detail"?: string,"p_kind": string,"p_reason": string,"p_target": string }; Returns: Json
                           },
"community_set_block":
{ Args: { "p_on": boolean,"p_user": string }; Returns: boolean
                           },
"community_set_follow":
{ Args: { "p_on": boolean,"p_user": string }; Returns: boolean
                           },
"community_set_helpful":
{ Args: { "p_kind": string,"p_on": boolean,"p_target": string }; Returns: boolean
                           },
"consent_service_resume":
{ Args: { "p_job_id": string,"p_version": number }; Returns: number
                           },
"consent_to_service_deposit":
{ Args: { "p_intent_id": string,"p_key": string,"p_terms_hash": string }; Returns: Json
                           },
"create_booking_hold":
{ Args: { "p_invitation_id": string,"p_key": string,"p_quote_id": string,"p_quote_version": number }; Returns: string
                           },
"customer_booking_holds":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"currency": string,"expires_at": string,"id": string,"quote_id": string,"quote_version": number,"request_id": string,"scope": string,"worker_id": string
            }[]
                           },
"customer_booking_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"collected_minor": number,"consented_at": string,"currency": string,"deposit_minor": number,"hold_expires_at": string,"hold_id": string,"hold_state": string,"intent_id": string,"intent_status": string,"last_payment_failure_at": string,"payment_failure_count": number,"phase": string,"quote_id": string,"quote_version": number,"refund_requested_minor": number,"refund_succeeded_minor": number,"request_id": string,"updated_at": string
            }[]
                           },
"customer_job_signoffs":
{ Args: Record<PropertyKey, never>; Returns: {
              "expires_at": string,"job_id": string,"opened_at": string,"request_id": string,"request_summary": string,"server_now": string,"signed_at": string,"state": string
            }[]
                           },
"customer_pauses":
{ Args: Record<PropertyKey, never>; Returns: {
              "category": string,"created_at": string,"job_id": string,"paused_from_version": number,"prior_stage": string,"resume_requested": boolean,"safety_cleared": boolean
            }[]
                           },
"customer_settlement_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "agreed_minor": number,"balance_collected_minor": number,"balance_due_minor": number,"closed_at": string,"created_at": string,"currency": string,"deposit_credit_minor": number,"job_id": string,"payable": boolean,"refund_requested_minor": number,"refund_succeeded_minor": number,"request_id": string,"settlement_id": string,"status": string
            }[]
                           },
"decide_job_change":
{ Args: { "p_change_id": string,"p_decision": string,"p_expected_version"?: number }; Returns: string
                           },
"decide_service_scope":
{ Args: { "p_decision": string,"p_job_version": number,"p_proposal_id": string,"p_sequence": number }; Returns: string
                           },
"decide_service_submission":
{ Args: { "p_decision": string,"p_reason": string,"p_submission_id": string,"p_version": number }; Returns: string
                           },
"decline_service_invitation":
{ Args: { "p_invitation_id": string,"p_quote_id": string,"p_quote_version": number }; Returns: string
                           },
"dispatch_devices":
{ Args: { "p_results": Json }; Returns: Json
                           },
"escalate_service_job":
{ Args: { "p_key": string,"p_note"?: string,"p_request_id": string }; Returns: Json
                           },
"export_my_data":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"finance_checkout_basis":
{ Args: { "p_actor": string,"p_job": string }; Returns: Json
                           },
"finance_checkout_preview":
{ Args: { "p_actor": string,"p_job": string }; Returns: Json
                           },
"finance_checkout_read":
{ Args: { "p_job": string }; Returns: Json
                           },
"finance_confirm_direct":
{ Args: { "p_amount": number,"p_job": string,"p_reference": string }; Returns: Json
                           },
"finance_credit_reward":
{ Args: { "p_actor": string,"p_amount": number,"p_basis": Json }; Returns: Json
                           },
"finance_debt_repayment_context":
{ Args: { "p_reference": string,"p_worker": string }; Returns: Json
                           },
"finance_direct_commitment":
{ Args: { "p_job": string,"p_reserve": boolean }; Returns: Json
                           },
"finance_my_withdrawals":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"finance_open_debt_repayment":
{ Args: { "p_worker": string }; Returns: Json
                           },
"finance_open_direct":
{ Args: { "p_actor": string,"p_basis": Json,"p_commission": number,"p_job": string }; Returns: Json
                           },
"finance_participant_capability":
{ Args: { "p_audience": string }; Returns: string
                           },
"finance_post_cash_refund":
{ Args: { "p_actor": string,"p_job": string,"p_labour": number,"p_note": string,"p_refund": number,"p_returned": number }; Returns: Json
                           },
"finance_reconfirm_direct":
{ Args: { "p_amount": number,"p_job": string,"p_reference": string }; Returns: Json
                           },
"finance_record_collection":
{ Args: { "p_actor": string,"p_amount": number,"p_currency": string,"p_event": string,"p_final": boolean,"p_job": string,"p_reference": string,"p_scope": string }; Returns: Json
                           },
"finance_record_debt_repayment":
{ Args: { "p_amount": number,"p_currency": string,"p_event": string,"p_final": boolean,"p_reference": string,"p_scope": string,"p_worker": string }; Returns: Json
                           },
"finance_referral":
{ Args: { "p_code"?: string }; Returns: Json
                           },
"finance_request_signature":
{ Args: { "p_job": string }; Returns: Json
                           },
"finance_request_withdrawal":
{ Args: { "p_actor": string,"p_amount": number,"p_approved": boolean,"p_basis": Json,"p_key": string }; Returns: Json
                           },
"finance_reward_basis":
{ Args: { "p_worker": string }; Returns: Json
                           },
"finance_sandbox_access":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"finance_simulation_context":
{ Args: { "p_actor": string,"p_job": string }; Returns: Json
                           },
"finance_v2_checkout_basis":
{ Args: { "p_actor": string,"p_job": string }; Returns: Json
                           },
"finance_v2_open":
{ Args: { "p_actor": string,"p_basis": Json,"p_commission": number,"p_discount": number,"p_job": string,"p_method": string }; Returns: Json
                           },
"finance_withdrawal_basis":
{ Args: { "p_actor": string }; Returns: Json
                           },
"finance_worker_account":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"finance_worker_rewards":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"finish_push_delivery":
{ Args: { "p_error": string,"p_notification_id": string }; Returns: boolean
                           },
"fixture_dispatch_candidates":
{ Args: Record<PropertyKey, never>; Returns: {
              "area": string,"display_name": string,"trade": string,"worker_id": string
            }[]
                           },
"fixture_dispatch_queue":
{ Args: Record<PropertyKey, never>; Returns: {
              "accepted_quote_id": string,"created_at": string,"description": string,"job_id": string,"latest_quote_id": string,"latest_quote_version": number,"location": string,"open_invitations": number,"quote_state": string,"request_id": string
            }[]
                           },
"forget_my_locations":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"get_dispatch_summary":
{ Args: { "p_request_ids": (string)[] }; Returns: {
              "can_cancel": boolean,"can_escalate": boolean,"can_reassign": boolean,"can_reclassify": boolean,"can_retry": boolean,"earliest_expiry": string,"escalate_at": string,"escalated_at": string,"escalation_resolution": string,"escalation_status": string,"job_stage": string,"last_outcome": string,"next_retry_at": string,"open_invites": number,"reassign_at": string,"request_id": string,"retries_left": number,"rounds": number,"state": string
            }[]
                           },
"invite_fixture_worker":
{ Args: { "p_request_id": string,"p_valid_minutes": number,"p_worker_id": string }; Returns: string
                           },
"issue_fixture_quote":
{ Args: { "p_amount_minor": number,"p_key": string,"p_request_id": string,"p_scope": string,"p_valid_minutes": number }; Returns: string
                           },
"job_arrival":
{ Args: { "p_action": string,"p_job": string,"p_visit"?: string }; Returns: Json
                           },
"job_change_outcome":
{ Args: { "p_change_id"?: string,"p_operation_key"?: string }; Returns: Json
                           },
"job_worker_cards":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"job_id": string,"listed": boolean,"profile_id": string,"request_id": string,"review_rating": number,"saved": boolean
            }[]
                           },
"kael_account_model_attempt":
{ Args: { "p_action": string,"p_actor": string,"p_attempt": string,"p_input"?: number,"p_input_bound"?: number,"p_max_output"?: number,"p_model"?: string,"p_output"?: number,"p_purpose"?: string,"p_run_id": string,"p_served_model"?: string }; Returns: string
                           },
"kael_account_search":
{ Args: { "p_action": string,"p_actor": string,"p_evidence"?: Json,"p_outcome"?: string,"p_provider_request_id"?: string,"p_run_id": string }; Returns: boolean
                           },
"kael_actor_capabilities":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"kael_claim_provider_probe":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"kael_complete_approval":
{ Args: { "p_actor": string,"p_approval_id": string,"p_outcome": string,"p_result": Json,"p_run_id": string }; Returns: Json
                           },
"kael_conclude_effect":
{ Args: { "p_actor": string,"p_approval_id": string,"p_run_id": string }; Returns: Json
                           },
"kael_consume_approval":
{ Args: { "p_actor": string,"p_allowed_tools": (string)[],"p_approval_id": string,"p_fingerprint": string,"p_intent"?: string,"p_run_id": string }; Returns: Json
                           },
"kael_context_summary":
{ Args: { "p_before_seq": number,"p_conversation_id": string,"p_mode": string }; Returns: Json
                           },
"kael_context_tasks":
{ Args: { "p_conversation_id": string,"p_mode": string }; Returns: Json
                           },
"kael_conversation_state":
{ Args: { "p_mode": string }; Returns: Json
                           },
"kael_delete_conversation":
{ Args: { "p_conversation_id": string }; Returns: Json
                           },
"kael_durable_claim":
{ Args: { "p_actor": string,"p_holder": string,"p_lease_seconds": number,"p_run_id": string }; Returns: Json
                           },
"kael_durable_claim_next":
{ Args: { "p_holder": string,"p_lease_seconds": number,"p_limit": number }; Returns: Json
                           },
"kael_durable_erasure_pending":
{ Args: { "p_user": string }; Returns: number
                           },
"kael_durable_expire":
{ Args: { "p_max_age": string }; Returns: number
                           },
"kael_durable_heartbeat":
{ Args: { "p_actor": string,"p_epoch": number,"p_holder": string,"p_lease_seconds": number,"p_run_id": string }; Returns: boolean
                           },
"kael_durable_known":
{ Args: { "p_run_ids": (string)[] }; Returns: Json
                           },
"kael_durable_mark_purged":
{ Args: { "p_run_id": string }; Returns: boolean
                           },
"kael_durable_purge_queue":
{ Args: { "p_limit": number }; Returns: Json
                           },
"kael_durable_release":
{ Args: { "p_actor": string,"p_epoch": number,"p_holder": string,"p_run_id": string }; Returns: boolean
                           },
"kael_durable_start_media_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_holder": string,"p_lease_seconds": number,"p_media_id": string,"p_mode": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_durable_start_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_holder": string,"p_lease_seconds": number,"p_mode": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_edge_start_account_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_holder": string,"p_mode": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_edge_start_leased_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_holder": string,"p_mode": string,"p_pilot": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_edge_start_media_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_media_id": string,"p_mode": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_edge_start_photos_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_holder": string,"p_media_ids": (string)[],"p_pilot": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_evidence_quote_ready":
{ Args: { "p_quote_id": string,"p_version": number }; Returns: boolean
                           },
"kael_finish_run":
{ Args: { "p_actor": string,"p_complete": boolean,"p_error": string,"p_input_tokens": number,"p_model": string,"p_output_tokens": number,"p_provider": string,"p_run_id": string,"p_status": string,"p_steps": number,"p_text": string }; Returns: boolean
                           },
"kael_issue_evidence_quote":
{ Args: { "p_actor": string,"p_amount_minor": number,"p_counter_offer"?: Json,"p_request_id": string,"p_research_run_id": string,"p_run_id": string,"p_scope": string,"p_task_id": string,"p_task_version": number }; Returns: Json
                           },
"kael_knowledge_search":
{ Args: { "p_limit"?: number,"p_query": string,"p_source_id"?: string,"p_strategy"?: string }; Returns: Json
                           },
"kael_list_conversations":
{ Args: { "p_archived"?: boolean,"p_before"?: string,"p_limit"?: number,"p_mode": string,"p_search"?: string }; Returns: Json
                           },
"kael_manage_memory":
{ Args: { "p_action": string,"p_mode": string,"p_preference"?: string,"p_previous"?: string,"p_value"?: string }; Returns: boolean
                           },
"kael_media_cleanup_done":
{ Args: { "p_id": string }; Returns: boolean
                           },
"kael_media_cleanup_queue":
{ Args: { "p_limit": number }; Returns: {
              "id": string,"path": string
            }[]
                           },
"kael_media_discard":
{ Args: { "p_id": string }; Returns: boolean
                           },
"kael_media_for_history":
{ Args: { "p_actor": string,"p_message_ids": (string)[],"p_run_id": string }; Returns: Json
                           },
"kael_media_for_run":
{ Args: { "p_actor": string,"p_media_id": string,"p_run_id": string }; Returns: Json
                           },
"kael_media_reserve":
{ Args: { "p_actor": string,"p_byte_size": number,"p_content_hash": string,"p_conversation_id": string,"p_mode": string,"p_request_id": string }; Returns: Json
                           },
"kael_media_uploaded":
{ Args: { "p_actor": string,"p_id": string }; Returns: boolean
                           },
"kael_memory_open":
{ Args: { "p_actor": string,"p_run_id": string }; Returns: Json
                           },
"kael_memory_search":
{ Args: { "p_actor": string,"p_embedding"?: string,"p_model": string,"p_query": string,"p_release": number,"p_run_id": string }; Returns: Json
                           },
"kael_native_model_attempt":
{ Args: { "p_action": string,"p_actor": string,"p_attempt": string,"p_input"?: number,"p_max_output"?: number,"p_model"?: string,"p_output"?: number,"p_pilot": string,"p_purpose"?: string,"p_run_id": string,"p_served_model"?: string,"p_vision"?: boolean }; Returns: boolean
                           },
"kael_open_conversation":
{ Args: { "p_conversation_id": string,"p_mode": string }; Returns: Json
                           },
"kael_photo_reserve":
{ Args: { "p_actor": string,"p_byte_size": number,"p_content_hash": string,"p_conversation_id": string,"p_request_id": string }; Returns: Json
                           },
"kael_pilot_charge":
{ Args: { "p_action": string,"p_actor": string,"p_cached": number,"p_call": string,"p_input": number,"p_model": string,"p_output": number,"p_pilot": string,"p_run": string,"p_thinking": boolean }; Returns: Json
                           },
"kael_pilot_search":
{ Args: { "p_action": string,"p_actor": string,"p_evidence"?: Json,"p_outcome"?: string,"p_pilot": string,"p_provider_request_id"?: string,"p_run_id": string }; Returns: boolean
                           },
"kael_pilot_status":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"kael_pricing_recovery":
{ Args: { "p_action": string,"p_actor": string,"p_expected_version": number,"p_run_id": string,"p_task_id": string }; Returns: Json
                           },
"kael_prior_market_research":
{ Args: { "p_actor": string,"p_case": string,"p_run_id": string,"p_units": number }; Returns: Json
                           },
"kael_read_context":
{ Args: { "p_kind": string,"p_resource_id": string }; Returns: Json
                           },
"kael_record_tool":
{ Args: { "p_actor": string,"p_call_id": string,"p_error": string,"p_fingerprint": string,"p_outcome": string,"p_run_id": string,"p_side_effect": string,"p_task_id": string,"p_tool": string }; Returns: boolean
                           },
"kael_reject_approval":
{ Args: { "p_actor": string,"p_approval_id": string,"p_fingerprint": string,"p_run_id": string }; Returns: Json
                           },
"kael_rename_conversation":
{ Args: { "p_conversation_id": string,"p_title": string }; Returns: Json
                           },
"kael_request_approval":
{ Args: { "p_actor": string,"p_args": Json,"p_details": Json,"p_expected_version": number,"p_fingerprint": string,"p_run_id": string,"p_summary": string,"p_task_id": string,"p_tool": string,"p_ttl_seconds": number }; Returns: Json
                           },
"kael_runtime_ready":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"kael_save_task":
{ Args: { "p_actor": string,"p_artifact": Json,"p_conversation_id": string,"p_event": string,"p_expected_version": number,"p_kind": string,"p_run_id": string,"p_status": string,"p_summary": string,"p_task_id": string,"p_title": string }; Returns: Json
                           },
"kael_set_conversation_archived":
{ Args: { "p_archived": boolean,"p_conversation_id": string }; Returns: Json
                           },
"kael_set_conversation_pinned":
{ Args: { "p_conversation_id": string,"p_pinned": boolean }; Returns: Json
                           },
"kael_start_run":
{ Args: { "p_actor": string,"p_conversation_id": string,"p_mode": string,"p_request_id": string,"p_user_text": string }; Returns: Json
                           },
"kael_technical_search":
{ Args: { "p_action": string,"p_actor": string,"p_outcome"?: string,"p_pilot"?: string,"p_provider_request_id"?: string,"p_round": number,"p_run_id": string }; Returns: boolean
                           },
"kael_vision_authorize":
{ Args: { "p_actor": string,"p_media_id": string,"p_payload_hash"?: string,"p_run_id": string }; Returns: Json
                           },
"kael_vision_authorize_photos":
{ Args: { "p_actor": string,"p_media_ids": (string)[],"p_payload_hash"?: string,"p_run_id": string }; Returns: Json
                           },
"kael_vision_canary_reserve":
{ Args: { "p_epoch": number,"p_mac": string,"p_nonce": string,"p_payload_hash": string,"p_session": string }; Returns: boolean
                           },
"kael_vision_close_photos":
{ Args: { "p_actor": string,"p_payload_hash": string,"p_run_id": string }; Returns: boolean
                           },
"kael_write_market_quote":
{ Args: { "p_actor": string,"p_amount_minor": number,"p_request_id": string,"p_research_run_id": string,"p_run_id": string,"p_scope": string,"p_task_id": string,"p_task_version": number }; Returns: Json
                           },
"mark_notifications_read":
{ Args: { "p_ids": (string)[] }; Returns: number
                           },
"my_conduct":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"my_service_cases":
{ Args: Record<PropertyKey, never>; Returns: {
              "case_id": string,"job_id": string,"kind": string,"opened_at": string,"outcome": string,"reason": string,"request_id": string,"resolved_at": string,"status": string
            }[]
                           },
"my_work_areas":
{ Args: Record<PropertyKey, never>; Returns: {
              "area_codes": (string)[],"located_at": string
            }[]
                           },
"my_worker_payout_account":
{ Args: Record<PropertyKey, never>; Returns: {
              "account_holder": string,"account_number": string,"bank_code": string,"bank_name": string,"qr_path": string,"status": string,"updated_at": string
            }[]
                           },
"my_worker_profile":
{ Args: Record<PropertyKey, never>; Returns: {
              "about": string,"accepting_jobs": boolean,"area": string,"certificates": Json,"completed_jobs": number,"display_name": string,"documents": Json,"experience_years": number,"listed": boolean,"missing_items": (string)[],"profile_id": string,"radius_km": number,"rating_average": number,"review_count": number,"reviews": Json,"service_ids": (string)[],"skills": (string)[],"strengths": Json,"trade": string
            }[]
                           },
"my_worker_qualification":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"open_service_aftercare":
{ Args: { "p_job_id": string,"p_key": string,"p_reason": string }; Returns: string
                           },
"operator_access":
{ Args: Record<PropertyKey, never>; Returns: {
              "expires_at": string,"open_cases": number
            }[]
                           },
"operator_case_audit":
{ Args: { "p_case_id": string }; Returns: {
              "actor_id": string,"created_at": string,"detail": Json,"event": string
            }[]
                           },
"operator_claim_service_case":
{ Args: { "p_case_id": string,"p_key": string }; Returns: Json
                           },
"operator_clear_safety_stop":
{ Args: { "p_job_id": string,"p_key": string,"p_note": string }; Returns: Json
                           },
"operator_escalate_service_case":
{ Args: { "p_case_id": string,"p_key": string,"p_note": string }; Returns: Json
                           },
"operator_escalation_queue":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"description": string,"escalation_id": string,"job_id": string,"job_stage": string,"kind": string,"location": string,"note": string,"request_id": string,"review_expires_at": string,"review_state": string,"reviewed_at": string,"status": string,"takeover_count": number,"worker_name": string
            }[]
                           },
"operator_finance_exceptions":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"created_at": string,"intent_id": string,"kind": string,"status": string,"subject_id": string
            }[]
                           },
"operator_open_service_cases":
{ Args: Record<PropertyKey, never>; Returns: {
              "case_id": string,"claim_expires_at": string,"claimed_by_me": boolean,"claimed_by_other": boolean,"escalated_at": string,"job_id": string,"job_stage": string,"kind": string,"opened_at": string,"reason": string
            }[]
                           },
"operator_payable_settlements":
{ Args: Record<PropertyKey, never>; Returns: {
              "agreed_minor": number,"clawback_minor": number,"closed_at": string,"eligible_at": string,"hold_elapsed": boolean,"job_id": string,"open_case": boolean,"payout_enabled": boolean,"settlement_id": string
            }[]
                           },
"operator_pending_worker_payouts":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"created_at": string,"fee_minor": number,"gross_minor": number,"job_id": string,"payout_id": string,"requested_by_me": boolean,"settlement_id": string,"status": string
            }[]
                           },
"operator_release_service_case":
{ Args: { "p_case_id": string }; Returns: boolean
                           },
"operator_request_service_refund":
{ Args: { "p_amount_minor": number,"p_intent_id": string,"p_key": string,"p_note": string }; Returns: Json
                           },
"operator_request_worker_payout":
{ Args: { "p_key": string,"p_note": string,"p_settlement_id": string }; Returns: Json
                           },
"operator_resolve_service_case":
{ Args: { "p_adjustment_minor"?: number,"p_case_id": string,"p_key": string,"p_note": string,"p_outcome": string,"p_refund_minor"?: number,"p_worker_fault"?: boolean }; Returns: Json
                           },
"operator_terminate_safety_stop":
{ Args: { "p_job_id": string,"p_key": string,"p_note": string }; Returns: Json
                           },
"pause_service_job":
{ Args: { "p_category": string,"p_job_id": string,"p_version": number }; Returns: number
                           },
"prepare_request_place":
{ Args: { "p_area_code": string,"p_latitude"?: number,"p_longitude"?: number,"p_submission_key": string }; Returns: boolean
                           },
"prepare_service_deposit":
{ Args: { "p_hold_id": string }; Returns: Json
                           },
"process_account_deletions":
{ Args: { "p_grace": string }; Returns: number
                           },
"propose_itemized_scope":
{ Args: { "p_job_id": string,"p_key": string,"p_labour": number,"p_materials": Json,"p_rationale": string,"p_scope": string,"p_version": number }; Returns: string
                           },
"propose_service_scope":
{ Args: { "p_amount": number,"p_job_id": string,"p_key": string,"p_rationale": string,"p_scope": string,"p_version": number }; Returns: string
                           },
"purge_expired_data":
{ Args: { "p_kael_messages_older_than": string,"p_read_notifications_older_than": string }; Returns: Json
                           },
"reconcile_deposit_intent":
{ Args: { "p_intent_id": string }; Returns: Json
                           },
"reconcile_job_settlement":
{ Args: { "p_job_id": string }; Returns: Json
                           },
"record_payment_evidence":
{ Args: { "p_amount_minor": number,"p_contract_id": string,"p_currency": string,"p_event_id": string,"p_kind": string,"p_merchant_id": string,"p_occurred_at": string,"p_payload_hash": string,"p_provider": string,"p_purpose": string,"p_reference": string,"p_sandbox": boolean }; Returns: Json
                           },
"record_service_refund_outcome":
{ Args: { "p_event_id": string,"p_outcome": string,"p_payload_hash": string,"p_provider": string,"p_provider_ref": string,"p_refund_id": string }; Returns: Json
                           },
"record_worker_payout_outcome":
{ Args: { "p_event_id": string,"p_outcome": string,"p_payload_hash": string,"p_payout_id": string,"p_provider": string,"p_provider_ref": string }; Returns: Json
                           },
"redispatch_service_request":
{ Args: { "p_expected_round"?: number,"p_request_id": string }; Returns: number
                           },
"register_push_token":
{ Args: { "p_platform": string,"p_token": string }; Returns: string
                           },
"reject_service_quote":
{ Args: { "p_quote_id": string,"p_version": number }; Returns: string
                           },
"release_booking_hold":
{ Args: { "p_hold_id": string }; Returns: boolean
                           },
"release_booking_invitation_hold":
{ Args: { "p_invitation_id": string }; Returns: boolean
                           },
"release_service_job":
{ Args: { "p_job_id": string,"p_key": string,"p_note"?: string,"p_reason": string,"p_version": number }; Returns: Json
                           },
"remove_worker_certificate":
{ Args: { "p_id": string }; Returns: string
                           },
"remove_worker_document":
{ Args: { "p_id": string }; Returns: string
                           },
"remove_worker_payout_account":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"report_service_job":
{ Args: { "p_details": string,"p_job_id": string,"p_key": string,"p_kind": string,"p_version": number }; Returns: string
                           },
"request_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"request_job_change":
{ Args: { "p_expected_version"?: number,"p_job_id": string,"p_kind": string,"p_operation_key"?: string,"p_proposed_for": string,"p_reason": string }; Returns: string
                           },
"request_service_reassignment":
{ Args: { "p_key": string,"p_note"?: string,"p_request_id": string }; Returns: Json
                           },
"request_service_resume":
{ Args: { "p_job_id": string,"p_version": number }; Returns: number
                           },
"resolve_service_escalation":
{ Args: { "p_escalation_id": string,"p_key": string,"p_note": string,"p_resolution": string }; Returns: Json
                           },
"retry_service_dispatch":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"review_job_worker":
{ Args: { "p_body": string,"p_job_id": string,"p_rating": number,"p_tags": (string)[] }; Returns: string
                           },
"review_reactions":
{ Args: { "p_review_ids": (string)[] }; Returns: {
              "reacted": boolean,"reaction": string,"review_id": string,"total": number
            }[]
                           },
"review_service_escalation":
{ Args: { "p_escalation_id": string,"p_key": string }; Returns: Json
                           },
"save_customer_profile":
{ Args: { "p_address": string,"p_bio"?: string,"p_contact_phone"?: string,"p_display_name": string,"p_email": string }; Returns: string
                           },
"save_customer_settings":
{ Args: { "p_messages": boolean,"p_promotions": boolean,"p_push": boolean,"p_quotes": boolean,"p_reduce_motion": boolean }; Returns: string
                           },
"save_work_areas":
{ Args: { "p_area_codes": (string)[] }; Returns: (string)[]
                           },
"save_work_location":
{ Args: { "p_latitude": number,"p_longitude": number }; Returns: string
                           },
"save_worker":
{ Args: { "p_profile_id": string }; Returns: string
                           },
"save_worker_coverage":
{ Args: { "p_radius_km": number,"p_service_ids": (string)[] }; Returns: string
                           },
"save_worker_profile":
{ Args: { "p_about": string,"p_area": string,"p_display_name": string,"p_experience_years": number,"p_skills": (string)[],"p_trade": string }; Returns: string
                           },
"saved_workers":
{ Args: Record<PropertyKey, never>; Returns: {
              "area": string,"basis": string,"completed_jobs": number,"display_name": string,"experience_years": number,"profile_id": string,"rating_average": number,"review_count": number,"reviews": Json,"saved_at": string,"service_areas": (string)[],"skills": (string)[],"strengths": Json,"trade": string
            }[]
                           },
"service_deposit_terms":
{ Args: { "p_intent_id": string }; Returns: Json
                           },
"service_job_terms":
{ Args: { "p_jobs": (string)[] }; Returns: {
              "auto_accepted": boolean,"job_id": string,"review_due_at": string,"revision_used": boolean,"warranty_until": string
            }[]
                           },
"set_consent":
{ Args: { "p_granted": boolean,"p_purpose": string,"p_version": string }; Returns: string
                           },
"set_customer_avatar":
{ Args: { "p_has_avatar": boolean }; Returns: string
                           },
"set_kael_autonomy":
{ Args: { "p_mode": string,"p_role": string }; Returns: string
                           },
"set_kael_feedback":
{ Args: { "p_message_id": string,"p_rating": string,"p_reason": string,"p_run_id": string }; Returns: string
                           },
"set_request_pinned":
{ Args: { "p_pinned": boolean,"p_request_id": string }; Returns: boolean
                           },
"set_request_preferred_visit":
{ Args: { "p_at": string,"p_request_id": string }; Returns: string
                           },
"set_request_service":
{ Args: { "p_request_id": string,"p_service_id": string }; Returns: string
                           },
"set_worker_accepting":
{ Args: { "p_accepting": boolean }; Returns: boolean
                           },
"set_worker_payout_account":
{ Args: { "p_account_holder": string,"p_account_number": string,"p_bank_code": string,"p_bank_name": string,"p_qr_path": string }; Returns: string
                           },
"sign_job_completion":
{ Args: { "p_job_id": string,"p_strokes": Json }; Returns: Json
                           },
"submit_service_request":
{ Args: { "p_description": string,"p_location"?: string,"p_service_id"?: string,"p_submission_key": string }; Returns: string
                           },
"submit_service_work":
{ Args: { "p_evidence": string,"p_job_id": string,"p_key": string,"p_version": number }; Returns: string
                           },
"submit_support_request":
{ Args: { "p_body": string,"p_subject": string,"p_submission_key": string }; Returns: string
                           },
"submit_worker_qualification":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"toggle_review_reaction":
{ Args: { "p_reaction": string,"p_review_id": string }; Returns: boolean
                           },
"unregister_push_token":
{ Args: { "p_token": string }; Returns: boolean
                           },
"unsave_worker":
{ Args: { "p_profile_id": string }; Returns: string
                           },
"worker_booking_holds":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"currency": string,"expires_at": string,"id": string,"invitation_id": string,"quote_id": string,"quote_version": number,"request_id": string,"scope": string
            }[]
                           },
"worker_booking_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"currency": string,"hold_expires_at": string,"hold_id": string,"hold_state": string,"invitation_id": string,"phase": string,"quote_id": string,"quote_version": number,"request_id": string,"updated_at": string
            }[]
                           },
"worker_corrections":
{ Args: Record<PropertyKey, never>; Returns: {
              "job_id": string,"note": string,"submitted_from_version": number
            }[]
                           },
"worker_decide_quote_scope":
{ Args: { "p_agreed": boolean,"p_quote_id": string,"p_version": number }; Returns: Json
                           },
"worker_earnings":
{ Args: Record<PropertyKey, never>; Returns: {
              "accepted_at": string,"amount_minor": number,"completed_on": string,"currency": string,"job_id": string,"title": string
            }[]
                           },
"worker_job_cards":
{ Args: Record<PropertyKey, never>; Returns: {
              "customer_label": string,"description": string,"kind": string,"location": string,"photo_count": number,"photo_note": string,"photos": (string)[],"preferred_visit_at": string,"ref_id": string,"service_id": string,"title": string,"updated_at": string
            }[]
                           },
"worker_jobs":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"currency": string,"job_id": string,"scope": string,"stage": string,"version": number
            }[]
                           },
"worker_jobs_with_references":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"currency": string,"job_id": string,"order_reference": string,"scope": string,"stage": string,"version": number
            }[]
                           },
"worker_offers":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_minor": number,"basis": string,"currency": string,"expires_at": string,"invitation_id": string,"quote_id": string,"quote_version": number,"scope": string
            }[]
                           },
"worker_pauses":
{ Args: Record<PropertyKey, never>; Returns: {
              "category": string,"created_at": string,"job_id": string,"paused_from_version": number,"prior_stage": string,"resume_requested": boolean,"safety_cleared": boolean
            }[]
                           },
"worker_scope_proposals":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"worker_settlement_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "agreed_minor": number,"closed_at": string,"created_at": string,"currency": string,"customer_settled": boolean,"job_id": string,"payout_amount_minor": number,"payout_enabled": boolean,"payout_fee_minor": number,"payout_status": string,"request_id": string,"status": string
            }[]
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
  "public": {
          Enums: {

          }
        }
} as const

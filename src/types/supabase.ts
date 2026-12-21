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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          case_id: string | null
          created_at: string
          event_type: string
          id: string
          metadata: Json | null
          result: string | null
          session_ref: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          case_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json | null
          result?: string | null
          session_ref?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          case_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json | null
          result?: string | null
          session_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      blockchain_audit_anchors: {
        Row: {
          anchor_status: string
          anchored_at: string
          block_hash: string
          block_sequence: number
          canonical_manifest: NonNullable<Json>
          case_id: string
          created_at: string
          document_hash: string
          document_id: string | null
          id: string
          ledger_type: string
          manifest_hash: string
          manifest_version: string
          models_provenance_hash: string
          officer_signature: string
          parent_block_hash: string
          processing_run_id: string
          signer_public_key: string
          transaction_id: string
          verdict_hash: string
        }
        ComputedFields: never
        Insert: {
          anchor_status?: string
          anchored_at?: string
          block_hash: string
          block_sequence: number
          canonical_manifest: NonNullable<Json>
          case_id: string
          created_at?: string
          document_hash: string
          document_id?: string | null
          id?: string
          ledger_type?: string
          manifest_hash: string
          manifest_version?: string
          models_provenance_hash: string
          officer_signature: string
          parent_block_hash: string
          processing_run_id: string
          signer_public_key: string
          transaction_id: string
          verdict_hash: string
        }
        Update: {
          anchor_status?: string
          anchored_at?: string
          block_hash?: string
          block_sequence?: number
          canonical_manifest?: NonNullable<Json>
          case_id?: string
          created_at?: string
          document_hash?: string
          document_id?: string | null
          id?: string
          ledger_type?: string
          manifest_hash?: string
          manifest_version?: string
          models_provenance_hash?: string
          officer_signature?: string
          parent_block_hash?: string
          processing_run_id?: string
          signer_public_key?: string
          transaction_id?: string
          verdict_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "blockchain_audit_anchors_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blockchain_audit_anchors_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      cases: {
        Row: {
          ai_risk_score: number | null
          assigned_to: string | null
          case_code: string
          country_code: string | null
          created_at: string
          created_by: string
          decision_timestamp: string | null
          document_type: string
          id: string
          is_demo: boolean
          notes: string | null
          officer_decision: string | null
          override_reason: string | null
          priority: string
          processing_time_ms: number | null
          retention_expires_at: string | null
          review_status: string
          risk_level: string | null
          risk_score: number | null
          status: string
          storage_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_risk_score?: number | null
          assigned_to?: string | null
          case_code: string
          country_code?: string | null
          created_at?: string
          created_by: string
          decision_timestamp?: string | null
          document_type?: string
          id?: string
          is_demo?: boolean
          notes?: string | null
          officer_decision?: string | null
          override_reason?: string | null
          priority?: string
          processing_time_ms?: number | null
          retention_expires_at?: string | null
          review_status?: string
          risk_level?: string | null
          risk_score?: number | null
          status?: string
          storage_url?: string | null
          updated_at?: string
        }
        Update: {
          ai_risk_score?: number | null
          assigned_to?: string | null
          case_code?: string
          country_code?: string | null
          created_at?: string
          created_by?: string
          decision_timestamp?: string | null
          document_type?: string
          id?: string
          is_demo?: boolean
          notes?: string | null
          officer_decision?: string | null
          override_reason?: string | null
          priority?: string
          processing_time_ms?: number | null
          retention_expires_at?: string | null
          review_status?: string
          risk_level?: string | null
          risk_score?: number | null
          status?: string
          storage_url?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cases_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      document_images: {
        Row: {
          created_at: string
          document_id: string
          id: string
          image_hash: string | null
          kind: string
          metadata: Json | null
          storage_bucket: string | null
          storage_key: string | null
          storage_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          id?: string
          image_hash?: string | null
          kind: string
          metadata?: Json | null
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Update: {
          created_at?: string
          document_id?: string
          id?: string
          image_hash?: string | null
          kind?: string
          metadata?: Json | null
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_images_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          case_id: string
          country_code: string | null
          created_at: string
          document_hash: string | null
          document_type: string
          file_size_bytes: number | null
          id: string
          image_height: number | null
          image_quality_score: number | null
          image_width: number | null
          mime_type: string | null
          processing_run_id: string | null
          processing_status: string
          retention_expiry: string | null
          storage_bucket: string | null
          storage_key: string | null
          storage_url: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          country_code?: string | null
          created_at?: string
          document_hash?: string | null
          document_type?: string
          file_size_bytes?: number | null
          id?: string
          image_height?: number | null
          image_quality_score?: number | null
          image_width?: number | null
          mime_type?: string | null
          processing_run_id?: string | null
          processing_status?: string
          retention_expiry?: string | null
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Update: {
          case_id?: string
          country_code?: string | null
          created_at?: string
          document_hash?: string | null
          document_type?: string
          file_size_bytes?: number | null
          id?: string
          image_height?: number | null
          image_quality_score?: number | null
          image_width?: number | null
          mime_type?: string | null
          processing_run_id?: string | null
          processing_status?: string
          retention_expiry?: string | null
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      face_embeddings_metadata: {
        Row: {
          created_at: string
          dimension: number | null
          face_result_id: string
          id: string
          model_name: string
          stored: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dimension?: number | null
          face_result_id: string
          id?: string
          model_name: string
          stored?: boolean
        }
        Update: {
          created_at?: string
          dimension?: number | null
          face_result_id?: string
          id?: string
          model_name?: string
          stored?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "face_embeddings_metadata_face_result_id_fkey"
            columns: ["face_result_id"]
            isOneToOne: false
            referencedRelation: "face_results"
            referencedColumns: ["id"]
          },
        ]
      }
      face_results: {
        Row: {
          blur_score: number | null
          bounding_box: Json | null
          created_at: string
          detected: boolean
          document_id: string
          id: string
          pose_pitch: number | null
          pose_yaw: number | null
          quality: number | null
          result_label: string | null
          similarity: number | null
        }
        ComputedFields: never
        Insert: {
          blur_score?: number | null
          bounding_box?: Json | null
          created_at?: string
          detected?: boolean
          document_id: string
          id?: string
          pose_pitch?: number | null
          pose_yaw?: number | null
          quality?: number | null
          result_label?: string | null
          similarity?: number | null
        }
        Update: {
          blur_score?: number | null
          bounding_box?: Json | null
          created_at?: string
          detected?: boolean
          document_id?: string
          id?: string
          pose_pitch?: number | null
          pose_yaw?: number | null
          quality?: number | null
          result_label?: string | null
          similarity?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "face_results_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      findings: {
        Row: {
          case_id: string
          confidence: number | null
          created_at: string
          evidence: string | null
          id: string
          location: string | null
          model_name: string | null
          recommendation: string | null
          severity: string
          title: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          confidence?: number | null
          created_at?: string
          evidence?: string | null
          id?: string
          location?: string | null
          model_name?: string | null
          recommendation?: string | null
          severity: string
          title: string
        }
        Update: {
          case_id?: string
          confidence?: number | null
          created_at?: string
          evidence?: string | null
          id?: string
          location?: string | null
          model_name?: string | null
          recommendation?: string | null
          severity?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "findings_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      member_access_requests: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          badge_id: string | null
          created_at: string
          device_info: string | null
          display_name: string
          email: string
          id: string
          ip_address: string | null
          process_id: string
          rejection_reason: string | null
          requested_role: string
          station: string | null
          status: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          badge_id?: string | null
          created_at?: string
          device_info?: string | null
          display_name: string
          email: string
          id?: string
          ip_address?: string | null
          process_id: string
          rejection_reason?: string | null
          requested_role?: string
          station?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          badge_id?: string | null
          created_at?: string
          device_info?: string | null
          display_name?: string
          email?: string
          id?: string
          ip_address?: string | null
          process_id?: string
          rejection_reason?: string | null
          requested_role?: string
          station?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      model_metrics: {
        Row: {
          id: string
          metric_name: string
          metric_value: number | null
          model_version_id: string
          notes: string | null
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          metric_name: string
          metric_value?: number | null
          model_version_id: string
          notes?: string | null
          recorded_at?: string
        }
        Update: {
          id?: string
          metric_name?: string
          metric_value?: number | null
          model_version_id?: string
          notes?: string | null
          recorded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "model_metrics_model_version_id_fkey"
            columns: ["model_version_id"]
            isOneToOne: false
            referencedRelation: "model_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      model_versions: {
        Row: {
          dataset: string | null
          display_name: string
          f1: number | null
          id: string
          key: string
          last_evaluated_at: string | null
          latency_ms: number | null
          notes: string
          precision: number | null
          recall: number | null
          roc_auc: number | null
          status: string
          version: string
          weights_hash: string | null
        }
        ComputedFields: never
        Insert: {
          dataset?: string | null
          display_name: string
          f1?: number | null
          id?: string
          key: string
          last_evaluated_at?: string | null
          latency_ms?: number | null
          notes?: string
          precision?: number | null
          recall?: number | null
          roc_auc?: number | null
          status?: string
          version: string
          weights_hash?: string | null
        }
        Update: {
          dataset?: string | null
          display_name?: string
          f1?: number | null
          id?: string
          key?: string
          last_evaluated_at?: string | null
          latency_ms?: number | null
          notes?: string
          precision?: number | null
          recall?: number | null
          roc_auc?: number | null
          status?: string
          version?: string
          weights_hash?: string | null
        }
        Relationships: []
      }
      mrz_results: {
        Row: {
          check_digits_valid: boolean | null
          composite_valid: boolean | null
          created_at: string
          date_of_birth: string | null
          document_id: string
          document_number: string | null
          expiry_date: string | null
          format: string | null
          id: string
          nationality: string | null
          present: boolean
          raw_lines: string | null
          sex: string | null
        }
        ComputedFields: never
        Insert: {
          check_digits_valid?: boolean | null
          composite_valid?: boolean | null
          created_at?: string
          date_of_birth?: string | null
          document_id: string
          document_number?: string | null
          expiry_date?: string | null
          format?: string | null
          id?: string
          nationality?: string | null
          present?: boolean
          raw_lines?: string | null
          sex?: string | null
        }
        Update: {
          check_digits_valid?: boolean | null
          composite_valid?: boolean | null
          created_at?: string
          date_of_birth?: string | null
          document_id?: string
          document_number?: string | null
          expiry_date?: string | null
          format?: string | null
          id?: string
          nationality?: string | null
          present?: boolean
          raw_lines?: string | null
          sex?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mrz_results_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string
          case_id: string | null
          created_at: string
          id: string
          kind: string
          read_at: string | null
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          case_id?: string | null
          created_at?: string
          id?: string
          kind: string
          read_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string
          case_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          read_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      ocr_fields: {
        Row: {
          bounding_box: Json | null
          confidence: number | null
          field_name: string
          field_value: string | null
          id: string
          ocr_result_id: string
          source: string
          validation_status: string
        }
        ComputedFields: never
        Insert: {
          bounding_box?: Json | null
          confidence?: number | null
          field_name: string
          field_value?: string | null
          id?: string
          ocr_result_id: string
          source?: string
          validation_status?: string
        }
        Update: {
          bounding_box?: Json | null
          confidence?: number | null
          field_name?: string
          field_value?: string | null
          id?: string
          ocr_result_id?: string
          source?: string
          validation_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "ocr_fields_ocr_result_id_fkey"
            columns: ["ocr_result_id"]
            isOneToOne: false
            referencedRelation: "ocr_results"
            referencedColumns: ["id"]
          },
        ]
      }
      ocr_results: {
        Row: {
          created_at: string
          document_id: string
          id: string
          overall_confidence: number | null
          provider: string
          raw_text: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          id?: string
          overall_confidence?: number | null
          provider: string
          raw_text?: string | null
        }
        Update: {
          created_at?: string
          document_id?: string
          id?: string
          overall_confidence?: number | null
          provider?: string
          raw_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ocr_results_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          badge_id: string | null
          created_at: string
          display_name: string | null
          id: string
          locale: string
          process_id: string | null
          station: string | null
          status: string
          team: string | null
          theme: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          badge_id?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          locale?: string
          process_id?: string | null
          station?: string | null
          status?: string
          team?: string | null
          theme?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          badge_id?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          locale?: string
          process_id?: string | null
          station?: string | null
          status?: string
          team?: string | null
          theme?: string
          updated_at?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          case_id: string
          created_at: string
          format: string
          generated_by: string | null
          id: string
          payload: NonNullable<Json>
          storage_bucket: string | null
          storage_key: string | null
          storage_url: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          format?: string
          generated_by?: string | null
          id?: string
          payload: NonNullable<Json>
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Update: {
          case_id?: string
          created_at?: string
          format?: string
          generated_by?: string | null
          id?: string
          payload?: NonNullable<Json>
          storage_bucket?: string | null
          storage_key?: string | null
          storage_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      risk_factors: {
        Row: {
          code: string
          contribution: number | null
          explanation: string
          id: string
          risk_score_id: string
          weight: number | null
        }
        ComputedFields: never
        Insert: {
          code: string
          contribution?: number | null
          explanation: string
          id?: string
          risk_score_id: string
          weight?: number | null
        }
        Update: {
          code?: string
          contribution?: number | null
          explanation?: string
          id?: string
          risk_score_id?: string
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "risk_factors_risk_score_id_fkey"
            columns: ["risk_score_id"]
            isOneToOne: false
            referencedRelation: "risk_scores"
            referencedColumns: ["id"]
          },
        ]
      }
      risk_scores: {
        Row: {
          case_id: string
          created_at: string
          engine_version: string
          id: string
          level: string
          recommended_action: string
          score: number
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          engine_version: string
          id?: string
          level: string
          recommended_action: string
          score: number
        }
        Update: {
          case_id?: string
          created_at?: string
          engine_version?: string
          id?: string
          level?: string
          recommended_action?: string
          score?: number
        }
        Relationships: [
          {
            foreignKeyName: "risk_scores_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          created_at: string
          description: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      security_events: {
        Row: {
          actor_id: string | null
          created_at: string
          event_type: string
          id: string
          message: string
          metadata: Json | null
          severity: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          message: string
          metadata?: Json | null
          severity?: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          message?: string
          metadata?: Json | null
          severity?: string
        }
        Relationships: []
      }
      settings: {
        Row: {
          id: string
          key: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          id?: string
          key: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
        }
        Update: {
          id?: string
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      system_events: {
        Row: {
          created_at: string
          id: string
          level: string
          message: string
          source: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          level?: string
          message: string
          source: string
        }
        Update: {
          created_at?: string
          id?: string
          level?: string
          message?: string
          source?: string
        }
        Relationships: []
      }
      tampering_regions: {
        Row: {
          bounding_box: Json | null
          evidence: string | null
          id: string
          manipulation_type: string | null
          probability: number | null
          region_label: string | null
          tampering_result_id: string
        }
        ComputedFields: never
        Insert: {
          bounding_box?: Json | null
          evidence?: string | null
          id?: string
          manipulation_type?: string | null
          probability?: number | null
          region_label?: string | null
          tampering_result_id: string
        }
        Update: {
          bounding_box?: Json | null
          evidence?: string | null
          id?: string
          manipulation_type?: string | null
          probability?: number | null
          region_label?: string | null
          tampering_result_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tampering_regions_tampering_result_id_fkey"
            columns: ["tampering_result_id"]
            isOneToOne: false
            referencedRelation: "tampering_results"
            referencedColumns: ["id"]
          },
        ]
      }
      tampering_results: {
        Row: {
          confidence: number | null
          created_at: string
          document_id: string
          id: string
          probability: number | null
          severity: string | null
        }
        ComputedFields: never
        Insert: {
          confidence?: number | null
          created_at?: string
          document_id: string
          id?: string
          probability?: number | null
          severity?: string | null
        }
        Update: {
          confidence?: number | null
          created_at?: string
          document_id?: string
          id?: string
          probability?: number | null
          severity?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tampering_results_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          id: string
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          role_id: string
          user_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          id?: string
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      validation_results: {
        Row: {
          case_id: string
          created_at: string
          details: Json | null
          id: string
          message: string
          rule_code: string
          severity: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          details?: Json | null
          id?: string
          message: string
          rule_code: string
          severity: string
        }
        Update: {
          case_id?: string
          created_at?: string
          details?: Json | null
          id?: string
          message?: string
          rule_code?: string
          severity?: string
        }
        Relationships: [
          {
            foreignKeyName: "validation_results_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_security_policies: {
        Row: {
          block_plaintext_demo_passwords: boolean
          created_at: string
          hibp_client_kanonymity_enabled: boolean
          hibp_edge_verification_enabled: boolean
          hibp_supabase_dashboard_enabled: boolean
          id: string
          min_password_length: number
          policy_key: string
          require_admin_approval: boolean
          require_lowercase: boolean
          require_number: boolean
          require_special_char: boolean
          require_uppercase: boolean
          session_idle_timeout_minutes: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          block_plaintext_demo_passwords?: boolean
          created_at?: string
          hibp_client_kanonymity_enabled?: boolean
          hibp_edge_verification_enabled?: boolean
          hibp_supabase_dashboard_enabled?: boolean
          id?: string
          min_password_length?: number
          policy_key?: string
          require_admin_approval?: boolean
          require_lowercase?: boolean
          require_number?: boolean
          require_special_char?: boolean
          require_uppercase?: boolean
          session_idle_timeout_minutes?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          block_plaintext_demo_passwords?: boolean
          created_at?: string
          hibp_client_kanonymity_enabled?: boolean
          hibp_edge_verification_enabled?: boolean
          hibp_supabase_dashboard_enabled?: boolean
          id?: string
          min_password_length?: number
          policy_key?: string
          require_admin_approval?: boolean
          require_lowercase?: boolean
          require_number?: boolean
          require_special_char?: boolean
          require_uppercase?: boolean
          session_idle_timeout_minutes?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      auth_security_verification_runs: {
        Row: {
          actor_id: string | null
          actor_role: string
          created_at: string
          details: Json
          hibp_breach_count: number | null
          hibp_prefix: string | null
          id: string
          origin_host: string | null
          status: string
          target_email: string | null
          verification_kind: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_role: string
          created_at?: string
          details?: Json
          hibp_breach_count?: number | null
          hibp_prefix?: string | null
          id?: string
          origin_host?: string | null
          status: string
          target_email?: string | null
          verification_kind: string
        }
        Update: {
          actor_id?: string | null
          actor_role?: string
          created_at?: string
          details?: Json
          hibp_breach_count?: number | null
          hibp_prefix?: string | null
          id?: string
          origin_host?: string | null
          status?: string
          target_email?: string | null
          verification_kind?: string
        }
        Relationships: []
      }
      station_credential_registry: {
        Row: {
          approval_status: string
          assigned_role: string
          badge_id: string | null
          can_clear_cases: boolean
          created_at: string
          email: string
          email_confirmed: boolean
          last_cross_browser_verified_at: string | null
          last_hibp_check_at: string | null
          last_hibp_clean: boolean | null
          last_live_login_at: string | null
          station: string | null
          updated_at: string
          user_id: string
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          approval_status?: string
          assigned_role: string
          badge_id?: string | null
          can_clear_cases?: boolean
          created_at?: string
          email: string
          email_confirmed?: boolean
          last_cross_browser_verified_at?: string | null
          last_hibp_check_at?: string | null
          last_hibp_clean?: boolean | null
          last_live_login_at?: string | null
          station?: string | null
          updated_at?: string
          user_id: string
          verified_by?: string | null
        }
        Update: {
          approval_status?: string
          assigned_role?: string
          badge_id?: string | null
          can_clear_cases?: boolean
          created_at?: string
          email?: string
          email_confirmed?: boolean
          last_cross_browser_verified_at?: string | null
          last_hibp_check_at?: string | null
          last_hibp_clean?: boolean | null
          last_live_login_at?: string | null
          station?: string | null
          updated_at?: string
          user_id?: string
          verified_by?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      current_app_role: { Args: Record<PropertyKey, never>; Returns: string }
      get_auth_security_dashboard: { Args: Record<PropertyKey, never>; Returns: Json }
      get_security_posture_summary: { Args: Record<PropertyKey, never>; Returns: Json }
      sync_my_station_login: {
        Args: { p_origin_host?: string | null }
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

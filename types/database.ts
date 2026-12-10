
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
            "agent_events": {
                  Row: {
                    "created_at": string,"id": number,"input": Json | null,"output": Json | null,"run_id": string,"step": string,"summary": string,"trip_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: never,"input"?: Json | null,"output"?: Json | null,"run_id": string,"step": string,"summary": string,"trip_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: never,"input"?: Json | null,"output"?: Json | null,"run_id"?: string,"step"?: string,"summary"?: string,"trip_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_events_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    }
                  ]
                },"alerts": {
                  Row: {
                    "body": string,"created_at": string,"dedupe_key": string,"id": string,"read": boolean,"title": string,"trip_id": string | null,"type": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"dedupe_key": string,"id"?: string,"read"?: boolean,"title": string,"trip_id"?: string | null,"type": string,"user_id": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"dedupe_key"?: string,"id"?: string,"read"?: boolean,"title"?: string,"trip_id"?: string | null,"type"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "alerts_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "alerts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "alerts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"api_usage": {
                  Row: {
                    "calls": number,"day": string,"provider": string
                  }
                  ComputedFields: never
                  Insert: {
                    "calls"?: number,"day": string,"provider": string
                  }
                  Update: {
                    "calls"?: number,"day"?: string,"provider"?: string
                  }
                  Relationships: [
                    
                  ]
                },"app_config": {
                  Row: {
                    "key": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "key": string,"value": NonNullable<Json>
                  }
                  Update: {
                    "key"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"fare_reports": {
                  Row: {
                    "amount": number,"created_at": string,"created_by": string | null,"daypart": string,"daytype": string,"id": string,"provider": string,"route_key": string,"source": string,"travelled_at": string,"trip_id": string | null,"vehicle": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"created_by"?: string | null,"daypart": string,"daytype": string,"id"?: string,"provider": string,"route_key": string,"source": string,"travelled_at": string,"trip_id"?: string | null,"vehicle": string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"created_by"?: string | null,"daypart"?: string,"daytype"?: string,"id"?: string,"provider"?: string,"route_key"?: string,"source"?: string,"travelled_at"?: string,"trip_id"?: string | null,"vehicle"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fare_reports_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fare_reports_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fare_reports_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    }
                  ]
                },"jobs": {
                  Row: {
                    "attempts": number,"created_at": string,"id": number,"idempotency_key": string,"last_error": string | null,"max_attempts": number,"payload": NonNullable<Json>,"run_after": string,"status": string,"type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"id"?: never,"idempotency_key": string,"last_error"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_after"?: string,"status"?: string,"type": string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"id"?: never,"idempotency_key"?: string,"last_error"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"run_after"?: string,"status"?: string,"type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"merge_proposals": {
                  Row: {
                    "created_at": string,"drop_ok": boolean,"drop_trip_id": string,"id": string,"keep_ok": boolean,"keep_trip_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"drop_ok"?: boolean,"drop_trip_id": string,"id"?: string,"keep_ok"?: boolean,"keep_trip_id": string,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"drop_ok"?: boolean,"drop_trip_id"?: string,"id"?: string,"keep_ok"?: boolean,"keep_trip_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "merge_proposals_drop_trip_id_fkey"
      columns: ["drop_trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "merge_proposals_keep_trip_id_fkey"
      columns: ["keep_trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    }
                  ]
                },"mock_travel_status": {
                  Row: {
                    "delay_min": number | null,"status_text": string,"travel_date": string,"travel_no": string,"travel_type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "delay_min"?: number | null,"status_text"?: string,"travel_date": string,"travel_no": string,"travel_type": string,"updated_at"?: string
                  }
                  Update: {
                    "delay_min"?: number | null,"status_text"?: string,"travel_date"?: string,"travel_no"?: string,"travel_type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"places": {
                  Row: {
                    "cluster_key": string,"id": string,"kind": string,"label": string,"lat": number,"lng": number,"radius_m": number
                  }
                  ComputedFields: never
                  Insert: {
                    "cluster_key": string,"id"?: string,"kind": string,"label": string,"lat": number,"lng": number,"radius_m"?: number
                  }
                  Update: {
                    "cluster_key"?: string,"id"?: string,"kind"?: string,"label"?: string,"lat"?: number,"lng"?: number,"radius_m"?: number
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"email": string,"full_name": string,"gender": string,"gender_pref": string,"hide_profile": boolean,"id": string,"phone": string | null,"push_delays": boolean,"push_trips": boolean,"upi_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"email": string,"full_name"?: string,"gender"?: string,"gender_pref"?: string,"hide_profile"?: boolean,"id": string,"phone"?: string | null,"push_delays"?: boolean,"push_trips"?: boolean,"upi_id"?: string | null
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"email"?: string,"full_name"?: string,"gender"?: string,"gender_pref"?: string,"hide_profile"?: boolean,"id"?: string,"phone"?: string | null,"push_delays"?: boolean,"push_trips"?: boolean,"upi_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"push_tokens": {
                  Row: {
                    "created_at": string,"expo_token": string,"id": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expo_token": string,"id"?: never,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"expo_token"?: string,"id"?: never,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_tokens_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "push_tokens_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"route_watches": {
                  Row: {
                    "bags": number,"created_at": string,"date": string,"dest_cluster": string,"flex_minutes": number,"id": string,"origin_cluster": string | null,"origin_lat": number,"origin_lng": number,"seats": number,"time": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bags"?: number,"created_at"?: string,"date": string,"dest_cluster": string,"flex_minutes"?: number,"id"?: string,"origin_cluster"?: string | null,"origin_lat": number,"origin_lng": number,"seats"?: number,"time": string,"user_id": string
                  }
                  Update: {
                    "bags"?: number,"created_at"?: string,"date"?: string,"dest_cluster"?: string,"flex_minutes"?: number,"id"?: string,"origin_cluster"?: string | null,"origin_lat"?: number,"origin_lng"?: number,"seats"?: number,"time"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "route_watches_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "route_watches_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"settlements": {
                  Row: {
                    "amount": number,"id": string,"member_id": string,"status": string,"trip_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"id"?: string,"member_id": string,"status"?: string,"trip_id": string,"updated_at"?: string
                  }
                  Update: {
                    "amount"?: number,"id"?: string,"member_id"?: string,"status"?: string,"trip_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "settlements_member_id_fkey"
      columns: ["member_id"]
isOneToOne: false
      referencedRelation: "trip_members"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "settlements_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    }
                  ]
                },"status_events": {
                  Row: {
                    "delay_min": number | null,"fetched_at": string,"id": number,"provider": string,"raw": Json | null,"status_text": string | null,"travel_date": string,"travel_no": string,"travel_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "delay_min"?: number | null,"fetched_at"?: string,"id"?: never,"provider": string,"raw"?: Json | null,"status_text"?: string | null,"travel_date": string,"travel_no": string,"travel_type": string
                  }
                  Update: {
                    "delay_min"?: number | null,"fetched_at"?: string,"id"?: never,"provider"?: string,"raw"?: Json | null,"status_text"?: string | null,"travel_date"?: string,"travel_no"?: string,"travel_type"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tariffs": {
                  Row: {
                    "base_fare": number | null,"id": string,"included_km": number | null,"package_price": number | null,"per_km": number | null,"provider": string,"route_key": string,"source_note": string | null,"updated_at": string,"vehicle": string
                  }
                  ComputedFields: never
                  Insert: {
                    "base_fare"?: number | null,"id"?: string,"included_km"?: number | null,"package_price"?: number | null,"per_km"?: number | null,"provider": string,"route_key": string,"source_note"?: string | null,"updated_at"?: string,"vehicle": string
                  }
                  Update: {
                    "base_fare"?: number | null,"id"?: string,"included_km"?: number | null,"package_price"?: number | null,"per_km"?: number | null,"provider"?: string,"route_key"?: string,"source_note"?: string | null,"updated_at"?: string,"vehicle"?: string
                  }
                  Relationships: [
                    
                  ]
                },"trip_members": {
                  Row: {
                    "bags": number,"created_at": string,"id": string,"latest_delay_min": number,"role": string,"scheduled_time": string | null,"seats": number,"status": string,"travel_date": string | null,"travel_no": string | null,"travel_status": string,"travel_type": string,"trip_id": string,"updated_at": string,"user_id": string,"window_end": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bags"?: number,"created_at"?: string,"id"?: string,"latest_delay_min"?: number,"role"?: string,"scheduled_time"?: string | null,"seats"?: number,"status"?: string,"travel_date"?: string | null,"travel_no"?: string | null,"travel_status"?: string,"travel_type"?: string,"trip_id": string,"updated_at"?: string,"user_id": string,"window_end": string,"window_start": string
                  }
                  Update: {
                    "bags"?: number,"created_at"?: string,"id"?: string,"latest_delay_min"?: number,"role"?: string,"scheduled_time"?: string | null,"seats"?: number,"status"?: string,"travel_date"?: string | null,"travel_no"?: string | null,"travel_status"?: string,"travel_type"?: string,"trip_id"?: string,"updated_at"?: string,"user_id"?: string,"window_end"?: string,"window_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "trip_members_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trip_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trip_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"trip_state": {
                  Row: {
                    "state": NonNullable<Json>,"trip_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "state": NonNullable<Json>,"trip_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "state"?: NonNullable<Json>,"trip_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "trip_state_trip_id_fkey"
      columns: ["trip_id"]
isOneToOne: true
      referencedRelation: "trips"
      referencedColumns: ["id"]
    }
                  ]
                },"trips": {
                  Row: {
                    "auto_approve": boolean,"bags_total": number,"created_at": string,"date": string,"dest_lat": number,"dest_lng": number,"dest_place_id": string | null,"direction": string,"est_distance_m": number | null,"est_duration_s": number | null,"fare_basis": string | null,"fare_high": number | null,"fare_low": number | null,"fare_n": number | null,"gender_pref": string,"host_id": string,"id": string,"leave_at": string | null,"merged_into": string | null,"origin_lat": number,"origin_lng": number,"origin_place_id": string | null,"pickup_point": string | null,"route_key": string,"route_polyline": string | null,"seats_total": number,"status": string,"updated_at": string,"vehicle": string,"window_end": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_approve"?: boolean,"bags_total": number,"created_at"?: string,"date": string,"dest_lat": number,"dest_lng": number,"dest_place_id"?: string | null,"direction": string,"est_distance_m"?: number | null,"est_duration_s"?: number | null,"fare_basis"?: string | null,"fare_high"?: number | null,"fare_low"?: number | null,"fare_n"?: number | null,"gender_pref"?: string,"host_id": string,"id"?: string,"leave_at"?: string | null,"merged_into"?: string | null,"origin_lat": number,"origin_lng": number,"origin_place_id"?: string | null,"pickup_point"?: string | null,"route_key": string,"route_polyline"?: string | null,"seats_total": number,"status"?: string,"updated_at"?: string,"vehicle": string,"window_end": string,"window_start": string
                  }
                  Update: {
                    "auto_approve"?: boolean,"bags_total"?: number,"created_at"?: string,"date"?: string,"dest_lat"?: number,"dest_lng"?: number,"dest_place_id"?: string | null,"direction"?: string,"est_distance_m"?: number | null,"est_duration_s"?: number | null,"fare_basis"?: string | null,"fare_high"?: number | null,"fare_low"?: number | null,"fare_n"?: number | null,"gender_pref"?: string,"host_id"?: string,"id"?: string,"leave_at"?: string | null,"merged_into"?: string | null,"origin_lat"?: number,"origin_lng"?: number,"origin_place_id"?: string | null,"pickup_point"?: string | null,"route_key"?: string,"route_polyline"?: string | null,"seats_total"?: number,"status"?: string,"updated_at"?: string,"vehicle"?: string,"window_end"?: string,"window_start"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "trips_dest_place_id_fkey"
      columns: ["dest_place_id"]
isOneToOne: false
      referencedRelation: "places"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trips_host_id_fkey"
      columns: ["host_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trips_host_id_fkey"
      columns: ["host_id"]
isOneToOne: false
      referencedRelation: "public_profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trips_merged_into_fkey"
      columns: ["merged_into"]
isOneToOne: false
      referencedRelation: "trips"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "trips_origin_place_id_fkey"
      columns: ["origin_place_id"]
isOneToOne: false
      referencedRelation: "places"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "public_profiles": {
                  Row: {
                    "avatar_url": string | null,"full_name": string | null,"gender": string,"id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "cancel_trip":
{ Args: { "p_trip_id": string }; Returns: undefined
                           },
"confirm_paid":
{ Args: { "p_settlement_id": string }; Returns: undefined
                           },
"create_trip":
{ Args: { "payload": Json }; Returns: string
                           },
"get_member_contacts":
{ Args: { "p_trip_id": string }; Returns: {
              "full_name": string,"phone": string,"upi_id": string,"user_id": string
            }[]
                           },
"hook_vit_only_signup":
{ Args: { "event": Json }; Returns: Json
                           },
"leave_trip":
{ Args: { "p_new_host_id"?: string,"p_trip_id": string }; Returns: undefined
                           },
"mark_paid":
{ Args: { "p_settlement_id": string }; Returns: undefined
                           },
"register_push_token":
{ Args: { "p_token": string }; Returns: undefined
                           },
"remove_member":
{ Args: { "p_member_id": string }; Returns: undefined
                           },
"request_join":
{ Args: { "p_bags"?: number,"p_scheduled_time"?: string,"p_seats"?: number,"p_travel_date"?: string,"p_travel_no"?: string,"p_travel_type"?: string,"p_trip_id": string,"p_window_end"?: string,"p_window_start"?: string }; Returns: string
                           },
"respond_join":
{ Args: { "p_approve": boolean,"p_member_id": string }; Returns: undefined
                           },
"respond_merge":
{ Args: { "p_accept": boolean,"p_proposal_id": string }; Returns: string
                           },
"submit_settlement":
{ Args: { "p_provider": string,"p_split"?: Json,"p_total": number,"p_trip_id": string,"p_vehicle"?: string }; Returns: undefined
                           },
"trip_day_counts":
{ Args: { "p_days"?: number,"p_route_key"?: string }; Returns: {
              "day": string,"is_peak": boolean,"riders": number,"route_riders": number,"route_trips": number,"trips": number
            }[]
                           },
"trip_riders":
{ Args: { "p_trip_ids": (string)[] }; Returns: {
              "first_name": string,"gender": string,"role": string,"seats": number,"trip_id": string
            }[]
                           },
"unregister_push_token":
{ Args: { "p_token": string }; Returns: undefined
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

/** A guest's complaint about one booking, handled by MOBLER support only. */
export const COMPLAINT_REASONS = ['no_table_on_arrival', 'wrong_no_show', 'shop_cancelled', 'other'] as const;
export type ComplaintReason = (typeof COMPLAINT_REASONS)[number];

export interface ComplaintMessage {
  from: 'customer' | 'support';
  /** The support agent's name; absent on the guest's own messages. */
  author_name?: string;
  text: string;
  at: string;
}

export interface ComplaintRecord {
  id: string;
  booking_id: string;
  user_id: string;
  shop_id: string;
  reason: ComplaintReason;
  /** The booking's status when the guest complained, kept because it may change later. */
  booking_status_at_open: string;
  status: 'open' | 'resolved' | 'rejected';
  messages: ComplaintMessage[];
  created_at: string;
  updated_at: string;
  closed_at?: string;
  closed_by?: string;
}

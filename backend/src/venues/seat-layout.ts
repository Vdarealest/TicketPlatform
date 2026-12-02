// The JSON the admin seat designer saves (event.seatLayout / venue.layout,
// mirrored by SeatLayout in frontend/lib/types.ts). Only the fields the
// backend reads are spelled out; the designer's other fields (shapes,
// colours, positions) are not typed here but are stored and returned
// untouched (jsonb).

export interface LayoutSection {
  id?: string;
  label?: string;
  ticketId?: number;
  rows?: number;
  seatsPerRow?: number;
  startLabel?: string;
  rotation?: number;
  /**
   * Set on blocks imported from a real hall plan (seed:1zone): that many
   * seats, each at its own row/col, with gaps. Such seats cannot be
   * regenerated from rows × seatsPerRow.
   */
  seatCount?: number;
}

export interface SeatLayout {
  sections?: LayoutSection[];
}

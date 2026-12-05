export type SeatStatus = 'AVAILABLE' | 'HELD' | 'BOOKED';

export interface Seat {
  id: number;
  row: number;
  col: number;
  label: string;
  status: SeatStatus;
}

export interface Ticket {
  id: number;
  type: string;
  price: number;
  quantity: number;
  // SEATED: pick off the venue map. GENERAL: standing admission, no seats —
  // buyer just picks a quantity. Optional so old API responses (or anywhere
  // this type is used before the field is fetched) default sensibly.
  seating?: 'SEATED' | 'GENERAL';
  seats?: Seat[];
  /** What the tier includes ("Vé bao gồm: …"). */
  description?: string | null;
  /** The tier's own colour, used when the seat map gives it none. */
  color?: string | null;
}

export interface Venue {
  id: number;
  name: string;
  address?: string;
  capacity?: number;
  layout?: SeatLayout | null;
  createdAt?: string;
}

export interface LayoutSection {
  id: string;
  ticketId?: number | null;
  label: string;
  type?: 'rect' | 'arc';
  x: number;
  y: number;
  w?: number;
  h?: number;
  rows: number;
  seatsPerRow: number;
  rotation: number;
  curve: number;
  curveDir?: 'down' | 'up' | 'left' | 'right';
  // Arc/wedge geometry (only when type === 'arc') — a ring segment around
  // (centerX, centerY), spanning startAngle..endAngle degrees (0°=+X axis,
  // clockwise, since SVG y grows downward) between innerRadius..outerRadius.
  centerX?: number;
  centerY?: number;
  innerRadius?: number;
  outerRadius?: number;
  startAngle?: number;
  endAngle?: number;
  startLabel: string;
  color: string;
  // Set when the block has gaps: this many seats, each drawn at its own
  // row/col (seats imported from a real hall plan). Absent: a full grid.
  seatCount?: number;
}

export interface SeatLayout {
  sections: LayoutSection[];
  stage?: { x: number; y: number; w: number; h: number };
  /** Other labelled boxes in the hall, e.g. the sound desk (FOH). */
  marks?: { label: string; x: number; y: number; w: number; h: number }[];
}

// List endpoints return the same shape; `type` is a legacy field some rows
// still carry instead of `category`.
export type EventSummary = EventDetail & {
  type?: string;
  /** Past-events tab only: approved reviews' average (null: none yet) and count. */
  reviewAvg?: number | null;
  reviewCount?: number;
  /** Upcoming lists only: false when nothing can be bought (sold out or no seats released). */
  ticketsLeft?: boolean;
};

export interface EventDetail {
  id: number;
  title: string;
  description?: string;
  location?: string;
  bannerUrl?: string;
  bannerFocusX?: number;
  bannerFocusY?: number;
  category?: string;
  startDate?: string;
  startTime?: string;
  endTime?: string;
  tickets: Ticket[];
  seatLayout?: SeatLayout | null;
  /** The organiser's seat map / tier benefit images. */
  mapImages?: string[] | null;
  venue?: Venue | null;
  status?: 'DRAFT' | 'UPCOMING' | 'ON_SALE';
  saleOpenAt?: string | null;
}

'use client';

import { useMemo, useState } from 'react';
import { Seat, Ticket, SeatLayout } from '@/lib/types';
import { formatCurrencyVND } from '@/lib/format';
import { useTranslation } from '@/lib/i18n';
import { presentLayout } from '@/lib/seatColors';

/**
 * The whole hall at once, every seat a button: the buyer picks seats straight
 * off the plan, the way ticketing sites show a theatre. Used for layouts whose
 * seats carry their own row/column (imported hall plans, see
 * isHallLayout); drawn venues with rotated or curved zones keep the
 * zoom-into-a-zone VenueSeatMap.
 */

const CELL = 28;
const DOT = 10.5;
/** Room around a block for the row names. */
const PAD_X = 2.3 * CELL;
const PAD_Y = 0.15 * CELL;
/** Seats are never drawn smaller than this on screen; past it the plan scrolls. */
const MIN_DOT_PX = 9;
const ZOOMS = [1, 1.5, 2.2];

export function isHallLayout(layout: SeatLayout | null): layout is SeatLayout {
  return !!layout?.sections.length && layout.sections.every(
    (s) => s.seatCount != null && (s.type ?? 'rect') === 'rect' && !s.rotation && !s.curve,
  );
}

interface HallSeatMapProps {
  layout: SeatLayout;
  tickets: Ticket[];
  selectedSeats: Seat[];
  onSelectSeat: (ticket: Ticket, seat: Seat) => void;
  /** The tier being bought: its seats can be reached with Tab. */
  activeTicketId?: number | null;
  busy?: boolean;
  maxSeats?: number;
}

interface Dot { seat: Seat; ticket: Ticket; x: number; y: number; color: string }
interface RowName { x: number; y: number; text: string; anchor: 'start' | 'end' }

/** Dark or light digits, whichever reads better on the tier colour. */
function inkOn(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'is-light';
  const n = parseInt(m[1], 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? 'is-dark' : 'is-light';
}

/** "VIPA" → "VIP A": the row part of a seat label, spaced as halls print it. */
const rowOf = (label: string) => label.replace(/-?\d+$/, '').replace(/^VIP(?=\S)/i, 'VIP ');

export default function HallSeatMap({ layout: rawLayout, tickets, selectedSeats, onSelectSeat, activeTicketId, busy, maxSeats = 10 }: HallSeatMapProps) {
  const { lang } = useTranslation();
  const en = lang === 'en';
  const layout = useMemo(() => presentLayout(rawLayout, tickets), [rawLayout, tickets]);
  const [zoom, setZoom] = useState(0);
  const [hoverId, setHoverId] = useState<number | null>(null);

  // Same hand-out as VenueSeatMap: per tier, seats in id order, a slice per block.
  const { blocks, captions, dots, rowNames, view } = useMemo(() => {
    const pools = new Map(tickets.map((t) => [t.id, [...(t.seats ?? [])].sort((a, b) => a.id - b.id)]));
    const cursor = new Map<number, number>();
    const blocks: { id: string; x: number; y: number; w: number; h: number; label: string }[] = [];
    const captions: { x: number; y: number; text: string }[] = [];
    const dots: Dot[] = [];
    // Seats that take part in row naming (not those of a numbered zone).
    const named: Dot[] = [];
    const rowNames: RowName[] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (x: number, y: number, w: number, h: number) => {
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w); maxY = Math.max(maxY, y + h);
    };

    for (const sec of layout.sections) {
      const ticket = tickets.find((t) => t.id === sec.ticketId);
      if (!ticket) continue;
      const start = cursor.get(ticket.id) ?? 0;
      const seats = (pools.get(ticket.id) ?? []).slice(start, start + sec.seatCount!);
      cursor.set(ticket.id, start + seats.length);
      const box = {
        id: sec.id, label: sec.label,
        x: sec.x - PAD_X, y: sec.y - PAD_Y,
        w: sec.seatsPerRow * CELL + PAD_X * 2, h: sec.rows * CELL + PAD_Y * 2,
      };
      blocks.push(box);
      grow(box.x, box.y, box.w, box.h);
      // A numbered zone wrapped onto several lines (one "row" of ticket
      // numbers) gets its name once on top instead of on every line.
      const wrapped = sec.rows > 1 && new Set(seats.map((s) => rowOf(s.label))).size === 1;
      if (wrapped) {
        captions.push({ x: sec.x, y: box.y - 8, text: sec.label });
        grow(box.x, box.y - 24, box.w, 24);
      }
      for (const seat of seats) {
        const d = { seat, ticket, color: sec.color, x: sec.x + (seat.col + 0.5) * CELL, y: sec.y + (seat.row + 0.5) * CELL };
        dots.push(d);
        if (!wrapped) named.push(d);
      }
    }

    // Row names along each line of the hall, across blocks: the row's name
    // before its first run of seats and after every other run (runs are
    // split by aisles), at both ends of a row with no aisle.
    const lines = new Map<number, Dot[]>();
    for (const d of named) {
      const k = Math.round(d.y);
      lines.set(k, [...(lines.get(k) ?? []), d]);
    }
    for (const [y, line] of lines) {
      line.sort((a, b) => a.x - b.x);
      const runs: Dot[][] = [];
      for (const d of line) {
        const run = runs.at(-1);
        const prev = run?.at(-1);
        if (run && prev && d.x - prev.x <= CELL * 1.5 && rowOf(d.seat.label) === rowOf(prev.seat.label)) run.push(d);
        else runs.push([d]);
      }
      // Narrow aisles (a seat wide, where the tier changes) only get the
      // row's name at the two ends; a wide aisle gets it beside each block.
      const wide = (i: number) => i > 0 && i < runs.length && runs[i][0].x - runs[i - 1].at(-1)!.x >= CELL * 2.5;
      runs.forEach((run, i) => {
        const text = rowOf(run[0].seat.label);
        const first = run[0].x - CELL / 2 - 4;
        const last = run.at(-1)!.x + CELL / 2 + 4;
        const sameAsPrev = i > 0 && rowOf(runs[i - 1][0].seat.label) === text;
        if (i === 0 || (wide(i) && !sameAsPrev)) rowNames.push({ x: first, y, text, anchor: 'end' });
        if (runs.length === 1 || i === runs.length - 1 || (i > 0 && wide(i + 1))) rowNames.push({ x: last, y, text, anchor: 'start' });
      });
    }
    const stage = layout.stage;
    if (stage) grow(stage.x, stage.y, stage.w, stage.h);
    for (const m of layout.marks ?? []) grow(m.x, m.y, m.w, m.h);
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 600; maxY = 400; }
    // Block outlines only help when blocks sit apart; a plan pieced together
    // from seat numbers can have them overlap, and then they are just noise.
    const apart = blocks.every((a, i) => blocks.every((b, j) => j <= i ||
      a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
    const P = 20;
    return {
      blocks: apart ? blocks : [],
      captions,
      dots,
      rowNames,
      view: { x: minX - P, y: minY - P, w: maxX - minX + P * 2, h: maxY - minY + P * 2 },
    };
  }, [layout, tickets]);

  const selectedIds = new Set(selectedSeats.map((s) => s.id));
  const pickingTier = selectedSeats.length > 0 ? activeTicketId : null;
  const atMax = selectedSeats.length >= maxSeats;
  const byId = useMemo(() => new Map(dots.map((d) => [d.seat.id, d])), [dots]);

  const canPick = (d: Dot) => {
    if (selectedIds.has(d.seat.id)) return !busy;
    return !busy && d.seat.status === 'AVAILABLE' && !atMax;
  };
  const pick = (id: number) => {
    const d = byId.get(id);
    if (d && canPick(d)) onSelectSeat(d.ticket, d.seat);
  };
  const seatIdOf = (target: EventTarget) => Number((target as Element).getAttribute?.('data-seat') ?? NaN);

  const minWidth = Math.round(view.w * (MIN_DOT_PX / (DOT * 2)) * ZOOMS[zoom]);
  const hovered = hoverId != null ? byId.get(hoverId) : undefined;

  return (
    <div className="hsm">
      <div className="hsm__scroll">
        <svg
          className="hsm__svg"
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          style={{ minWidth, width: zoom ? minWidth : undefined }}
          role="group"
          aria-label={en ? 'Seat map' : 'Sơ đồ chỗ ngồi'}
          onClick={(e) => { const id = seatIdOf(e.target); if (!isNaN(id)) pick(id); }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const id = seatIdOf(e.target);
            if (!isNaN(id)) { e.preventDefault(); pick(id); }
          }}
          onMouseOver={(e) => { const id = seatIdOf(e.target); setHoverId(isNaN(id) ? null : id); }}
          onMouseLeave={() => setHoverId(null)}
        >
          {layout.stage && (
            <g className="hsm__stage">
              <rect x={layout.stage.x} y={layout.stage.y} width={layout.stage.w} height={layout.stage.h} rx={4} />
              <text x={layout.stage.x + layout.stage.w / 2} y={layout.stage.y + layout.stage.h / 2}>{en ? 'STAGE' : 'SÂN KHẤU'}</text>
            </g>
          )}
          {(layout.marks ?? []).map((m, i) => (
            <g key={i} className="hsm__mark">
              <rect x={m.x} y={m.y} width={m.w} height={m.h} rx={3} />
              <text x={m.x + m.w / 2} y={m.y + m.h / 2}>{m.label}</text>
            </g>
          ))}
          {blocks.map((b) => (
            <rect key={b.id} className="hsm__block" x={b.x} y={b.y} width={b.w} height={b.h} rx={6}>
              <title>{b.label}</title>
            </rect>
          ))}
          {captions.map((c, i) => (
            <text key={i} className="hsm__caption" x={c.x} y={c.y}>{c.text}</text>
          ))}
          {rowNames.map((n, i) => (
            <text key={i} className="hsm__row" x={n.x} y={n.y} textAnchor={n.anchor}>{n.text}</text>
          ))}
          {dots.map((d) => {
            const selected = selectedIds.has(d.seat.id);
            const taken = d.seat.status !== 'AVAILABLE' && !selected;
            const otherTier = pickingTier != null && d.ticket.id !== pickingTier;
            const clickable = canPick(d);
            const state = taken
              ? (d.seat.status === 'HELD' ? (en ? ', held' : ', đang giữ') : (en ? ', sold' : ', đã bán'))
              : '';
            return (
              <circle
                key={d.seat.id}
                data-seat={d.seat.id}
                cx={d.x} cy={d.y}
                r={selected || hoverId === d.seat.id && clickable ? DOT * 1.15 : DOT}
                className={`hsm__seat${selected ? ' is-selected' : ''}${taken ? ' is-taken' : ''}${otherTier && !taken ? ' is-other' : ''}${clickable ? ' is-clickable' : ''}`}
                style={{ '--tier': d.color } as React.CSSProperties}
                role="button"
                tabIndex={clickable && (d.ticket.id === activeTicketId || selected) ? 0 : -1}
                aria-pressed={selected}
                aria-disabled={!clickable || undefined}
                aria-label={`${d.seat.label} — ${d.ticket.type}, ${formatCurrencyVND(d.ticket.price)}${state}`}
              />
            );
          })}
          {/* Seat numbers on the dots; clicks go through to the seat. */}
          <g className="hsm__nums" aria-hidden="true">
            {dots.map((d) => {
              const selected = selectedIds.has(d.seat.id);
              const taken = d.seat.status !== 'AVAILABLE' && !selected;
              return (
                <text
                  key={d.seat.id}
                  x={d.x} y={d.y}
                  className={selected ? 'is-selected' : taken ? 'is-taken' : inkOn(d.color)}
                >
                  {d.seat.label.match(/\d+$/)?.[0] ?? ''}
                </text>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="hsm__foot">
        <div className="hsm__legend">
          <span><i className="hsm__key hsm__key--free" />{en ? 'Available (tier colour)' : 'Còn trống (màu hạng vé)'}</span>
          <span><i className="hsm__key hsm__key--picked" />{en ? 'Your seats' : 'Ghế bạn chọn'}</span>
          <span><i className="hsm__key hsm__key--taken" />{en ? 'Sold or held' : 'Đã bán / đang giữ'}</span>
        </div>
        <div className="hsm__tools">
          <button type="button" className="hsm__zoom" onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} aria-label={en ? 'Zoom out' : 'Thu nhỏ'}>−</button>
          <button type="button" className="hsm__zoom" onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} aria-label={en ? 'Zoom in' : 'Phóng to'}>+</button>
        </div>
        <p className="hsm__hover">
          {hovered
            ? <><b style={{ color: hovered.color }}>{hovered.seat.label}</b> · {hovered.ticket.type} · {formatCurrencyVND(hovered.ticket.price)}</>
            : ' '}
        </p>
      </div>
    </div>
  );
}

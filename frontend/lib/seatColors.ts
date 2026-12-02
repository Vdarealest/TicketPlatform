import type { LayoutSection, SeatLayout, Ticket } from './types';

/**
 * Distinct, readable-on-dark colours handed out when two ticket types would
 * otherwise share one. Order matters: the first ones are the most distinct.
 */
const PALETTE = ['#f43f5e', '#a855f7', '#3b82f6', '#f59e0b', '#10b981', '#06b6d4', '#ec4899', '#84cc16'];

/**
 * One colour per ticket type. Admins colour sections one by one, so a single
 * tier often ends up in several colours (BIGBANG's "Standard" was red, purple
 * and blue) while different tiers share one (two red, three purple tiers at
 * Trạm Yêu). A buyer reads colour as price, so: each tier keeps the colour of
 * its first section unless an earlier tier already took it, in which case it
 * gets the next unused palette colour.
 */
export function ticketColorMap(sections: LayoutSection[], tickets: Ticket[]): Map<number, string> {
  const colors = new Map<number, string>();
  const used = new Set<string>();
  const take = (c: string) => { used.add(c.toLowerCase()); return c; };
  for (const t of tickets) {
    // The colour of its zone on the map, else the tier's own colour.
    const own = sections.find((s) => s.ticketId === t.id)?.color ?? t.color ?? undefined;
    if (own && !used.has(own.toLowerCase())) {
      colors.set(t.id, take(own));
      continue;
    }
    const next = PALETTE.find((c) => !used.has(c.toLowerCase())) ?? own ?? PALETTE[colors.size % PALETTE.length];
    colors.set(t.id, take(next));
  }
  return colors;
}

/**
 * Section names a buyer can tell apart. Admins often name every block after
 * its tier ("Standard" twelve times); repeated names get a letter, in drawing
 * order: "Standard A", "Standard B"…
 */
export function distinctLabels(sections: LayoutSection[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const s of sections) count.set(s.label, (count.get(s.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const s of sections) {
    if ((count.get(s.label) ?? 0) < 2) {
      out.set(s.id, s.label);
      continue;
    }
    const i = seen.get(s.label) ?? 0;
    seen.set(s.label, i + 1);
    out.set(s.id, `${s.label} ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`);
  }
  return out;
}

/** The layout as buyers see it: one colour per tier, distinct section names. */
export function presentLayout(layout: SeatLayout, tickets: Ticket[]): SeatLayout {
  const colors = ticketColorMap(layout.sections, tickets);
  const labels = distinctLabels(layout.sections);
  return {
    ...layout,
    sections: layout.sections.map((s) => ({
      ...s,
      color: (s.ticketId != null && colors.get(s.ticketId)) || s.color,
      label: labels.get(s.id) ?? s.label,
    })),
  };
}

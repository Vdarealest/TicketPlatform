import { finishedLast } from './events.service';

const at = (iso: string) => new Date(iso);
const ev = (id: number, start: string, end: string) => ({
  id,
  startTime: at(start),
  endTime: at(end),
});

describe('finishedLast', () => {
  const now = at('2026-12-01T00:00:00Z').getTime();

  it('moves finished events after upcoming ones, keeping the upcoming order', () => {
    const list = [
      ev(1, '2026-08-07T12:00:00Z', '2026-08-07T15:00:00Z'), // over
      ev(2, '2026-12-12T02:00:00Z', '2026-12-12T03:00:00Z'),
      ev(3, '2026-12-20T02:00:00Z', '2026-12-20T03:00:00Z'),
    ];
    expect(finishedLast(list, now).map((e) => e.id)).toEqual([2, 3, 1]);
  });

  it('keeps a sort the caller chose (e.g. latest first) for upcoming events', () => {
    const list = [
      ev(3, '2026-12-20T02:00:00Z', '2026-12-20T03:00:00Z'),
      ev(2, '2026-12-12T02:00:00Z', '2026-12-12T03:00:00Z'),
    ];
    expect(finishedLast(list, now).map((e) => e.id)).toEqual([3, 2]);
  });

  it('lists finished events most recent first', () => {
    const list = [
      ev(1, '2026-05-01T12:00:00Z', '2026-05-01T15:00:00Z'),
      ev(2, '2026-09-01T12:00:00Z', '2026-09-01T15:00:00Z'),
    ];
    expect(finishedLast(list, now).map((e) => e.id)).toEqual([2, 1]);
  });

  it('treats an event still running as not finished', () => {
    const running = ev(1, '2026-11-30T20:00:00Z', '2026-12-01T02:00:00Z');
    expect(finishedLast([running], now)).toEqual([running]);
  });
});

'use client';

import { useEffect, useRef, useState } from 'react';
import api, { apiErrorMessage } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

/** The buyer's own review of an event, whatever moderation decided. */
export interface MyReview {
  id: number;
  rating: number;
  comment: string;
  status: 'APPROVED' | 'PENDING' | 'REJECTED';
}

interface ReviewDialogProps {
  eventId: number;
  eventTitle: string;
  /** Their review so far; null to write a new one. */
  mine: MyReview | null;
  onClose: () => void;
  /** After a save or delete: the review as it now stands (null if deleted). */
  onSaved: (review: MyReview | null) => void;
}

/**
 * Write, change or delete a review of an event the buyer went to. Opened from
 * "My tickets", the one place reviews are written.
 */
export default function ReviewDialog({ eventId, eventTitle, mine, onClose, onSaved }: ReviewDialogProps) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState(mine?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'success' | 'info'; text: string } | null>(null);
  // After a save the dialog shows the outcome and only a "Close" button.
  const [done, setDone] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [busy, onClose]);

  const save = async () => {
    if (rating === 0) { setMsg({ type: 'error', text: t.edp_review_select_star }); return; }
    if (!comment.trim()) { setMsg({ type: 'error', text: t.edp_review_enter_comment }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const res = mine
        ? await api.patch(`/reviews/${mine.id}`, { rating, comment })
        : await api.post(`/reviews/event/${eventId}`, { rating, comment });
      const status: MyReview['status'] = res.data?.status ?? 'APPROVED';
      onSaved({ id: res.data?.id ?? mine?.id ?? 0, rating, comment: comment.trim(), status });
      // Moderation may hold it back for an admin instead of publishing it.
      setMsg(status === 'PENDING'
        ? { type: 'info', text: t.edp_review_pending_sent }
        : status === 'REJECTED'
          ? { type: 'error', text: t.edp_review_rejected }
          : { type: 'success', text: mine ? t.edp_review_updated : t.edp_review_thanks });
      setDone(true);
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, t.edp_review_fail) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!mine || !window.confirm(t.edp_review_delete_confirm)) return;
    setBusy(true);
    try {
      await api.delete(`/reviews/${mine.id}`);
      onSaved(null);
      onClose();
    } catch (err) {
      setMsg({ type: 'error', text: apiErrorMessage(err, t.edp_review_fail) });
      setBusy(false);
    }
  };

  const shown = hover || rating;

  return (
    <div className="gqd rvd" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div
        ref={boxRef}
        className="gqd__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rvd-title"
        tabIndex={-1}
      >
        <div className="gqd__head">
          <h2 id="rvd-title">{mine ? t.edp_review_edit_title : t.mt_review_title}</h2>
          <button type="button" className="gqd__close" onClick={onClose} disabled={busy} aria-label={t.edp_review_cancel}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="gqd__body">
          <p className="rvd__event">{eventTitle}</p>

          {!done && (
            <div className="edp-review-form">
              <p className="edp-review-form__label">{t.edp_review_share}</p>
              <div className="edp-review-form__stars" onMouseLeave={() => setHover(0)}>
                {[1, 2, 3, 4, 5].map((i) => (
                  <button
                    key={i}
                    type="button"
                    className={`edp-review-form__star${i <= shown ? ' edp-review-form__star--active' : ''}`}
                    onClick={() => setRating(i)}
                    onMouseEnter={() => setHover(i)}
                    aria-label={`${i} / 5`}
                    aria-pressed={i === rating}
                  >
                    <svg width="28" height="28" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M8 1.5l1.76 3.57 3.94.57-2.85 2.78.67 3.93L8 10.67l-3.52 1.68.67-3.93L2.3 5.64l3.94-.57L8 1.5z"
                        fill={i <= shown ? 'currentColor' : 'none'}
                        stroke="currentColor"
                        strokeWidth="1"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                ))}
              </div>
              <textarea
                className="edp-review-form__textarea"
                placeholder={t.edp_review_placeholder}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={1000}
              />
            </div>
          )}

          {msg && <p className={`edp-review-form__msg edp-review-form__msg--${msg.type}`}>{msg.text}</p>}

          <div className="rvd__actions">
            {done ? (
              <button type="button" className="edp-review-form__submit" onClick={onClose}>{t.mt_review_close}</button>
            ) : (
              <>
                {mine && (
                  <button type="button" className="rvd__delete" onClick={remove} disabled={busy}>
                    {t.edp_review_delete}
                  </button>
                )}
                <button type="button" className="edp-review-form__submit" onClick={save} disabled={busy}>
                  {busy ? t.edp_review_submitting : mine ? t.edp_review_save : t.edp_review_submit}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

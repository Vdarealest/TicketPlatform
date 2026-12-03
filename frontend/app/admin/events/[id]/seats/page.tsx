'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useTranslation, fmt } from '@/lib/i18n';
import SeatDesigner, { DesignerLayout, DesignerSection, DesignerStage } from '@/components/admin/SeatDesigner';
import CopyLayoutDialog from '@/components/admin/CopyLayoutDialog';

interface TicketInfo { id: number; type: string; price: number; quantity: number; seating?: 'SEATED' | 'GENERAL'; }

export default function SeatDesignerPage() {
  const { t } = useTranslation();
  const params = useParams();
  const eventId = Number(params.id);

  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<TicketInfo[]>([]);
  const [eventTitle, setEventTitle] = useState('');
  const [venueName, setVenueName] = useState<string | null>(null);
  const [initialSections, setInitialSections] = useState<DesignerSection[]>([]);
  const [initialStage, setInitialStage] = useState<DesignerStage | null>(null);
  const [copying, setCopying] = useState(false);
  // The designer reads its layout once: a new key remounts it after a copy.
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  // Parts of the saved map the designer does not edit (e.g. the sound desk
  // box of a real hall plan), kept when it saves.
  const [kept, setKept] = useState<Record<string, unknown>>({});

  const load = useCallback((message = '') => {
    return Promise.all([
      api.get(`/admin/events/${eventId}/seat-layout`),
      api.get(`/admin/events/${eventId}`),
    ]).then(([lr, er]) => {
      setTickets(lr.data.tickets || []);
      setEventTitle(er.data.title || '');
      setVenueName(lr.data.venueName || null);
      const layout = lr.data.layout;
      setInitialSections(layout?.sections?.length ? layout.sections : []);
      setInitialStage(layout?.stage ?? null);
      const rest: Record<string, unknown> = { ...(layout ?? {}) };
      delete rest.sections;
      delete rest.stage;
      setKept(rest);
      setNotice(message);
      setVersion((v) => v + 1);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [eventId]);

  useEffect(() => { void load(); }, [load]);

  const saveLayout = async (layout: DesignerLayout) => {
    await api.put(`/admin/events/${eventId}/seat-layout`, { ...kept, ...layout });
  };

  if (loading) return <div className="adm-loading"><div className="edp-spinner" /><span>{t.ad_loading}</span></div>;

  return (
    <>
    <SeatDesigner
      key={version}
      initialMessage={notice}
      title={fmt(t.ad_ev_seats_title, { name: eventTitle })}
      subtitle={venueName}
      initialSections={initialSections}
      initialStage={initialStage}
      tickets={tickets}
      emptyHint={t.ad_ev_seats_hint}
      onSave={saveLayout}
      extraActions={
        <button type="button" className="admin-btn admin-btn--ghost admin-btn--sm" onClick={() => setCopying(true)}>
          {t.cl_open}
        </button>
      }
      secondaryAction={{
        label: t.ad_ev_generate_seats,
        busyLabel: t.ad_ev_generating_seats,
        run: async (layout) => {
          // Save first so generation always uses what's on screen
          await saveLayout(layout);
          const res = await api.post(`/admin/events/${eventId}/generate-seats`);
          return res.data.message ?? t.ad_ev_seats_created;
        },
      }}
    />
    {copying && (
      <CopyLayoutDialog
        eventId={eventId}
        tickets={tickets}
        onClose={() => setCopying(false)}
        onCopied={(message) => {
          setCopying(false);
          load(message);
        }}
      />
    )}
    </>
  );
}

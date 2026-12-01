'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useTranslation, fmt } from '@/lib/i18n';
import SeatDesigner, { DesignerLayout, DesignerSection, DesignerStage } from '@/components/admin/SeatDesigner';

export default function VenueLayoutPage() {
  const { t } = useTranslation();
  const params = useParams();
  const venueId = Number(params.id);

  const [loading, setLoading] = useState(true);
  const [venueName, setVenueName] = useState('');
  const [initialSections, setInitialSections] = useState<DesignerSection[]>([]);
  const [initialStage, setInitialStage] = useState<DesignerStage | null>(null);

  useEffect(() => {
    api.get(`/admin/venues/${venueId}`)
      .then((r) => {
        setVenueName(r.data.name || '');
        const layout = r.data.layout;
        if (layout?.sections?.length) setInitialSections(layout.sections);
        if (layout?.stage) setInitialStage(layout.stage);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [venueId]);

  if (loading) return <div className="adm-loading"><div className="edp-spinner" /><span>{t.ad_loading}</span></div>;

  return (
    <SeatDesigner
      title={fmt(t.ad_ev_seats_title, { name: venueName })}
      initialSections={initialSections}
      initialStage={initialStage}
      emptyHint={t.ad_vn_layout_hint}
      onSave={async (layout: DesignerLayout) => {
        await api.put(`/admin/venues/${venueId}/layout`, layout);
      }}
    />
  );
}

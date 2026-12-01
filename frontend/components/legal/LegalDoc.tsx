'use client';

import Link from 'next/link';
import { Fragment } from 'react';

import { useTranslation } from '@/lib/i18n';
import type { LegalDocContent } from '@/lib/legal';

/** Splits on the two inline marks lib/legal.ts documents, keeping them. */
const INLINE = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

function inline(text: string) {
  return text.split(INLINE).map((piece, i) => {
    if (piece.startsWith('**') && piece.endsWith('**')) {
      return <strong key={i}>{piece.slice(2, -2)}</strong>;
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(piece);
    if (link) {
      return (
        <Link key={i} href={link[2]}>
          {link[1]}
        </Link>
      );
    }
    return <Fragment key={i}>{piece}</Fragment>;
  });
}

/**
 * Renders a terms / privacy document in the reader's language. The same markup
 * the hand-written Vietnamese pages used, so the existing .sp-* styles apply
 * unchanged.
 */
export default function LegalDoc({ doc }: { doc: Record<string, LegalDocContent> }) {
  const { lang } = useTranslation();
  const content = doc[lang] || doc.vi;

  return (
    <main className="sp-root">
      <div className="sp-wrap sp-wrap--narrow">
        <div className="sp-header">
          <h1 className="sp-title">{content.title}</h1>
          <p className="sp-subtitle">{content.updated}</p>
        </div>

        <div className="sp-prose">
          {content.sections.map((section) => (
            <Fragment key={section.heading}>
              <h2>{section.heading}</h2>
              {section.blocks.map((block, i) =>
                block.kind === 'p' ? (
                  <p key={i}>{inline(block.text)}</p>
                ) : (
                  <ul key={i}>
                    {block.items.map((item) => (
                      <li key={item}>{inline(item)}</li>
                    ))}
                  </ul>
                ),
              )}
            </Fragment>
          ))}
        </div>
      </div>
    </main>
  );
}

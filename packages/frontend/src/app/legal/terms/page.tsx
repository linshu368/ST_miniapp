'use client';

import { LegalDocument } from '@/components/legal/legal-document';
import { TERMS_MARKDOWN } from '@/components/legal/legal-text';

export default function TermsPage() {
  return <LegalDocument markdown={TERMS_MARKDOWN} />;
}

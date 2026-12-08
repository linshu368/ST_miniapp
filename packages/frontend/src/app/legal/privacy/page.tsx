'use client';

import { LegalDocument } from '@/components/legal/legal-document';
import { PRIVACY_MARKDOWN } from '@/components/legal/legal-text';

export default function PrivacyPage() {
  return <LegalDocument markdown={PRIVACY_MARKDOWN} />;
}

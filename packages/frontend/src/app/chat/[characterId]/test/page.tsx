'use client';

import { useParams } from 'next/navigation';
import { CreatorTestChatPage } from '@/components/creator-test/creator-test-chat';

/** 角色卡试聊：作者在编辑页切到「试聊」进来，只有卡主本人能打开。 */
export default function CreatorTestPage() {
  const { characterId } = useParams<{ characterId: string }>();
  return <CreatorTestChatPage key={characterId} characterId={characterId} />;
}

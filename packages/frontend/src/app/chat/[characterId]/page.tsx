'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useChatPage } from '@/hooks/use-chat-page';
import { ChatPageContent } from '@/components/chat/chat-page-content';

/** 高级卡的对话页按需加载，简洁卡不多下载代码；加载期间接着显示开屏的底色。 */
const AdvancedChatPage = dynamic(
  () => import('@/components/advanced-chat/advanced-chat-page').then((m) => m.AdvancedChatPage),
  { ssr: false, loading: () => <div className="dark fixed inset-0 z-40 bg-background" /> }
);

function ChatPage({ characterId }: { characterId: string }) {
  const model = useChatPage(characterId);
  return model.advanced ? <AdvancedChatPage model={model} /> : <ChatPageContent model={model} />;
}

export default function SelfHostedChatPage() {
  const { characterId } = useParams<{ characterId: string }>();
  return <ChatPage key={characterId} characterId={characterId} />;
}

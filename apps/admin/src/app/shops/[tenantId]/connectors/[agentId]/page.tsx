import type { Metadata } from 'next';
import { ConnectorPage } from '@/features/connectors/connector-page';

export const metadata: Metadata = { title: 'Connector' };

export default async function ShopConnectorPage({ params }: PageProps<'/shops/[tenantId]/connectors/[agentId]'>) {
  const { agentId } = await params;
  return <ConnectorPage agentId={agentId} />;
}

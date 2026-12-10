import Link from 'next/link';
import { CenteredPanel } from '@/components/app/centered-panel';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <CenteredPanel title="Page not found" description="There is nothing at this address.">
      <Button asChild variant="outline">
        <Link href="/">Go to your shops</Link>
      </Button>
    </CenteredPanel>
  );
}

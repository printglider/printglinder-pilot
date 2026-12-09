import Link from 'next/link';
import { CenteredCard } from '@/components/app/centered-card';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <CenteredCard title="Page not found" description="There is nothing at this address.">
      <Button asChild variant="outline">
        <Link href="/">Go to your shops</Link>
      </Button>
    </CenteredCard>
  );
}

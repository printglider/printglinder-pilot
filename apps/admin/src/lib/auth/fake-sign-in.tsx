'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { FAKE_USER_PATTERN, signInWithFakeUser } from './fake-auth';

const FakeSignInForm = z.object({ userId: z.string().trim().regex(FAKE_USER_PATTERN, 'Letters, numbers, - and _ only.') });

/** The local sign-in: type which seeded user you are (D-111). Clerk's <SignIn /> takes its place in production. */
export function FakeSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const form = useForm({ resolver: zodResolver(FakeSignInForm), defaultValues: { userId: 'dev_owner' } });

  const submit = form.handleSubmit(({ userId }) => {
    signInWithFakeUser(userId);
    onSignedIn();
  });

  return (
    <Form {...form}>
      <form onSubmit={submit} className="grid gap-4">
        <p className="text-muted-foreground text-sm">
          Local development login: type the id of a seeded user. The real login (Clerk) arrives before production.
        </p>
        <FormField
          control={form.control}
          name="userId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>User id (auth_provider_id)</FormLabel>
              <FormControl>
                <Input autoComplete="username" autoFocus {...field} />
              </FormControl>
              <FormDescription>dev_owner is the owner of the sample shop.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit">Sign in</Button>
      </form>
    </Form>
  );
}

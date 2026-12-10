'use client';

import type * as React from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

/** The action of a toast (Undo, Add prices): light teal text on the navy toast, as in the canvas. */
const TOAST_ACTION_STYLE: React.CSSProperties = { background: 'transparent', color: '#7fe0e2', fontWeight: 600, fontSize: 14 };

function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      style={
        {
          '--normal-bg': 'var(--foreground)',
          '--normal-text': '#ffffff',
          '--normal-border': 'transparent',
          '--success-bg': 'var(--foreground)',
          '--success-text': '#ffffff',
          '--success-border': 'transparent',
          '--info-bg': 'var(--foreground)',
          '--info-text': '#ffffff',
          '--info-border': 'transparent',
          '--warning-bg': 'var(--foreground)',
          '--warning-text': '#ffffff',
          '--warning-border': 'transparent',
          '--error-bg': 'var(--destructive)',
          '--error-text': '#ffffff',
          '--error-border': 'transparent',
        } as React.CSSProperties
      }
      {...props}
      toastOptions={{ actionButtonStyle: TOAST_ACTION_STYLE, ...props.toastOptions }}
    />
  );
}

export { Toaster };

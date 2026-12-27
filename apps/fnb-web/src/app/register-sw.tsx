'use client';

import { useEffect } from 'react';
import { getUser } from '@/lib/api';

export function RegisterSw() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js').then((reg) => {
      const user = getUser();
      const account = user ? `${user.tenantId}:${user.id}` : 'anon';
      const previous = sessionStorage.getItem('fnb_sw_account');
      if (previous && previous !== account) {
        reg.active?.postMessage({ type: 'CLEAR' });
      }
      sessionStorage.setItem('fnb_sw_account', account);
      reg.active?.postMessage({ type: 'ACCOUNT', account });
      void navigator.serviceWorker.ready.then((ready) => {
        ready.active?.postMessage({ type: 'ACCOUNT', account });
      });
    });
  }, []);
  return null;
}

"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { roleHome } from '@/lib/roleHome';
import AuthLoadingSpinner from '@/components/auth/AuthLoadingSpinner';

/** Old "Dashboard" links land here; send each role to its own home page. */
export default function DashboardPage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    router.replace(isAuthenticated && user ? roleHome(user.role) : '/login');
  }, [isAuthenticated, isLoading, user, router]);

  return <AuthLoadingSpinner />;
}

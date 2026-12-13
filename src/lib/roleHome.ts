/** Where each role lands after login, and what "Dashboard" links point to. */
export function roleHome(role: string | undefined | null): string {
  if (role === 'admin') return '/admin/dashboard';
  if (role === 'subscriber') return '/sae/exam';
  return '/publisher/dashboard';
}

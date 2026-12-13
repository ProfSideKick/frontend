"use client";

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from 'next-themes';
import {
  LayoutDashboard, Users, BarChart2, LogOut, UserCircle,
  Layers, ShieldCheck, Star, Menu, X, Sun, Moon,
  CreditCard, ClipboardList, Library, GraduationCap,
} from 'lucide-react';

// ─── nav item types ──────────────────────────────────────────────────────────

export interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  /** Optional one-line hint shown under the label. */
  description?: string;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export type SidebarConfig = (NavItem | NavSection)[];

// ─── role-specific nav configs ───────────────────────────────────────────────

const ICON = 20;

export const publisherNav: SidebarConfig = [
  {
    label: 'Dashboard',
    href: '/publisher/dashboard',
    icon: <LayoutDashboard size={ICON} />,
    description: 'Overview of your assessments',
  },
  {
    label: 'Self Assessment Exam',
    href: '/publisher/sae',
    icon: <ClipboardList size={ICON} />,
    description: 'Students, links and grading',
  },
  {
    label: 'Reference Library',
    href: '/publisher/sae/library',
    icon: <Library size={ICON} />,
    description: 'Answer keys and rubrics',
  },
];

export const subscriberNav: SidebarConfig = [
  {
    label: 'Self Assessment Exam',
    href: '/sae/exam',
    icon: <ClipboardList size={ICON} />,
    description: 'Submit and view your exams',
  },
  {
    label: 'Profile',
    href: '/subscriber/profile',
    icon: <UserCircle size={ICON} />,
    description: 'Your account details',
  },
];

export const adminNav: SidebarConfig = [
  { label: 'Overview', href: '/admin/dashboard', icon: <LayoutDashboard size={ICON} /> },
  {
    label: 'Assessments',
    items: [
      {
        label: 'Self Assessment Exams',
        href: '/admin/sae',
        icon: <GraduationCap size={ICON} />,
        description: 'Professors and their students',
      },
    ],
  },
  {
    label: 'Users',
    items: [
      { label: 'Publishers',  href: '/admin/publishers',  icon: <ShieldCheck size={ICON} /> },
      { label: 'Subscribers', href: '/admin/subscribers', icon: <Users size={ICON} /> },
    ],
  },
  {
    label: 'Content',
    items: [
      { label: 'Templates',   href: '/admin/templates',   icon: <Layers size={ICON} /> },
      { label: 'Marketplace', href: '/admin/marketplace', icon: <Star size={ICON} /> },
    ],
  },
  {
    label: 'Insights',
    items: [
      { label: 'Analytics', href: '/admin/analytics', icon: <BarChart2 size={ICON} /> },
      { label: 'Credits',   href: '/admin/billing',   icon: <CreditCard size={ICON} /> },
    ],
  },
];

// ─── helpers ─────────────────────────────────────────────────────────────────

function isSection(item: NavItem | NavSection): item is NavSection {
  return 'items' in item;
}

// ─── sidebar theme toggle ────────────────────────────────────────────────────

function SidebarThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="w-full h-11 rounded-lg" aria-hidden="true" />;
  }

  const isDark = resolvedTheme === "dark";

  return (
    <button
      type="button"
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm text-gray-300 hover:text-white hover:bg-gray-800 rounded-lg transition-colors mb-3"
    >
      {isDark ? <Sun size={18} /> : <Moon size={18} />}
      <span>{isDark ? "Light Mode" : "Dark Mode"}</span>
    </button>
  );
}

// ─── nav link ────────────────────────────────────────────────────────────────

function NavLink({ item, active, onClick }: { item: NavItem; active: boolean; onClick: () => void }) {
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`
        group flex items-center gap-3.5 px-3 py-3 min-h-[52px] rounded-xl transition-colors
        ${active
          ? 'bg-blue-600 text-white shadow-md shadow-blue-900/40'
          : 'text-gray-200 hover:bg-gray-800 hover:text-white'}
      `}
    >
      <span
        className={`
          flex items-center justify-center w-10 h-10 rounded-lg flex-shrink-0 transition-colors
          ${active ? 'bg-white/20 text-white' : 'bg-gray-800 text-blue-300 group-hover:bg-gray-700'}
        `}
      >
        {item.icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold leading-tight">{item.label}</span>
        {item.description && (
          <span className={`block text-xs mt-0.5 truncate ${active ? 'text-blue-100' : 'text-gray-400'}`}>
            {item.description}
          </span>
        )}
      </span>
    </Link>
  );
}

// ─── sidebar ─────────────────────────────────────────────────────────────────

interface SidebarProps {
  nav: SidebarConfig;
  open: boolean;
  onClose: () => void;
}

function Sidebar({ nav, open, onClose }: SidebarProps) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const { user, logout } = useAuth();

  const matches = (href: string) => pathname === href || pathname.startsWith(href + '/');
  // When nested items both match (e.g. /publisher/sae and /publisher/sae/library),
  // only the most specific one is highlighted.
  const allHrefs = nav.flatMap((entry) => (isSection(entry) ? entry.items : [entry]).map((i) => i.href));
  const isActive = (href: string) =>
    matches(href) && !allHrefs.some((other) => other.length > href.length && other.startsWith(href) && matches(other));

  const handleLogout = async () => {
    await logout();
    router.push('/');
  };

  return (
    <>
      {open && (
        <div className="fixed inset-0 bg-black/40 z-20 lg:hidden" onClick={onClose} />
      )}

      <aside
        className={`
          fixed top-0 left-0 h-full w-72 bg-gray-900 text-white flex flex-col z-30
          transform transition-transform duration-200 ease-in-out
          ${open ? 'translate-x-0' : '-translate-x-full'}
          lg:translate-x-0 lg:static lg:z-auto
        `}
      >
        {/* Logo */}
        <div className="flex items-center justify-between h-16 px-5 border-b border-gray-700 flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <Image
              src="/images/logo.png"
              alt="ProfSidekick"
              width={34}
              height={34}
              className="rounded-full object-contain"
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
            <span className="font-bold text-lg">ProfSidekick</span>
          </div>
          <button className="lg:hidden text-gray-400 hover:text-white" onClick={onClose} aria-label="Close navigation menu">
            <X size={22} />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto py-5 px-3 space-y-1.5">
          {nav.map((entry, i) => {
            if (!isSection(entry)) {
              return (
                <NavLink key={entry.href} item={entry} active={isActive(entry.href)} onClick={onClose} />
              );
            }
            return (
              <div key={i} className="space-y-1.5">
                <p className="px-3 pt-5 pb-1 text-xs font-semibold text-gray-400 uppercase tracking-wider">
                  {entry.label}
                </p>
                {entry.items.map((item) => (
                  <NavLink key={item.href} item={item} active={isActive(item.href)} onClick={onClose} />
                ))}
              </div>
            );
          })}
        </nav>

        {/* User card */}
        <div className="flex-shrink-0 border-t border-gray-700 p-4">
          <SidebarThemeToggle />
          <div className="flex items-center gap-3 mb-3 px-1">
            <div className="w-10 h-10 rounded-full bg-blue-600 flex items-center justify-center font-semibold text-sm flex-shrink-0">
              {user?.firstName?.[0]}{user?.lastName?.[0]}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{user?.firstName} {user?.lastName}</p>
              <p className="text-xs text-gray-400 capitalize">{user?.role}</p>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 text-sm text-gray-300 hover:text-red-400 hover:bg-gray-800 rounded-lg transition-colors"
          >
            <LogOut size={18} />
            Sign Out
          </button>
        </div>
      </aside>
    </>
  );
}

// ─── main layout ─────────────────────────────────────────────────────────────

interface DashboardLayoutProps {
  nav: SidebarConfig;
  children: React.ReactNode;
  title?: string;
}

export default function DashboardLayout({ nav, children, title }: DashboardLayoutProps) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Close the mobile drawer whenever the route changes
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-950 overflow-hidden">
      <Sidebar nav={nav} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-16 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex items-center px-4 lg:px-6 gap-4 flex-shrink-0">
          <button
            className="lg:hidden text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation menu"
          >
            <Menu size={24} />
          </button>
          {title && (
            <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h1>
          )}
        </header>
        <main className="flex-1 overflow-y-auto p-4 lg:p-6 bg-gray-50 dark:bg-gray-950">
          {children}
        </main>
      </div>
    </div>
  );
}

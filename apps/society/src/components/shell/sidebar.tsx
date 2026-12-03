'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

type NavItem = { name: string; href: string; icon: ReactNode };

const iconProps = {
  'aria-hidden': true,
  focusable: false,
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const navigation: NavItem[] = [
  {
    name: 'Dashboard',
    href: '/',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    name: 'Members',
    href: '/members',
    icon: (
      <svg {...iconProps}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    name: 'Minors',
    href: '/minors',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" />
      </svg>
    ),
  },
  {
    name: 'Share holdings',
    href: '/share-holdings',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 10h18M7 15h4" />
      </svg>
    ),
  },
  {
    name: 'Certificates',
    href: '/share-certificates',
    icon: (
      <svg {...iconProps}>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M14 3v4h4M9 12h6M9 16h6" />
      </svg>
    ),
  },
  {
    name: 'Form 15G/H',
    href: '/form-15-gh',
    icon: (
      <svg {...iconProps}>
        <path d="M6 3h9l3 3v15H6z" />
        <path d="M14 3v4h4M9 11h6M9 15h6" />
      </svg>
    ),
  },
  {
    name: 'Branches',
    href: '/branches',
    icon: (
      <svg {...iconProps}>
        <path d="M3 21h18M5 21V5l7-3 7 3v16M9 21v-4h6v4M9 9h.01M15 9h.01M9 13h.01M15 13h.01" />
      </svg>
    ),
  },
  {
    name: 'Users',
    href: '/users',
    icon: (
      <svg {...iconProps}>
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    name: 'Savings schemes',
    href: '/savings/schemes',
    icon: (
      <svg {...iconProps}>
        <path d="M12 3v18M5 7h14M5 17h14" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    name: 'Savings accounts',
    href: '/savings/accounts',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 10h18M7 15h4" />
      </svg>
    ),
  },
  {
    name: 'Chart of accounts',
    href: '/settings/accounts',
    icon: (
      <svg {...iconProps}>
        <path d="M4 5h16v4H4zM4 11h16v4H4zM4 17h16v3H4z" />
        <path d="M8 5v4M8 11v4M8 17v3" />
      </svg>
    ),
  },
  {
    name: 'Financial rules',
    href: '/settings/rules',
    icon: (
      <svg {...iconProps}>
        <path d="M12 3 4 6v6c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V6l-8-3Z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    name: 'Audit log',
    href: '/settings/audit',
    icon: (
      <svg {...iconProps}>
        <path d="M8 3h8l4 4v14H4V3zM16 3v4h4M8 12h8M8 16h8" />
      </svg>
    ),
  },
  {
    name: 'Import members',
    href: '/settings/import',
    icon: (
      <svg {...iconProps}>
        <path d="M12 3v12M8 11l4 4 4-4M4 17v3h16v-3" />
      </svg>
    ),
  },
  {
    name: 'Settings',
    href: '/settings/roles',
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    ),
  },
];

/** Phase 1A navigation. Pages enforce their own permission and branch checks. */
export function Sidebar() {
  const pathname = usePathname() ?? '/';

  return (
    <aside
      data-shell-sidebar
      className="border-b border-brand-900 bg-brand-950 text-white md:w-64 md:shrink-0 md:border-b-0 md:border-r"
    >
      <div className="px-4 py-4 md:px-6 md:py-6">
        <Link href="/" className="inline-flex items-center gap-3 rounded-lg">
          <span
            aria-hidden="true"
            className="grid size-9 place-items-center rounded-lg bg-brand-700 text-sm font-bold text-white"
          >
            HS
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-semibold text-white">Hasiru Shanti</span>
            <span className="block text-xs text-brand-200">Cooperative Society</span>
          </span>
        </Link>
      </div>

      <nav aria-label="Main navigation" className="px-2 pb-3 md:px-3 md:pb-6">
        <ul className="flex flex-wrap gap-1 md:flex-col md:space-y-1 md:gap-0">
          {navigation.map((item) => {
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-brand-800 text-white'
                      : 'text-brand-100 hover:bg-brand-900 hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span>{item.name}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <p className="hidden px-6 text-xs text-brand-200 md:block">Staff console · Phase 1A</p>
    </aside>
  );
}

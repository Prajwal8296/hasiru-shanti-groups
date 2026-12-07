import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AppShell } from '../../src/components/shell/app-shell';
import { BranchSwitcher } from '../../src/components/shell/branch-switcher';
import { Sidebar } from '../../src/components/shell/sidebar';
import { Topbar } from '../../src/components/shell/topbar';
import { Button } from '../../src/components/ui/button';
import { Card } from '../../src/components/ui/card';
import { FormField } from '../../src/components/ui/form-field';
import { Input } from '../../src/components/ui/input';
import { Select } from '../../src/components/ui/select';
import { Table } from '../../src/components/ui/table';

const render = (node: ReactNode) => renderToStaticMarkup(node);
const user = { name: 'Demo Admin', email: 'demo@hasirushanti.in' };

describe('app shell markup', () => {
  it('links to Phase 1A savings routes inside a labelled navigation landmark', () => {
    const html = render(createElement(Sidebar));

    expect(html).toContain('aria-label="Main navigation"');
    for (const [name, href] of [
      ['Dashboard', '/'],
      ['Members', '/members'],
      ['Branches', '/branches'],
      ['Users', '/users'],
      ['Savings schemes', '/savings/schemes'],
      ['Savings accounts', '/savings/accounts'],
      ['Audit log', '/settings/audit'],
      ['Chart of accounts', '/settings/accounts'],
      ['Settings', '/settings/roles'],
    ]) {
      expect(html).toContain(`href="${href}"`);
      expect(html).toContain(`>${name}<`);
    }
  });

  it('locks the session from a native form and keeps sign out in its own form', () => {
    const topbar = render(createElement(Topbar, { user }));
    expect(topbar).toContain('action="/api/auth/lock"');
    expect(topbar).toContain('action="/api/auth/logout"');
    expect(topbar).toContain('action="/api/auth/logout-all"');
    expect(topbar).toContain('method="post"');
    expect(topbar).toContain('>Lock screen<');
    expect(topbar).toContain('>Sign out<');
    expect(topbar).toContain('>Sign out everywhere<');

    const switcher = render(createElement(BranchSwitcher, { branches: ['*', 'b-1'] }));
    expect(switcher).toContain('for="branch-switcher"');
    expect(switcher).toContain('Branch');
    expect(switcher).toContain('All branches');
    expect(switcher).toContain('value="b-1"');
  });

  it('provides a skip link and a main landmark around page content', () => {
    const html = render(
      createElement(AppShell, {
        user,
        branches: ['*'],
        children: createElement('p', null, 'Page content'),
      }),
    );

    expect(html).toContain('href="#main-content"');
    expect(html).toContain('Skip to main content');
    expect(html).toContain('id="main-content"');
    expect(html).toContain('Page content');
  });
});

describe('UI primitives', () => {
  it('renders semantic, labelled controls', () => {
    const formField = render(
      createElement(FormField, {
        id: 'member-name',
        label: 'Member name',
        hint: 'As on the passbook',
        children: createElement(Input, { id: 'member-name', name: 'memberName' }),
      }),
    );
    expect(formField).toContain('for="member-name"');
    expect(formField).toContain('Member name');
    expect(formField).toContain('id="member-name-hint"');
    expect(formField).toContain('As on the passbook');
    expect(formField).toContain('type="text"');

    const selectHtml = render(
      createElement(
        Select,
        { id: 'branch', name: 'branch' },
        createElement('option', { value: 'b-1' }, 'Main branch'),
      ),
    );
    expect(selectHtml).toContain('<select');
    expect(selectHtml).toContain('Main branch');

    const buttonHtml = render(createElement(Button, { type: 'submit' }, 'Save'));
    expect(buttonHtml).toContain('type="submit"');
    expect(buttonHtml).toContain('>Save<');
  });

  it('uses a semantic table with a caption and a card container', () => {
    const table = render(
      createElement(
        Table,
        { caption: 'Branches' },
        createElement(
          'thead',
          null,
          createElement('tr', null, createElement('th', null, 'Name')),
        ),
      ),
    );
    expect(table).toContain('<table');
    expect(table).toContain('<caption');
    expect(table).toContain('>Branches<');
    expect(render(createElement(Card, null, 'Card content'))).toContain('Card content');
  });
});

describe('global focus styles', () => {
  it('defines a high-contrast focus ring for keyboard users', () => {
    const css = readFileSync(
      fileURLToPath(new URL('../../src/app/globals.css', import.meta.url)),
      'utf8',
    );
    expect(css).toContain("@import 'tailwindcss'");
    expect(css).toMatch(/:focus-visible\s*\{/);
    expect(css).toMatch(/outline:\s*3px solid/);
  });
});

import { entities } from '../config/entities';

export type Locale = 'kn' | 'en' | 'hi';
export const locales: Locale[] = ['kn', 'en', 'hi'];

export const SHARED_PAGES = [
  'privacy',
  'terms',
  'accessibility',
  'cookie-policy',
  'verify',
  'grievance',
  'contact',
  'notices',
  'documents',
] as const;

export const ENTITY_SUBPAGES = ['about', 'governance', 'services', 'rates', 'schemes', 'careers'] as const;

/** Base paths whose translation is not ready. No hreflang is emitted for those locales. */
export const UNTRANSLATED: Record<string, Locale[]> = {
  'cooperative/rates': ['hi'],
};

export function localizedPath(path: string, locale: Locale): string {
  const clean = path.replace(/^\/+|\/+$/g, '');
  if (locale === 'kn') return clean ? `/${clean}` : '/';
  return clean ? `/${locale}/${clean}` : `/${locale}/`;
}

export function parsePathname(pathname: string): { locale: Locale; base: string } {
  const clean = pathname.replace(/^\/+|\/+$/g, '');
  const [first, ...rest] = clean.split('/');
  if ((first === 'en' || first === 'hi') && rest.length > 0) {
    return { locale: first, base: rest.join('/') };
  }
  if ((first === 'en' || first === 'hi') && rest.length === 0) {
    return { locale: first, base: '' };
  }
  return { locale: 'kn', base: clean };
}

export function availableLocales(base: string): Locale[] {
  const missing = UNTRANSLATED[base] ?? [];
  return locales.filter((locale) => !missing.includes(locale));
}

export function staticPagePaths(): string[] {
  const paths: string[] = [];
  const add = (path: string) => {
    if (!paths.includes(path)) paths.push(path);
  };

  for (const page of SHARED_PAGES) add(page);
  for (const entity of entities) {
    for (const subpage of ENTITY_SUBPAGES) add(`${entity.slug}/${subpage}`);
  }
  for (const locale of ['en', 'hi'] as const) {
    add(locale);
    for (const page of SHARED_PAGES) add(`${locale}/${page}`);
    for (const entity of entities) {
      add(`${locale}/${entity.slug}`);
      for (const subpage of ENTITY_SUBPAGES) add(`${locale}/${entity.slug}/${subpage}`);
    }
  }
  return paths;
}

export function pageTitle(base: string, locale: Locale): string {
  const [first, second] = base.split('/');
  const entity = entities.find((item) => item.slug === first);
  if (entity && !second) return entity.legalName;
  if (entity && second) {
    const label = second.charAt(0).toUpperCase() + second.slice(1);
    return `${label} — ${entity.legalName}`;
  }
  const label = first ? first.charAt(0).toUpperCase() + first.slice(1) : 'Hasiru Shanti Groups';
  return locale === 'kn' ? label : `${label} — Hasiru Shanti Groups`;
}

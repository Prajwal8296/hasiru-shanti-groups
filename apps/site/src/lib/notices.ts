import type { Notice } from '../content.config';
import type { Locale } from './routing';

/** Placeholder grouping used until Task 8 adds the full filterNotices helper. */
export function groupNoticesByEntity(notices: Notice[]): Record<string, Notice[]> {
  return notices.reduce<Record<string, Notice[]>>((groups, notice) => {
    (groups[notice.entity] ??= []).push(notice);
    return groups;
  }, {});
}

export function noticesForLocale(notices: Notice[], locale: Locale): Notice[] {
  return notices.filter((notice) => notice.locale === locale);
}

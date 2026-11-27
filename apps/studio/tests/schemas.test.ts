import { describe, it, expect } from 'vitest';
import { entityType } from '../schemaTypes/entity';
import { pageType } from '../schemaTypes/page';
import { noticeType } from '../schemaTypes/notice';

const fieldNames = (type: { fields: { name: string }[] }) => type.fields.map((f) => f.name);

describe('Sanity schema types', () => {
  it('entity type carries the legal identity fields', () => {
    expect(fieldNames(entityType)).toEqual([
      'slug',
      'legalName',
      'registrationNo',
      'registrationAuthority',
      'regulator',
      'registeredAddress',
      'phone',
      'grievanceOfficer',
      'inbox',
      'accentColour',
      'nav',
      'disclaimer',
    ]);
  });

  it('page type allows a shared page and restricts locale', () => {
    const fields = pageType.fields as {
      name: string;
      type: string;
      options?: { list?: string[] };
      validation?: unknown;
    }[];
    const entity = fields.find((field) => field.name === 'entity');
    expect(entity?.validation).toBeDefined();
    const locale = fields.find((field) => field.name === 'locale');
    expect(locale?.options?.list).toEqual(['kn', 'en', 'hi']);
  });

  it('entity slug is a Sanity slug so entity desks can filter by it', () => {
    const slug = entityType.fields.find((field) => field.name === 'slug') as { type: string };
    expect(slug.type).toBe('slug');
  });

  it('notice type has the fields the site renders', () => {
    expect(fieldNames(noticeType)).toEqual([
      'title',
      'entity',
      'date',
      'pinned',
      'body',
      'attachment',
      'locale',
    ]);
  });
});

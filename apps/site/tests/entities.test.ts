import { describe, it, expect } from 'vitest';
import { entities, getEntity, sitePolicy } from '../src/config/entities';
import { entitySchema, noticeSchema } from '../src/content.config';

describe('entity config', () => {
  it('has exactly three entities with unique slugs', () => {
    const slugs = entities.map((entity) => entity.slug);
    expect(slugs).toEqual(['cooperative', 'trust', 'company']);
    expect(new Set(slugs).size).toBe(3);
  });

  it('gives every entity a non-empty legal identity', () => {
    for (const entity of entities) {
      expect(entity.legalName.length).toBeGreaterThan(0);
      expect(entity.registrationNo.length).toBeGreaterThan(0);
      expect(entity.grievanceOfficer.length).toBeGreaterThan(0);
      expect(entity.inbox.length).toBeGreaterThan(0);
    }
  });

  it('looks up an entity by slug and returns undefined for unknown slugs', () => {
    expect(getEntity('trust')?.slug).toBe('trust');
    expect(getEntity('unknown')).toBeUndefined();
  });

  it('rejects an incomplete entity payload and an incomplete notice payload', () => {
    expect(entitySchema.safeParse({ slug: 'x' }).success).toBe(false);
    expect(noticeSchema.safeParse({ title: 'Notice' }).success).toBe(false);
  });

  it('defaults the deposit-insurance policy to false', () => {
    expect(sitePolicy.verifiedDepositInsurance).toBe(false);
  });
});

import { describe, it, expect } from 'vitest';
import { routeEnquiry } from '../src/lib/contact-routing';
import { entities } from '../src/config/entities';

describe('contact routing', () => {
  it('maps each entity slug to its own inbox', () => {
    const inboxes = entities.map((entity) => routeEnquiry(entity.slug));
    expect(inboxes).toEqual(entities.map((entity) => entity.inbox));
    expect(new Set(inboxes).size).toBe(3);
  });

  it('throws for an unknown entity slug', () => {
    expect(() => routeEnquiry('unknown')).toThrow('Unknown entity');
  });
});

import { getEntity } from '../config/entities';

/** Returns the inbox for the legal entity that owns an enquiry. */
export function routeEnquiry(slug: string): string {
  const entity = getEntity(slug);
  if (!entity) throw new Error('Unknown entity');
  return entity.inbox;
}

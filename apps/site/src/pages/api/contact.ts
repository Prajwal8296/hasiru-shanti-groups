import type { APIRoute } from 'astro';
import { routeEnquiry } from '../../lib/contact-routing';
import { allowRequest } from '../../lib/rate-limit';

export const prerender = false;

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const allowedEntities = new Set(['cooperative', 'trust', 'company']);

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  let data: Record<string, unknown>;
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const origin = request.headers.get('origin');
    const expected = process.env.SITE_URL
      ? new URL(process.env.SITE_URL).origin
      : new URL(request.url).origin;
    if (!origin || new URL(origin).origin !== expected) {
      return json({ error: 'Invalid origin' }, 403);
    }
  }
  try {
    data = contentType.includes('application/x-www-form-urlencoded')
      ? Object.fromEntries(new URLSearchParams(await request.text()))
      : (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid request' }, 400);
  }
  if (data.consent === 'true') data.consent = true;

  const entity = data.entity;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const email = typeof data.email === 'string' ? data.email.trim() : '';
  const message = typeof data.message === 'string' ? data.message.trim() : '';

  if (
    typeof entity !== 'string' ||
    !allowedEntities.has(entity) ||
    !name ||
    !emailPattern.test(email) ||
    !message ||
    data.consent !== true
  ) {
    return json({ error: 'Invalid request' }, 400);
  }

  // Cloudflare supplies the real visitor IP; fall back to the socket address.
  const visitorIp = request.headers.get('cf-connecting-ip') || clientAddress;
  if (!allowRequest(visitorIp)) {
    return json({ error: 'Too many requests' }, 429);
  }

  const inbox = routeEnquiry(entity);
  const submittedAt = new Date().toISOString();
  const body = [
    `Entity: ${entity}`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Submitted: ${submittedAt}`,
    'Consent: affirmative consent was given for this enquiry.',
    `Purpose: responding to this enquiry about the ${entity} section.`,
    '',
    message,
  ].join('\n');

  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey) {
    const sent = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: process.env.CONTACT_FROM_EMAIL || 'site@hasirushanti.example',
        to: [inbox],
        subject: `Website enquiry — ${entity}`,
        text: body,
      }),
    });
    if (!sent.ok) return json({ error: 'Delivery failed' }, 500);
  } else {
    console.info(`[contact] ${entity} enquiry to ${inbox}\n${body}`);
  }

  // A plain HTML form submission gets a rendered acknowledgement instead of JSON.
  if (
    contentType.includes('application/x-www-form-urlencoded') &&
    (request.headers.get('accept') ?? '').includes('text/html')
  ) {
    return new Response(null, { status: 303, headers: { Location: '/contact/?sent=1' } });
  }

  return json({ ok: true }, 200);
};

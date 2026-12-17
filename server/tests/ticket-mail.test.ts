import { describe, it, expect, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: send }) } }));
vi.mock('../src/config/env', () => ({
  env: { SMTP_HOST: 'h', SMTP_USER: 'u', MAIL_FROM: 'a@example.com', FRONTEND_URL: 'https://app.example.com/' },
}));

import { sendTicketEmail } from '../src/modules/mail/mail.service';

describe('ticket email', () => {
  it('escapes user text and links to the ticket', async () => {
    await sendTicketEmail('b@example.com', {
      subject: 's', intro: 'i', rows: [['Title', '<img src=x>']], description: '<script>x</script>', ticketId: 't1',
    });
    const { html, text } = send.mock.calls[0]![0];
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('https://app.example.com/ticketing?ticket=t1');
    expect(text).toContain('Title: <img src=x>');
  });
});

vi.mock('../src/config/database', () => ({ prisma: {} }));
const { escalationRecipients } = await import('../src/modules/ticketing/services/escalationMail');

describe('escalation recipients', () => {
  it('adds the support mailbox to the admins without duplicates', () => {
    expect(escalationRecipients(['A@x.com', 'support@banihal.in'], 'Support@banihal.in'))
      .toEqual(['a@x.com', 'support@banihal.in']);
  });
});

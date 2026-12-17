import { describe, it, expect, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: send }) } }));
vi.mock('../src/config/env', () => ({
  env: { SMTP_HOST: 'h', SMTP_USER: 'u', MAIL_FROM: 'a@example.com', FRONTEND_URL: 'https://app.example.com/' },
}));

import { sendTicketEmail, sendTicketStatusEmail } from '../src/modules/mail/mail.service';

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

  it('carries details, status, latest comment and time of update on a status mail', async () => {
    send.mockClear();
    await sendTicketStatusEmail('b@example.com', {
      ticketNumber: 'TKT-ACME-001', title: 'VPN', oldStatus: 'To Do', newStatus: 'In Progress',
      priority: 'high', description: 'Tunnel down', ticketId: 't1',
      latestComment: { author: { name: 'Sam' }, content: '<b>on it</b>', createdAt: '2026-01-01T00:00:00Z' },
    });
    const { html, text } = send.mock.calls[0]![0];
    for (const part of ['TKT-ACME-001', 'Status: In Progress', 'Tunnel down', 'Sam, 01', '05:30', 'Time of update: ']) {
      expect(text).toContain(part);
    }
    expect(html).not.toContain('<b>on it');
  });
});

vi.mock('../src/config/database', () => ({ prisma: {} }));
const { escalationRecipients, escalationContent } = await import('../src/modules/ticketing/services/escalationMail');

describe('escalation recipients', () => {
  it('sends the support mailbox the short version and administrators the full one', () => {
    const full = { subject: 'S', title: 'VPN', description: 'd', rows: [['Ticket', 'T1'], ['Title', 'VPN'], ['Requested by', 'r'], ['Branch', 'b'], ['On-site support', 'No']] as [string, string][] };
    expect(escalationContent('support@banihal.in', 'Support@banihal.in', full)).toEqual({ subject: 'S', rows: [['Ticket', 'T1']] });
    expect(escalationContent('a@x.com', 'support@banihal.in', full)).toEqual({ subject: 'S: VPN', rows: full.rows, description: 'd' });
  });

  it('adds the support mailbox to the admins without duplicates', () => {
    expect(escalationRecipients(['A@x.com', 'support@banihal.in'], 'Support@banihal.in'))
      .toEqual(['a@x.com', 'support@banihal.in']);
  });
});

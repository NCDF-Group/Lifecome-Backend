import { escapeHtml, renderEmailLayout } from '../../common/email/templates';
import type { UpdateCategory } from './patient-preferences.service';

/**
 * Emails to patients about their account. They never carry clinical detail (no test names, symptoms,
 * results or message text): each says that something is ready or coming up and links to the app, where
 * the patient signs in to see it (blueprint §15, "no unnecessary clinical detail").
 */

export type VisitKind = 'gp_appointment' | 'wellbeing_session' | 'care_visit' | 'health_check';

export type PatientEmail =
  | { template: 'patient.appointment_reminder'; data: { kind: VisitKind; startsAt: string; path: string } }
  | { template: 'patient.team_message'; data: { path: string } }
  | { template: 'patient.order_update'; data: { orderNumber: string; status: 'dispatched' | 'delivered' | 'cancelled' | 'refunded'; refunded?: boolean; path: string } }
  | { template: 'patient.policy_update'; data: { providerName: string; decision: 'verified' | 'rejected'; path: string } };

export type PatientEmailTemplate = PatientEmail['template'];

/** Which "Stay informed" switch each email answers to */
export const EMAIL_CATEGORY: Record<PatientEmailTemplate, UpdateCategory> = {
  'patient.appointment_reminder': 'appointmentReminders',
  'patient.team_message': 'teamMessages',
  'patient.order_update': 'orderUpdates',
  'patient.policy_update': 'policyUpdates',
};

export const PATIENT_EMAIL_TEMPLATES = Object.keys(EMAIL_CATEGORY) as PatientEmailTemplate[];

const CATEGORY_NAMES: Record<UpdateCategory, string> = {
  appointmentReminders: 'appointment reminders',
  teamMessages: 'messages from your team',
  orderUpdates: 'order updates',
  policyUpdates: 'policy updates',
};

const VISIT_NAMES: Record<VisitKind, string> = {
  gp_appointment: 'GP appointment',
  wellbeing_session: 'wellbeing session',
  care_visit: 'care visit',
  health_check: 'health check appointment',
};

const TIME_ZONE = 'Europe/London';
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TIME_ZONE });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TIME_ZONE });

function button(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin: 8px 0 4px 0;"><tr><td style="border-radius:10px; background-color:#0667B8;">
    <a href="${escapeHtml(href)}" style="display:inline-block; padding: 12px 22px; font-size:15px; font-weight:700; color:#FFFFFF; text-decoration:none;">${label}</a>
  </td></tr></table>`;
}

const paragraph = (html: string) => `<p style="margin:0 0 16px 0;">${html}</p>`;

export function renderPatientEmail(email: PatientEmail, appUrl: string): { subject: string; html: string } {
  const link = (path: string) => `${appUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const footerNote = `You're receiving this because ${CATEGORY_NAMES[EMAIL_CATEGORY[email.template]]} are switched on for your LifeCome account. You can turn them off in Profile &gt; Notifications.`;

  switch (email.template) {
    case 'patient.appointment_reminder': {
      const startsAt = new Date(email.data.startsAt);
      const visit = VISIT_NAMES[email.data.kind];
      const when = `${dayFormat.format(startsAt)} at ${timeFormat.format(startsAt)}`;
      return {
        subject: `Reminder: your ${visit} on ${dayFormat.format(startsAt)}`,
        html: renderEmailLayout({
          previewText: `Your ${visit} is on ${when}.`,
          heading: `Your ${visit} is coming up`,
          bodyHtml:
            paragraph(`This is a reminder that you have a ${visit} on <strong style="color:#0B2540;">${when}</strong> (UK time).`) +
            paragraph('Sign in to your account for the details and anything you need to prepare. If you can no longer attend, you can cancel or rebook there.') +
            button(link(email.data.path), 'View details'),
          footerNote,
        }),
      };
    }
    case 'patient.team_message':
      return {
        subject: 'You have a new message from your LifeCome team',
        html: renderEmailLayout({
          previewText: 'Your team has replied to you.',
          heading: 'You have a new message',
          bodyHtml:
            paragraph('Your LifeCome team has replied to you. For your privacy, the message is only shown in your account.') +
            button(link(email.data.path), 'Read your message'),
          footerNote,
        }),
      };
    case 'patient.order_update': {
      const order = escapeHtml(email.data.orderNumber);
      const lines = {
        dispatched: { subject: `Your order ${order} is on its way`, heading: 'Your order is on its way', body: `Your order <strong style="color:#0B2540;">${order}</strong> has been dispatched. You can follow its delivery in your account.` },
        delivered: { subject: `Your order ${order} has been delivered`, heading: 'Your order has been delivered', body: `Your order <strong style="color:#0B2540;">${order}</strong> has been delivered. If anything isn't right, you can request a return from your account.` },
        cancelled: {
          subject: `Your order ${order} has been cancelled`,
          heading: 'Your order has been cancelled',
          body: `Your order <strong style="color:#0B2540;">${order}</strong> has been cancelled.${email.data.refunded ? ' Your payment has been refunded to the card you paid with. Your bank may take a few working days to show it.' : ''}`,
        },
        refunded: { subject: `A refund for order ${order}`, heading: 'Your refund is on its way', body: `We've refunded your return for order <strong style="color:#0B2540;">${order}</strong> to the card you paid with. Your bank may take a few working days to show it.` },
      }[email.data.status];
      return {
        subject: lines.subject,
        html: renderEmailLayout({ previewText: lines.heading, heading: lines.heading, bodyHtml: paragraph(lines.body) + button(link(email.data.path), 'View your order'), footerNote }),
      };
    }
    case 'patient.policy_update': {
      const provider = escapeHtml(email.data.providerName);
      const verified = email.data.decision === 'verified';
      return {
        subject: verified ? `Your ${provider} policy has been verified` : `We couldn't verify your ${provider} policy`,
        html: renderEmailLayout({
          previewText: verified ? 'Your policy is now verified.' : 'Your policy needs attention.',
          heading: verified ? 'Your policy has been verified' : "We couldn't verify your policy",
          bodyHtml:
            paragraph(
              verified
                ? `Your <strong style="color:#0B2540;">${provider}</strong> policy has been verified with your insurer. You can now ask us to check cover for a service before you book.`
                : `We couldn't verify your <strong style="color:#0B2540;">${provider}</strong> policy with your insurer. Please check the details in your account, or message insurance support for help.`,
            ) + button(link(email.data.path), 'View your policy'),
          footerNote,
        }),
      };
    }
  }
}

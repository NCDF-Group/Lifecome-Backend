import type { StaffInvitationPreview } from '../staff/staff.service';

const MESSAGES = {
  invalid: 'This invitation link is not valid. Ask your administrator to send a new link.',
  expired: 'This invitation link has expired. Ask your administrator to send a new link.',
  revoked: 'This invitation was withdrawn. Ask your administrator to send a new link.',
  accepted: 'This invitation has already been used. You can now sign in with your new password.',
} as const;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

export function renderStaffInvitePage(preview: StaffInvitationPreview, token?: string): string {
  const content = preview.ok
    ? `
        <p class="intro">${escapeHtml(preview.fullName)}, you were invited as <strong>${escapeHtml(preview.role)}</strong>.</p>
        <p class="sub">Create a new password to activate your account. This link expires in 3 minutes.</p>
        <form id="invite-form" data-accept-url="/api/v1/admin/auth/invites/${encodeURIComponent(token ?? '')}/accept">
          <label for="new-password">New password</label>
          <input id="new-password" name="newPassword" type="password" minlength="10" maxlength="200" autocomplete="new-password" required />
          <label for="confirm-password">Confirm new password</label>
          <input id="confirm-password" name="confirmPassword" type="password" minlength="10" maxlength="200" autocomplete="new-password" required />
          <button class="show-password" id="show-password" type="button">Show passwords</button>
          <p class="hint">Use at least 10 characters. Your temporary password will stop working once you set this password.</p>
          <p class="message error" id="form-error" role="alert" hidden></p>
          <button class="primary" id="submit-button" type="submit">Set password</button>
        </form>
        <div class="success" id="setup-success" role="status" hidden>
          <h2>Password set</h2>
          <p>Your account is ready. You can now sign in with your email and the new password you created.</p>
          <p><strong>${escapeHtml(preview.email)}</strong></p>
        </div>
      `
    : `
        <h1>Invitation unavailable</h1>
        <p class="sub">${MESSAGES[preview.reason]}</p>
      `;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>${preview.ok ? 'Set up your LifeCome account' : 'Invitation unavailable'}</title>
    <link rel="stylesheet" href="/api/v1/admin/auth/invites/client.css" />
    <script src="/api/v1/admin/auth/invites/client.js" defer></script>
  </head>
  <body>
    <main class="card">
      <div class="brand"><img src="https://admin.lifecomelive.com/brand/lifecome-health-mark.svg" alt="" width="36" height="34" /><span>LifeCome Health</span></div>
      ${content}
    </main>
  </body>
</html>`;
}

export const STAFF_INVITE_CLIENT_JS = `
(() => {
  const form = document.querySelector('#invite-form');
  if (!form) return;
  const password = document.querySelector('#new-password');
  const confirmPassword = document.querySelector('#confirm-password');
  const error = document.querySelector('#form-error');
  const showButton = document.querySelector('#show-password');
  const submitButton = document.querySelector('#submit-button');
  const success = document.querySelector('#setup-success');

  showButton.addEventListener('click', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    confirmPassword.type = show ? 'text' : 'password';
    showButton.textContent = show ? 'Hide passwords' : 'Show passwords';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (password.value !== confirmPassword.value) {
      error.textContent = 'Passwords do not match.';
      error.hidden = false;
      return;
    }
    submitButton.disabled = true;
    submitButton.textContent = 'Saving password...';
    try {
      const response = await fetch(form.dataset.acceptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: password.value, confirmPassword: confirmPassword.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(' ') : data.message || 'Unable to set password. Ask your administrator for a new link.');
      form.hidden = true;
      success.hidden = false;
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : 'Unable to set password. Ask your administrator for a new link.';
      error.hidden = false;
      submitButton.disabled = false;
      submitButton.textContent = 'Set password';
    }
  });
})();
`;

export const STAFF_INVITE_CLIENT_CSS = `
:root { color-scheme: light; font-family: Arial, Helvetica, sans-serif; color: #20303c; background: #f3f7f9; }
* { box-sizing: border-box; }
body { min-height: 100vh; margin: 0; display: grid; place-items: center; padding: 24px; }
.card { width: min(100%, 440px); padding: 32px; border: 1px solid #dce5ea; border-radius: 18px; background: #fff; box-shadow: 0 16px 44px rgba(24, 59, 86, .08); }
.brand { display: flex; align-items: center; gap: 10px; margin-bottom: 28px; color: #183b56; font-size: 17px; font-weight: 700; }
.brand img { width: 36px; height: 34px; object-fit: contain; }
h1, h2 { margin: 0 0 12px; color: #183b56; }
.intro { margin: 0 0 8px; line-height: 1.55; }
.sub { margin: 0 0 24px; color: #667784; line-height: 1.55; }
label { display: block; margin: 16px 0 7px; font-size: 13px; font-weight: 700; }
input { width: 100%; height: 44px; padding: 0 12px; border: 1px solid #cbd7de; border-radius: 9px; font: inherit; }
input:focus { outline: 3px solid rgba(47, 107, 154, .18); border-color: #2f6b9a; }
.show-password { margin: 10px 0 2px; padding: 0; border: 0; background: transparent; color: #2f6b9a; font: inherit; font-size: 13px; cursor: pointer; }
.hint { color: #667784; font-size: 12px; line-height: 1.5; }
.primary { width: 100%; height: 46px; margin-top: 8px; border: 0; border-radius: 9px; background: #2f6b9a; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
.primary:disabled { opacity: .65; cursor: wait; }
.error { color: #a83232; font-size: 13px; }
.success { padding: 18px; border-radius: 12px; background: #e7f5ee; line-height: 1.55; }
.success p { margin: 8px 0; }
`;

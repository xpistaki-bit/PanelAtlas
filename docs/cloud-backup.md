# Backup to Google Drive and OneDrive

Under **Settings** the buttons **Connect Google Drive** and **Connect OneDrive** link an account without rclone
and without a terminal:

1. Click the button. The app shows a short code and an address (`google.com/device` or
   `microsoft.com/devicelogin`).
2. Open the address on any device, for example a phone, enter the code and sign in with the account the
   backups should go to.
3. Allow access. The app notices within a few seconds and lists the target as connected.

Backups are stored in the folder `PanelAtlas` of the account (the folder name can be changed per target).
Google Drive access is limited to files the app created itself (`drive.file`). OneDrive uses
`Files.ReadWrite`. The access token is renewed automatically; if the account owner revokes access, the
target shows "not connected" and "Reconnect" starts the sign-in again. Removing a target deletes its stored
access.

This sign-in method (OAuth device code flow) works even though PanelAtlas runs in a container that is only
reachable on a local IP address.

## One-time setup: app IDs

Google and Microsoft only hand out access to registered apps. Whoever distributes PanelAtlas (or runs an
installation) registers the app once. The IDs are then entered in one of these places, first match wins:

1. **Settings → App IDs for Google and Microsoft** in the web interface (admin),
2. environment variables `PANELATLAS_GOOGLE_CLIENT_ID`, `PANELATLAS_GOOGLE_CLIENT_SECRET`,
   `PANELATLAS_MS_CLIENT_ID`,
3. the constants at the top of `app/cloud.py` (for a distribution, so that users do not have to do anything).

These IDs belong to a public client app. They are not secret in the usual sense: anyone could read them out
of the program. Access to an account is only granted after its owner signs in and confirms.

### Microsoft (OneDrive)

1. Sign in at <https://entra.microsoft.com> → **App registrations** → **New registration**.
2. Name: `PanelAtlas`. Supported account types: **Accounts in any organizational directory and personal
   Microsoft accounts**. No redirect URI.
3. After creating: **Authentication** → **Advanced settings** → **Allow public client flows** = **Yes** → Save.
4. **API permissions**: Microsoft Graph, delegated: `Files.ReadWrite`, `User.Read`, `offline_access`.
5. Copy the **Application (client) ID** from the overview. That is `PANELATLAS_MS_CLIENT_ID`.

Business accounts (Microsoft 365) may require an administrator to approve the app once, depending on the
tenant's settings.

### Google (Google Drive)

1. Open <https://console.cloud.google.com>, create a project, for example `PanelAtlas`.
2. **APIs & Services → Library** → enable **Google Drive API**.
3. **OAuth consent screen**: user type **External**, app name, support e-mail. Scope:
   `.../auth/drive.file`. Publish the app ("In production"); `drive.file` is not a sensitive scope, so no
   review by Google is needed. While the app is in "Testing", only the test users entered there can sign
   in, and access expires after 7 days.
4. **Credentials → Create credentials → OAuth client ID** → application type **TVs and Limited Input
   devices**.
5. Copy **Client ID** and **Client secret**. For this client type the secret is part of the sign-in and is
   not confidential.

## Docker

```yaml
services:
  panelatlas:
    environment:
      PANELATLAS_GOOGLE_CLIENT_ID: "…apps.googleusercontent.com"
      PANELATLAS_GOOGLE_CLIENT_SECRET: "…"
      PANELATLAS_MS_CLIENT_ID: "00000000-0000-0000-0000-000000000000"
```

## Proxmox LXC / systemd

`systemctl edit verteiler` and add:

```ini
[Service]
Environment=PANELATLAS_MS_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

Alternatively enter the IDs in the web interface; they are then stored in the database.

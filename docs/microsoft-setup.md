# Setting up OneDrive for Inkcomplete

The Microsoft Entra admin center's menu names change from time to time; the settings below are
what matters.

Inkcomplete talks to OneDrive straight from the writer's browser. There is no server, so the only
thing Microsoft needs to know about is a public **application (client) ID** for a single-page
application. The ID is not a secret: it is committed in `.env.production` as
`VITE_MICROSOFT_CLIENT_ID` and ends up in the built JavaScript. There is no client secret, and
Inkcomplete never uses one.

The hosted copy at https://inkcomplete.github.io/write/ already has one. You only need this page
to look after that registration, or to run your own copy of Inkcomplete.

## 1. Register the application

Open the Microsoft Entra admin center (entra.microsoft.com) → **Identity → Applications → App
registrations → New registration** (the Azure portal's **App registrations** page is the same).
A personal Microsoft account can register applications too.

- **Name:** `Inkcomplete`. The name matters: OneDrive names the app's own folder after it, so
  books end up in `Apps / Inkcomplete` in the writer's OneDrive, which is what the app tells the
  writer.
- **Supported account types:** *Accounts in any organizational directory and personal Microsoft
  accounts* (personal and work/school accounts). Inkcomplete signs in with the `common`
  authority (`https://login.microsoftonline.com/common/oauth2/v2.0`), which needs this setting.
- **Redirect URI:** platform **Single-page application (SPA)**, URI exactly:

  ```
  https://inkcomplete.github.io/write/auth.html
  ```

  It must be registered under *Single-page application*, not *Web*: only then may the browser
  exchange the sign-in code with a CORS request and PKCE, without a client secret. For local
  work, add `http://localhost:5173/write/auth.html` (`npm run dev`) and
  `http://localhost:4173/write/auth.html` (`npm run preview`) under the same platform.

After registering, copy the **Application (client) ID** from the Overview page.

## 2. Authentication settings

Under **Authentication**:

- The redirect URIs above are listed under **Single-page application**. The page there says that
  the authorization code flow with PKCE is enabled for them.
- **Implicit grant and hybrid flows:** leave both boxes (access tokens, ID tokens) unticked.
  Inkcomplete does not use the implicit flow.
- **Allow public client flows:** No.

## 3. API permissions

Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, add exactly:

- `Files.ReadWrite.AppFolder` — read and write only the app's own folder in the writer's
  OneDrive. This is what books are saved with.
- `offline_access` — a refresh token, so the app can renew the access token while the tab is
  open without showing the writer anything.

Remove `User.Read` if the portal added it; Inkcomplete does not use it. Neither permission needs
admin consent; each writer is asked once, the first time they choose OneDrive. (A work or school
directory can still require an administrator to approve apps; then the writer sees Microsoft's
"Need admin approval" page.)

The app asks for both in one request (see `src/storage/microsoftAuth.ts`); if you change the
scopes there, change the registration to match.

## 4. Branding (optional)

Under **Branding & properties** you can set the home page
(`https://inkcomplete.github.io/write/`) and privacy statement
(`https://inkcomplete.github.io/write/privacy.html`). Until the publisher is verified, Microsoft's
consent page shows the app as *unverified*.

## 5. Put the ID in the app

Set it in `.env.production`:

```
VITE_MICROSOFT_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

For local development, put the same line in `.env.local` (not committed). With the variable
empty or missing, the OneDrive option is shown but disabled, with the words "OneDrive is not set
up on this copy of Inkcomplete." Unit and end-to-end tests set their own value and never use the
real ID.

## 6. What a self-hoster changes

If you serve your own copy of Inkcomplete from another address:

1. Register your own application as above, with the redirect URI
   `<your origin><your base path>auth.html` under *Single-page application* (for example
   `https://books.example.org/write/auth.html`). The app computes it as
   `location.origin + BASE_URL + "auth.html"`; it must match the registration exactly.
2. Name the application `Inkcomplete` if you want the folder to be `Apps / Inkcomplete` (the app's
   words say so); otherwise change the words in `src/app/StorageView.tsx` and
   `src/storage/providers.ts`.
3. Put your client ID in `.env.production` (or set `VITE_MICROSOFT_CLIENT_ID` in your build
   environment) and rebuild.
4. If your copy is served under a different path, also change `base` in `vite.config.ts`.
5. Check that `public/privacy.html` is true for your copy.

## If OneDrive refuses

When OneDrive refuses, the app says so with Microsoft's own short name for the refusal in
brackets, for example "OneDrive refused the request (accessDenied)." Nothing else from Microsoft's
answer is shown.

- If you have more than one Microsoft account, pick the one whose OneDrive you want when the
  sign-in window asks.
- A work or school account belongs to an organisation's directory, and the organisation may not
  allow apps to keep files in OneDrive, or may want an administrator to approve the app first
  (Microsoft then shows a "Need admin approval" page). Ask the administrator, or use a personal
  Microsoft account.
- With a personal account that has never used OneDrive, open onedrive.com once and check your
  files load, then choose OneDrive again.
- For your own registration: the redirect URI must be exactly `<origin><base>auth.html`, for
  example `http://localhost:5173/write/auth.html`, under **Single-page application**. A URI without
  `auth.html` (such as `http://localhost:5173/write/`) does not work. Remove `User.Read` from the
  API permissions; only `Files.ReadWrite.AppFolder` and `offline_access` belong there.

## How the sign-in works, and what Microsoft sees

- Nothing is requested from Microsoft until the writer chooses OneDrive or opens a book kept
  there. Pointing at the OneDrive button only prepares the sign-in inside the browser (the PKCE
  values), so the click can open the sign-in window at once and the browser does not block it.
- The sign-in window shows Microsoft's page at `login.microsoftonline.com`. It always asks which
  account to use (`prompt=select_account`), so a device signed in to more than one Microsoft account
  never has one picked silently. Microsoft then sends
  the browser to `auth.html` with a one-time code; that small static page passes the code back to
  the Inkcomplete tab (to its own origin only) and closes. The tab checks the `state` value,
  exchanges the code at the token endpoint with its PKCE verifier, and calls Microsoft Graph at
  `graph.microsoft.com`. File contents are not downloaded from `graph.microsoft.com` itself: they
  come from the pre-authenticated download address Graph gives for each file, which is on a
  Microsoft file server. Likewise, a file larger than 4 MB is uploaded through an upload session,
  whose upload address Graph names and which is also on a Microsoft file server. No token is sent
  to either kind of address. Files of 4 MB or less are uploaded to `graph.microsoft.com`.
- The access token is kept in memory only. The refresh token is kept in memory and in the tab's
  `sessionStorage` (one key, `inkcomplete.onedrive.signin`, with the client id it was issued to),
  so it is gone when the tab closes and no other tab sees it. While the tab is open the access
  token is renewed silently; after a reload the stored refresh token is redeemed and replaced by
  the new one Microsoft sends. With no refresh token, or one Microsoft refuses (it is then
  removed), the app asks Microsoft once in a hidden frame (`prompt=none`), which can never show a
  window; if that does not sign the writer in, the top bar says "Sign in to keep saving" and the
  writer clicks it.
- Books live in `Apps / Inkcomplete` in the writer's own OneDrive, one folder per book.
- A writer can withdraw access at any time from their Microsoft account's list of apps (personal
  accounts: account.microsoft.com → Privacy → Apps and services; work or school: My Apps).

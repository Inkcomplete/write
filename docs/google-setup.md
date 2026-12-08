# Setting up Google Drive for Inkcomplete

The console's menu names change from time to time; the settings below are what matters.

Inkcomplete talks to Google Drive straight from the writer's browser. There is no server, so
the only thing Google needs to know about is a public **OAuth client ID** for a web
application. The ID is not a secret: it is committed in `.env.production` as
`VITE_GOOGLE_CLIENT_ID` and ends up in the built JavaScript.

The hosted copy at https://inkcomplete.github.io/write/ already has one. You only need this page
to look after that client, or to run your own copy of Inkcomplete.

## 1. Create a Google Cloud project

1. Open the Google Cloud console (console.cloud.google.com) and create a project, for example
   "Inkcomplete".
2. Under **APIs & Services → Library**, find **Google Drive API** and choose **Enable**.

## 2. Consent screen (Google Auth Platform)

Under **APIs & Services → OAuth consent screen** (in newer consoles: **Google Auth Platform →
Branding / Audience / Data access**):

- **App name:** Inkcomplete
- **User support email** and **developer contact:** an address you read.
- **App home page:** https://inkcomplete.github.io/write/
- **Privacy policy:** https://inkcomplete.github.io/write/privacy.html
- **Authorized domain:** `inkcomplete.github.io` (for your own copy: the domain it is served from).
- **Audience / user type:** External.
- **Scopes (Data access):** add exactly these two, and nothing else:
  - `https://www.googleapis.com/auth/drive.file` — see and change only the files Inkcomplete
    creates. This is what books are saved with.
  - `https://www.googleapis.com/auth/drive.appdata` — a hidden app-data folder in the writer's
    Drive, only for Inkcomplete. The app keeps two small files there, `settings.json` (the
    writer's assistant settings) and `vault.json` (the writer's Claude API key, encrypted on the
    device before it is uploaded). Books are not kept there. Without this scope the app still
    saves books; settings and the encrypted key then stay on the device.

  Google classes both as non-sensitive (the console shows the class when you add them; check it),
  so the app needs no restricted-scope security assessment. The app asks for both in one request (see `src/storage/googleAuth.ts`); if you add
  or remove a scope there, change the consent screen to match.

## 3. Create the OAuth client

Under **APIs & Services → Credentials → Create credentials → OAuth client ID**:

- **Application type:** Web application.
- **Name:** Inkcomplete (web).
- **Authorized JavaScript origins:**
  - `https://inkcomplete.github.io`
  - `http://localhost:5173` (for `npm run dev`)
  - `http://localhost:4173` (for `npm run preview`)

  Origins are scheme + host + port only, with no path: `/write/` is not part of an origin.
- **Authorized redirect URIs:** none. Inkcomplete uses Google's token model (Google Identity
  Services popup), which needs no redirect URI and no client secret.

Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). Ignore the client secret:
a browser-only app cannot keep one, and Inkcomplete never uses it.

## 4. Put the ID in the app

Set it in `.env.production`:

```
VITE_GOOGLE_CLIENT_ID=1234567890-abc123.apps.googleusercontent.com
```

For local development, put the same line in `.env.local` (not committed). With the variable
empty or missing, the Google Drive option is shown but disabled, with the words "Google Drive is
not set up on this copy of Inkcomplete." Unit and end-to-end tests set their own value and never
use the real ID.

## 5. Publishing status

While the app is in **Testing**, only the Google accounts listed as test users can sign in. To let anyone sign in, choose **Publish app** on the
Audience page. With only non-sensitive scopes, Google may ask for brand verification (home page,
privacy policy, authorized domain) but not for a security assessment. Until the app is verified,
writers may see Google's "unverified app" notice.

## 6. What a self-hoster changes

If you serve your own copy of Inkcomplete from another address:

1. Create your own project and client as above, with your own origin(s) in **Authorized
   JavaScript origins**.
2. On the consent screen, use your own home page and privacy page (the bundled
   `public/privacy.html` is served at `<your address>/privacy.html`; check that it is true for
   your copy), your own authorized domain and contact address.
3. Put your client ID in `.env.production` (or set `VITE_GOOGLE_CLIENT_ID` in your build
   environment) and rebuild.
4. If your copy is served under a different path, also change `base` in `vite.config.ts`.

## What Google sees, and what it does not

- The writer's browser loads Google's sign-in script from `https://accounts.google.com` and
  calls the Drive API at `https://www.googleapis.com`, only once the writer points at or chooses
  Google Drive, or opens a book kept there. The script is loaded ahead of the click (on pointing at
  the button) so that the sign-in pop-up opens inside the click and is not blocked.
- The access token and the time it ends are kept in memory and in the tab's `sessionStorage`
  (one key, `inkcomplete.gdrive.signin`, with the client id and the scopes), so a reload in the
  same tab stays signed in, no other tab sees it, and it is gone when the tab closes. It lasts as
  long as Google's `expires_in` says (about an hour); the token model has no silent refresh and no
  refresh token, so the writer may be asked to press "Sign in to keep saving" now and then. A
  token that has ended, or that Drive refuses, is removed. Books keep saving on the device
  meanwhile.
- Books live in a folder called `Inkcomplete` in the writer's own My Drive, one folder per book.
- Settings and the encrypted Claude key live in the hidden app-data folder, as `settings.json`
  and `vault.json`. Google can see the file (it is in the writer's Drive account) but the key
  inside is encrypted with a passphrase Google never receives. A writer who removes Inkcomplete's
  access in their Google account loses nothing but the sync.
- The assistant itself does not talk to Google. When the writer has saved a Claude API key and
  switched an assistant feature on, the browser calls Anthropic (`https://api.anthropic.com`)
  directly with the writer's own key. The text sent is the paragraph, scene or book the feature
  works on (see `public/privacy.html`, "What Anthropic receives"). Nothing of that goes to Google.
- On the consent screen and the privacy policy, say that the app sends text to Anthropic only
  on the writer's own request and key. The privacy page already does; if you run your own copy,
  keep that section true for your copy.
- A writer can withdraw access at any time: Google Account → Security → Your connections to
  third-party apps & services (older pages call it Third-party access).

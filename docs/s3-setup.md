<a id="top"></a>

# Keep your books in S3-compatible storage

This guide is for writers who already have, or want, a bucket of their own in Amazon S3 or another storage that speaks the same language (S3-compatible storage). It takes about twenty minutes the first time. If you have never heard of a bucket, Google Drive or OneDrive is the easier choice: see the [manual](MANUAL.md#9-keep-a-book-in-your-own-storage).

Inkcomplete has no server. Your browser talks straight to your storage, with keys you create there. Nobody else, Inkcomplete included, sees the keys or the books. The storage is yours, under your provider's terms, and **you pay your provider** for it (see [What it costs](#what-it-costs)).

The storage provider's menus change from time to time. The settings below are what matters; the menu names are a guide.

## What you need

- An account with a storage provider. Amazon S3 is the one this guide describes step by step. Cloudflare R2, Backblaze B2, MinIO and others are expected to work too, if they support conditional writes (see [Other storage](#other-storage-not-tested-by-us)).
- A **bucket**: a named container for files, made in your provider's console.
- An **access key**: an access key ID and a secret access key, made for that bucket. Use a key made just for Inkcomplete, not your account's main key.
- Five minutes to paste two blocks of settings (below) into your provider's console.

## 1. Create a bucket

1. In the Amazon S3 console (console.aws.amazon.com/s3), choose **Create bucket**.
2. Choose a name, for example `my-novels-7f3a`. Bucket names are shared by everyone on Amazon S3, so add something of your own to make it unique. Use lower-case letters, digits and hyphens. **Avoid dots** in the name: Amazon's own advice is that a name with a dot cannot be reached over a secure connection in the usual way. (Inkcomplete still reaches it with path-style addresses; see [the form](#4-the-form-field-by-field).)
3. Choose a Region close to you, for example Europe (Stockholm), `eu-north-1`. Note it down: you need it for the form.
4. Leave **Block all public access** on. Inkcomplete never needs a public bucket.
5. **Turn on Bucket Versioning** (recommended). A bucket has no bin. With versioning on, Amazon keeps the earlier version of every file that is changed or deleted, so you can get older text back. Each kept version is stored, and paid for, as a whole file.
6. Leave the default encryption as it is (Amazon encrypts every file it stores).
7. Choose **Create bucket**.

Use this bucket for Inkcomplete only. The access key below can list every file name in it.

## 2. Allow this site to reach the bucket (CORS)

A browser lets a web page talk to another address only if that address says the page may. For a bucket, this permission is called **CORS** (cross-origin resource sharing). Without it, Inkcomplete cannot reach the bucket at all.

In the Amazon S3 console, open the bucket, choose the **Permissions** tab, and under **Cross-origin resource sharing (CORS)** choose **Edit**. Replace what is there with this, and save:

```json
[
  {
    "AllowedOrigins": ["https://inkcomplete.github.io"],
    "AllowedMethods": ["GET", "PUT", "DELETE", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

What each line does:

- **AllowedOrigins** is the address the app is served from. It is `https://inkcomplete.github.io`, with no `/write` at the end and no slash: browsers send only the scheme and host. If you run your own copy, put its address here instead (for example `https://your-name.github.io`).
- **AllowedMethods** are what Inkcomplete does: read (`GET`, `HEAD`), save (`PUT`) and delete (`DELETE`).
- **AllowedHeaders** lets the browser send the signed headers each request carries.
- **ExposeHeaders** with `ETag` is essential. The ETag is the storage's version mark on a file. Inkcomplete uses it to refuse a save when the file has changed on another device. Without it, Connect says "The storage answered, but the browser may not read the ETag header. Add ETag to the exposed headers in the bucket’s CORS settings. See the setup guide."
- **MaxAgeSeconds** lets the browser remember the permission for 50 minutes. The browser remembers it for each file's address separately, so it still asks once before the first save of each file (linking a long book makes two requests per file), but not before the listing it repeats every two minutes or before saving the same scene again.

## 3. Make an access key for this bucket only

Make a separate user (or the equivalent at your provider) with a key that can reach only this bucket.

1. In the IAM console (console.aws.amazon.com/iam), choose **Users**, then **Create user**. Call it, for example, `inkcomplete-books`. It does not need to sign in to the console.
2. Give it this policy (choose **Add permissions**, then **Create inline policy**, then the **JSON** editor). Replace `YOUR-BUCKET` (twice) with your bucket's name, and `inkcomplete` with the folder you will use, if you change it:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListTheBucket",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::YOUR-BUCKET"
    },
    {
      "Sid": "ReadWriteAndDeleteTheBooks",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET/inkcomplete/*"
    }
  ]
}
```

   The first part lets the key list the bucket. It is not limited to the folder on purpose: when Inkcomplete asks for a file that is not there yet (your settings, the first time), Amazon answers "not found" only to a key that may list the bucket, and "access denied" to any other. The second part lets the key read, save and delete files in the folder `inkcomplete/` and nowhere else.
3. Open the user, choose **Security credentials**, then **Create access key**. Choose the use "Application running outside AWS" (or the nearest choice). Copy the **Access key ID** and the **Secret access key**. Amazon shows the secret only once.

Keep the secret like a password. Type it only into Inkcomplete's form (below), never into a chat, an email or an issue. Amazon's own example keys look like this: access key ID `AKIAIOSFODNN7EXAMPLE`, secret access key `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY`. Yours will look similar.

**Temporary keys do not work.** Keys that come with a session token (for example from single sign-on, or a role) are not supported. Use a long-term access key as above.

## 4. The form, field by field

In a book, click the save status in the top bar (for example **Saved on this device**), then **Use S3 storage** under **S3-compatible storage**. (To open a book already in your bucket on another device, choose **Open a book from storage** on the home screen, then **Look in S3 storage**.) The form is called **Connect S3-compatible storage**.

| Field | What to type |
|---|---|
| **Endpoint** | The address of your storage, without the bucket name. For Amazon S3: `https://s3.` + your Region + `.amazonaws.com`, for example `https://s3.eu-north-1.amazonaws.com`. It must start with `https://`. |
| **Region** | Your bucket's Region, for example `eu-north-1`. For Cloudflare R2 the form says: "Use “auto” for Cloudflare R2." |
| **Bucket** | The bucket's name, for example `my-novels-7f3a`. |
| **Folder in the bucket** | Where your books go inside the bucket. It starts as `inkcomplete`. If you change it, change the policy above to match. |
| **Use path-style addresses** | Leave it as the form sets it. It starts unticked for Amazon S3 and ticked for anything else ("Needed for MinIO and most self-hosted storage."). A bucket name with a dot always uses path-style addresses: the form says "A bucket name with a dot needs path-style addresses." |
| **Access key ID** | The key's ID from step 3. |
| **Secret access key** | The secret from step 3. It shows as dots. |
| **Passphrase** and **Repeat passphrase** | A passphrase of at least 12 characters that you choose now. It protects your keys on this device (see [The passphrase](#the-passphrase)). |

Then choose **Connect**. The form says "Checking the storage…", then "Saving your keys on this device…". When it works, the storage screen says "Connected to *your bucket*." and carries on with what you asked for: it saves the book there, or lists the books already in the bucket. The link **How to set up a bucket** in the form opens this guide.

## 5. What Connect checks, and what each refusal means

Before anything is saved, Inkcomplete checks that the storage keeps your text safe. It writes one small test file in `<folder>/.inkcomplete/`, and checks that:

- the bucket can be listed, read, written and deleted with these keys;
- the browser may read the ETag (the CORS rule above);
- the storage **refuses a save when the file has changed** (a conditional write): it must refuse to create a file that already exists, and refuse to replace a file whose version mark has changed;
- the version mark of a file is the same in every answer about it.

Then it deletes the test file, and checks that the storage refuses to replace the file now that it is gone (so a file deleted on another device cannot come back). If a check fails, nothing is stored on your device and nothing is left in the bucket, and the form shows one of these sentences:

| The form says | What to do |
|---|---|
| "Fill in every field." | Every field is needed, the folder included. |
| "Enter only the address, without the bucket name." | Type only `https://` and the host, for example `https://s3.eu-north-1.amazonaws.com`, and the bucket in **Bucket**. |
| "That address is not a storage address. It should look like https://s3.example.com." | Remove anything after the host: no user name, `?` or `#`. |
| "The address must start with https://." | Use `https://`. Plain `http://` is allowed only for storage on this computer (`localhost`, `127.0.0.1` or `[::1]`). |
| "The region can only hold letters, digits and hyphens." | Type the Region code, such as `eu-north-1`, not its name. |
| "The bucket name can only hold lower-case letters, digits, hyphens and dots, 3 to 63 characters." | Check the bucket's name in your provider's console. |
| "Enter the folder as names separated by /, without empty parts, “.” or “..”." | For example `inkcomplete` or `books/novels`. |
| "The keys cannot contain spaces." | Copy the keys again, without a space before or after. |
| "The passphrase must be at least 12 characters." or "The two passphrases do not match." | Type the same passphrase of 12 characters or more in both fields. |
| "The storage refused these keys." | The access key ID or the secret is wrong, deleted or deactivated, or it is a temporary key. Copy both again, or make a new key. For safety, the secret and passphrase fields are emptied after this one. |
| "The storage did not allow this. The access key may not have permission to list, read, write or delete in this bucket. See the setup guide." | Check the policy in step 3: the bucket's name, the folder, and all four permissions. |
| "This device’s clock is wrong, so the storage refused the request. Set the clock and try again." | Amazon refuses a request whose time is more than 15 minutes off. Turn on automatic date and time on this device. |
| "The storage has no bucket with that name." | Check the spelling of the bucket, and that the endpoint is the right provider. |
| "The storage says this bucket is somewhere else. Check the endpoint and the region." | The bucket is in another Region than the endpoint or the **Region** field says. Use the Region shown for the bucket in your console, in both. |
| "The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide." | Check the endpoint for typing slips. Then check the CORS rule from step 2, especially **AllowedOrigins**. The browser cannot tell Inkcomplete which of the two it is. |
| "The storage answered, but the browser may not read the ETag header. Add ETag to the exposed headers in the bucket’s CORS settings. See the setup guide." | Add `"ExposeHeaders": ["ETag"]` to the CORS rule (step 2). |
| "This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected." | This storage does not support conditional writes. Without them, two devices could silently save over each other's words, so Inkcomplete will not use it. Use another storage. |
| "This storage does not keep a steady version mark on files, so Inkcomplete cannot sync with it safely." | The storage gave one file different version marks in different answers. Inkcomplete cannot tell a change from no change there. Use another storage. |
| "You seem to be offline. Try again when you are back online." | Check your connection. |
| "The storage refused the request. Try again later." | The storage said no for another reason. Try again later; if it keeps happening, open an issue at https://github.com/Inkcomplete/write/issues with the sentence (never with your keys). |
| "Could not save the keys on this device." | The browser refused to store them. Check that you are not in a private window and that the device has space. |

After a refusal other than refused keys, the fields keep what you typed, so you can fix the bucket and choose **Connect** again.

## The passphrase

Your keys are encrypted on this device before they are stored, with the passphrase you chose. As the form says: "Your keys are encrypted on this device before they are stored, and are sent only to the storage address above."

- **It cannot be recovered.** Nobody can tell you your passphrase, Inkcomplete included. If you forget it, remove the keys in **Settings** (**Remove these keys**) and enter them again with a new passphrase. Your books are not affected.
- **This device remembers how to open the keys.** After you connect or unlock, Inkcomplete keeps working after a reload without asking for the passphrase. This means anyone who can use your browser profile on this device, or a script running in this site's address in your browser, can use the keys while they are remembered. Lock your device. On a shared computer, choose **Forget on this device** in **Settings** when you are done.
- **Each device is connected separately.** The keys are kept on this device only. They are never synced to your other devices, never put in your settings, and never in a zip export. On another device, fill in the form again, with the same keys and a passphrase of your choice for that device.

When the keys are locked (after **Forget on this device**), the top bar says **Unlock to keep saving**. Your writing keeps saving on this device meanwhile. Click the words, then **Unlock**, and type the passphrase. A wrong one says "That passphrase did not unlock your keys."

## Disconnect: what is removed and what is not

**Settings** has a block called **Storage keys**, with the line "Keys saved for *your bucket* · unlocked on this device" (or "locked").

- **Forget on this device** locks the keys here. The encrypted keys stay; your passphrase unlocks them again.
- **Remove these keys** asks first: "The keys and the connection to *your bucket* are removed from this device. Books kept in S3 storage stay on this device, but stop syncing until you enter the keys again. Nothing in the bucket is changed." The top bar of those books then says **Enter your storage keys to keep saving**.

Neither one touches the bucket, your books on this device, or which books are linked to the bucket. To stop a single book syncing, use **Stop syncing** on its storage screen.

**To withdraw access for good**, delete or deactivate the access key in your provider's console (IAM → Users → the user → Security credentials). Removing the keys from Inkcomplete only removes them from that one device.

## What the bucket holds

Everything goes in the folder you named (by default `inkcomplete/`):

- one folder per book, named after the book's title when it was first saved there, with a short code (for example `the-salt-road-3f9c1a/`). It holds a small marker file `.inkcomplete-book`, the book's `project.json`, and the folders `manuscript`, `bible`, `trash` and `notes`, as plain text files, like a zip export (manual section 7);
- `.inkcomplete/settings.json`: your Inkcomplete settings, so they follow you to your other devices;
- `.inkcomplete/vault.json`, only if you have saved a Claude API key: the key in encrypted form, so your other devices can use it once you type its passphrase there. Anyone who can read the bucket can download this file, but cannot open it without that passphrase;
- for a moment during Connect, a test file `.inkcomplete/probe-…`, deleted again. If the tab was closed during Connect, one may be left behind; it holds no writing and you can delete it.

Your S3 keys are never stored in the bucket.

The files are not encrypted by Inkcomplete. Anyone who holds an access key to the bucket, or your provider's account, can read your books. Amazon itself encrypts what it stores, but it opens the files for any request made with a valid key.

## What it costs

You pay your provider, not Inkcomplete, under your provider's prices. Inkcomplete makes small requests: it lists the book's folder each time it checks for changes (a few seconds after you stop typing, and every two minutes while the book is open), uploads each scene you changed, and your browser adds a permission check (CORS) now and then. A day of writing may come to a few thousand small requests. Storage itself is small: a novel is a few megabytes, more with versioning on. Check your provider's price list, and set a budget alert if your provider offers one.

## Other storage (not tested by us)

Cloudflare R2, Backblaze B2, MinIO and other S3-compatible storage are **expected to work if they support conditional writes** (refusing a save with `If-None-Match` and `If-Match`). We have not tested any of them with Inkcomplete. You do not need to find out first: **Connect checks it**, and refuses a storage that does not support them, with nothing stored.

- **Cloudflare R2.** Use the S3 address Cloudflare shows for your account, and `auto` as the Region. Make an R2 API token for the bucket with read and write access. Set the CORS rule from step 2 in the bucket's settings.
- **Backblaze B2.** Use the bucket's S3 endpoint and its Region, and an application key limited to the bucket. B2 has its own CORS settings; they must allow the methods, headers and the exposed `ETag` from step 2.
- **MinIO and other self-hosted storage.** Tick **Use path-style addresses**. The storage must be reached over `https://` with a certificate your browser trusts; plain `http://` works only for storage on the same computer (`localhost`). Your browser may ask whether this site may reach devices on your local network; allow it. Set the CORS rule from step 2 (MinIO's own CORS tooling).

If one of these works, or does not, for you, please say so in an issue at https://github.com/Inkcomplete/write/issues (never include your keys). The manual's known limits (section 31) list what is not yet known.

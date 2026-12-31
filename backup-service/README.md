# GrooveScribe backup service

The frontend ZIP export and restore work without a cloud account. The same
versioned manifest and SHA-256-addressed audio chunks are used by both local
and cloud backup. Original audio is preserved losslessly; track editing data,
saved loops, links, groups, practice records and local preferences are included.
ZIP files are not encrypted: keep them somewhere private.

## Cloud deployment (requires private account configuration)

1. Activate Cloudflare Zero Trust Free (review the current terms and billing
   authorization yourself). Create a unique team name and an Access-protected
   login Worker with an Allow policy for exactly your own email. Use the
   one-time PIN sign-in method. Protect production and any preview URLs.
2. Deploy `login.mjs` as that Worker. Use the application's token audience and
   the Access team issuer in the API configuration below. The login Worker only
   sends an Access token to the exact GrooveScribe origin, with a matching
   sign-in nonce. The API independently verifies signature and identity.
3. Deploy `worker.mjs` with `backup_data.js` and `device_auth.js` as a separate Worker or Pages
   advanced-mode worker. Bind the private Standard R2 bucket as `BACKUPS`.
   Set `ACCESS_ISSUER`, `ACCESS_AUD`, and `OWNER_EMAIL` in the deployment's
   environment, not the public source repository. Disable public R2 URLs.
   API requests require the exact site origin and a registered browser signature.
   The signed owner token is used to enroll or replace the trusted browser.
4. Check that unauthenticated requests are denied, and perform an authenticated
   test using synthetic data before connecting the real browser library. Only
   then set the two public service URLs in `js/backup_config.js`, increment its
   import cache version, and publish the frontend.

The API stores append-only versions and deduplicated audio chunks. Versions are
not automatically purged; the UI presents the latest 50 plus older daily/monthly
representatives. The service refuses writes that would exceed 9.5 GB in this
bucket, and warns in its UI at 8 and 9 GB. This application cap is not a
Cloudflare account-wide billing limit. Other buckets or operation charges may
still incur fees. If an interrupted upload leaves orphan chunks or an abandoned
`_backup_write_lock`, an administrator should investigate before deleting any
objects. Never purge snapshots or audio blindly.

The browser checks for changes locally, without network operations.
Changed data is sent automatically at most every 15 minutes while GrooveScribe
is visible and not playing;
no background backup runs when the site is closed. The owner signs in once to authorize a single Chrome profile. A non-exportable
P-256 private key is stored in IndexedDB and never included in backups. The
public key is registered in the private R2 bucket with no expiry. Future requests
use time-bounded signatures; the Access session may expire without affecting
this authorization. Replacing or revoking the browser immediately invalidates
its key without deleting stored backups. The browser requests persistent local
storage where supported. Clearing browser data or switching profiles requires
a new sign-in. Registration adds one small R2 read per authenticated API request;
unchanged data still causes no automatic cloud requests. First choose Back Up Now on the browser containing
your data, or choose Restore Selected on a new browser. An empty or divergent
browser cannot silently replace the existing cloud version. ZIP import always
verifies metadata and audio before replacing browser data, and offers a recovery
ZIP of the current data before the replacement.

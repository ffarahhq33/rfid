# SUGIHARA RollFlow

The React app is in `sugihara-rollflow`. Use Node.js 20.19+ or a newer supported release. Run the commands below from the repository root in PowerShell.

## Laptop preview only

Install the locked dependencies the first time or after a lockfile change.

```powershell
npm --prefix backend ci
npm --prefix sugihara-rollflow ci
```

Build and start the preview.

```powershell
npm --prefix backend run start:testing
```

Open [RollFlow Testing](http://127.0.0.1:5175). The server listens on the laptop's loopback address and uses in-memory sample data. A server restart resets the sample data. For frontend-only changes while the preview is running, run `npm --prefix sugihara-rollflow run build -- --mode laptop` and refresh the browser. The ignored `sugihara-rollflow/.env.laptop.local` supplies the test-only credentials shown on the preview sign-in page. Use the standard build command on the AI PC.

The laptop's ignored `backend/.env.testing.local` configures the local operator and management accounts with `ROLLFLOW_TEST_OPERATOR_USERNAME`, `ROLLFLOW_TEST_OPERATOR_HASH`, `ROLLFLOW_TEST_MANAGEMENT_USERNAME`, and `ROLLFLOW_TEST_MANAGEMENT_HASH`. On the review laptop, sign in as `Sugioperator` or `Sugidigital` using the separately supplied test passwords. A fresh checkout without that file has the sample accounts documented in `backend/auth.js`.

- Sign in as `Sugioperator`. Check that the sidebar shows only Station 0 Registration and Station 1 PK Storage.
- Register a sample roll with a new EPC, a model, lot number, length, and location. Open its model card in Station 1 and check that the displayed date matches the Malaysia registration date.
- Use the pencil button to correct the lot number. Confirm that Roll ID, EPC, and the saved date stay locked.
- Sign in as `Sugidigital`. Check all station links, the management dashboard, and the Station 1 and Station 4 model pop-ups.

To test both accounts in the same browser at once, use [127.0.0.1 for the operator](http://127.0.0.1:5175) and [localhost for management](http://localhost:5175). These addresses share the same sample data and keep separate browser sessions.

## Apply an approved revision to the AI PC

The AI PC uses the live PostgreSQL database and RFID readers. Deploy only after the combined revision has been reviewed and explicitly pushed. The laptop preview includes the read-only Station 5 dashboard with sample data.

### 1. Record the current setup and update the checkout

On the AI PC, record the current commit, check for local changes, and securely back up its existing `backend/.env` and service or tunnel configuration. If Git reports local edits, preserve them and resolve any overlap before continuing.

```powershell
git status --short --branch
git rev-parse HEAD
git switch main
git pull --ff-only origin main
git log -1 --oneline
npm --prefix backend ci
npm --prefix sugihara-rollflow ci
npm --prefix sugihara-rollflow run build
```

Confirm the retrieved commit is the approved revision before restarting the service.

### 2. Configure the live accounts

Merge the settings in [backend/.env.example](backend/.env.example) into the existing AI PC `backend/.env`. Keep its PostgreSQL, RFID token, station enablement, and port settings. Set `ROLLFLOW_ORIGIN` to the public HTTPS origin without a trailing slash. Generate a session secret and hash two separate live passwords on the AI PC.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
(Read-Host 'Live operator password' -MaskInput) | node backend/hash-password.js
(Read-Host 'Live management password' -MaskInput) | node backend/hash-password.js
```

Save the generated secret as `ROLLFLOW_SESSION_SECRET` and the bcrypt hashes in a single-quoted JSON object.

```dotenv
ROLLFLOW_USERS_JSON='{"Sugidigital":{"hash":"PASTE_MANAGEMENT_HASH","role":"full"},"Sugioperator":{"hash":"PASTE_OPERATOR_HASH","role":"operator"}}'
```

The operator role has Station 0 and Station 1 access. The full role has access to all stations. Restart the backend after changing accounts. Sessions are cleared when the service restarts.

Only the full-access `admin` account can add accounts in **Settings → Admin → User accounts**. New users can sign in immediately. The backend stores their password hashes in `backend/.env.managed-live.json` on the AI PC and `backend/.env.managed-testing.json` on the laptop. These files are ignored by Git. The live service account needs write access to the account file's directory, and the live account file should be backed up with `backend/.env`. Set `ROLLFLOW_MANAGED_ACCOUNTS_FILE` to an absolute path in a private writable directory if the application directory is read-only.

### Live sign-in

Open [RollFlow](https://rfid-roll.sugidigital.org) and use the password supplied for your account.

| Account | Username | Access |
| --- | --- | --- |
| Management | `Sugidigital` | All stations |
| Operator | `Sugioperator` | Station 0 Registration and Station 1 PK Storage |

### 3. Start the live app and verify it

Apply the checked-in `backend/migrations/device-fault-events.sql` migration to the AI PC's existing RollFlow PostgreSQL database using your normal migration procedure before starting the device fault monitor.

Use the existing AI PC process manager or service to restart the main Express backend. For a foreground check from the repository root, the start command is:

```powershell
npm --prefix backend start
```

Point the existing HTTPS reverse proxy or tunnel on the AI PC to the main Express service, typically `http://127.0.0.1:3101`. Express serves both the React build and station APIs. The proxy must supply `X-Forwarded-Proto: https` for the secure login cookie. Keep the backend port private to the AI PC and authorized reader network. Hardware continues to use its existing token-authenticated routes.

Open the public HTTPS address. Verify that a signed-out inventory request returns 401, the operator only sees Stations 0 and 1, and management can open all deployed stations. Check the Station 1 and 4 inventory against known live records and confirm reader heartbeats. Use an approved test roll if a live registration or movement check is needed.

If verification fails, restore the previous service configuration and serve the recorded previous revision using its matching frontend build. Keep the AI PC environment and its backup private.

# Maverick Link Tours and Travel

A responsive tours website with an Express backend, SQLite database, admin dashboard, booking management, and optional M-Pesa Daraja STK Push payments.

## Local setup

1. Install Node.js 18 or newer.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env`. Set a unique `SESSION_SECRET` (for example, generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`), and update the contact and WhatsApp values.
4. Create the SQLite schema and import the legacy package and destination JSON once:

   ```sh
   npm run migrate
   ```

   The database is `data/app.db`. The import is one-time and safe to rerun. After migration, manage content through `/admin`; the JSON files are retained as migration sources.
5. Create the first administrator interactively:

   ```sh
   npm run create-admin
   ```

   Enter the admin email and password when prompted. Passwords are stored as bcrypt hashes; there is no default admin account.
6. Start the server with `npm start` and open [http://localhost:3000](http://localhost:3000). Sign in at `/admin`. For development with automatic restarts, use `npm run dev`.

The app listens on port `3000` by default; set `PORT` in `.env` to change it. VS Code Live Server serves the `public/` folder for static previews, but it does not run the Express API, admin login, bookings, uploads, or payment integrations.

## Admin and content

The dashboard at `/admin` manages packages, destinations, bookings, messages, settings, and admin accounts. Use the dashboard for ongoing updates. The initial import reads `data/packages.json` and `data/destinations.json`; it will not overwrite later SQLite changes.

Uploaded images are validated, resized, and stored under `public/uploads/`. The public site continues to use its existing image assets from `public/images/`; add your own photos using these filenames or update the image fields in the dashboard.

| Folder | Filename(s) | Recommended size |
|---|---|---|
| `public/images/hero/` | `hero-1.jpg` | 2000 × 1200 px, landscape |
| `public/images/destinations/` | `maasai-mara.jpg`, `amboseli.jpg`, `nakuru.jpg`, `naivasha.jpg`, `mombasa.jpg`, `diani.jpg`, `tsavo.jpg`, `dubai.jpg`, `zanzibar.jpg`, `maldives.jpg`, `paris.jpg` | 900 × 1200 px, portrait |
| `public/images/packages/` | `maasai-mara.jpg`, `amboseli.jpg`, `nakuru.jpg`, `naivasha.jpg`, `mombasa.jpg`, `diani.jpg`, `tsavo.jpg`, `dubai.jpg`, `zanzibar.jpg`, `maldives.jpg`, `paris.jpg`, `kenya-highlights.jpg` | 1200 × 850 px, landscape |
| `public/images/packages/` | `mara-game-drive.jpg`, `mara-camp.jpg`, `mara-sunrise.jpg`, `amboseli-elephants.jpg`, `amboseli-viewpoint.jpg`, `amboseli-lodge.jpg`, `nakuru-rhino.jpg`, `nakuru-flamingos.jpg`, `nakuru-lake-view.jpg`, `naivasha-boat.jpg`, `naivasha-shore.jpg`, `naivasha-wildlife.jpg`, `mombasa-old-town.jpg`, `mombasa-coast.jpg`, `mombasa-fort.jpg`, `diani-beach.jpg`, `diani-reef.jpg`, `diani-sunset.jpg`, `tsavo-elephants.jpg`, `tsavo-springs.jpg`, `tsavo-landscape.jpg`, `dubai-skyline.jpg`, `dubai-desert.jpg`, `dubai-souk.jpg`, `zanzibar-stone-town.jpg`, `zanzibar-beach.jpg`, `zanzibar-spice-farm.jpg`, `maldives-lagoon.jpg`, `maldives-reef.jpg`, `maldives-island.jpg`, `paris-street.jpg`, `paris-cafe.jpg`, `paris-seine.jpg`, `kenya-roadtrip.jpg`, `kenya-safari.jpg`, `kenya-coast.jpg` | 900 × 650 px, landscape |
| `public/images/gallery/` | `kenya-landscape.jpg` | 1000 × 1200 px, portrait |
| `public/images/team/` | `our-team.jpg`, `travel-planner.jpg`, `safari-guide.jpg`, `operations-team.jpg` | 900 × 1100 px, portrait |

Photos are not bundled. Missing sample photos display as tinted placeholders.

## Email configuration

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and `ADMIN_EMAIL` in `.env` to send booking confirmations and admin notifications. For Gmail, use an app password for `SMTP_PASS`, and keep `ADMIN_EMAIL=mavericklinktoursandtravel@gmail.com` and `SMTP_USER` set to that Gmail account. Use the SMTP provider's TLS settings. If SMTP is unavailable, the booking is still saved and the confirmation page tells the customer that email could not be sent.

## M-Pesa Daraja

Daraja payments are disabled until valid credentials and a public HTTPS callback are configured.

1. Create a Daraja app and obtain its consumer key and secret. Begin with the Safaricom sandbox credentials and test shortcode/passkey.
2. Set `MPESA_ENV=sandbox`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, and `MPESA_PASSKEY` in `.env`.
3. Generate a callback token with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set it as `MPESA_CALLBACK_TOKEN`. Set `MPESA_CALLBACK_URL` to the public HTTPS address ending in `/api/mpesa/callback`; the app adds the token as a query parameter sent to Daraja.
4. Restart the app. A customer submits the booking form and then selects **Pay with M-Pesa** on the confirmation. The server sends an STK push to a Kenyan `07XXXXXXXX` phone number; the customer enters their PIN on their phone. The app never asks for or stores a PIN.
5. Daraja posts the result to the callback. Payment attempts and callback results are stored in SQLite; only a callback with a matching booking amount and phone marks the booking paid.

### Sandbox callback with ngrok

1. Start the app locally: `npm start`.
2. In another terminal, run `ngrok http 3000` and copy its HTTPS forwarding URL.
3. Set `MPESA_CALLBACK_URL` to `https://YOUR-NGROK-HOST/api/mpesa/callback`. Keep the same strong `MPESA_CALLBACK_TOKEN`, and restart the app whenever the callback URL changes.
4. Use the sandbox shortcode, passkey, and a Daraja-supported test phone. Create a booking and choose **Pay with M-Pesa**. Review the app logs and the admin booking status after the sandbox callback.

For production, use production Daraja credentials, set `MPESA_ENV=production`, and use a stable HTTPS domain. Never expose Daraja credentials or the callback token in frontend code or source control. Sandbox and production credentials are not interchangeable.

## API

- `GET /api/packages` — active, cancelled, and sold-out packages; drafts are hidden.
- `GET /api/destinations` — active destinations.
- `GET /api/config` — public company/contact settings.
- `POST /api/bookings` — validates and saves a booking, calculates its price and group discount on the server, and attempts email notifications.
- `POST /api/contact` — validates and saves a contact message.
- `POST /api/mpesa/stkpush` — starts a Daraja STK push for a saved booking reference and phone number.
- `POST /api/mpesa/callback?token=…` — receives the authenticated Daraja callback URL configured by the server.

## VPS deployment with PM2 and nginx

1. Point a domain to the VPS and install Node.js 18+, nginx, SQLite, and PM2 (`npm install --global pm2`).
2. Copy the application to a dedicated, non-root deployment directory. Run `npm ci`, `npm run migrate`, and `npm run create-admin`.
3. Create `.env` with `NODE_ENV=production`, a strong unique `SESSION_SECRET`, SMTP settings, and any production Daraja settings. Keep `.env` private (`chmod 600 .env`) and outside version control.
4. Start and persist the process:

   ```sh
   pm2 start server.js --name maverick-tours
   pm2 save
   pm2 startup
   ```

   Run the command printed by `pm2 startup` as instructed by PM2.
5. Configure nginx to proxy the domain to `http://127.0.0.1:3000`, forward the `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` headers, and set `client_max_body_size 6m` for admin image uploads. For example, put this `location` block inside the HTTPS `server` block for your domain:

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       client_max_body_size 6m;
   }
   ```

   Enable HTTPS with a trusted certificate (for example, Certbot) before using secure admin cookies or Daraja callbacks. Restrict direct public access to the Node port.
6. After changing application files or `.env`, restart with `pm2 restart maverick-tours --update-env`. Monitor with `pm2 logs maverick-tours`.

## Backups

Back up both the SQLite database and uploaded images. Use SQLite's online backup API/CLI rather than copying a live database file while it is being written:

```sh
mkdir -p backups
sqlite3 data/app.db ".backup 'backups/app-$(date +%F).db'"
tar -czf "backups/uploads-$(date +%F).tar.gz" public/uploads
```

Keep backups encrypted, access-controlled, and off the VPS. Test restores periodically. To restore, stop the app, restore the database and `public/uploads/`, verify ownership and permissions, then restart it.

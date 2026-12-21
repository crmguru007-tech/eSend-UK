# eSEND 360 website

The public marketing site for eSEND 360: a static site (HTML, CSS and a little JavaScript) with no build step,
no cookies, no analytics and no third-party requests. Fonts are self-hosted.

```text
website/
  index.html          home page: product, features, how it works, roles, security, pilot, FAQ, contact form
  privacy.html        privacy notice for the contact form
  thanks.html         shown after the form is sent without JavaScript
  assets/js/config.js the only file to edit per deployment
  assets/js/site.js   menu, tabs, scroll effects and the form
  assets/css/site.css
  nginx-esend360.conf example server block, with security headers
```

## How the contact form reaches the app

```text
visitor ──▶ website (this folder, static) ──POST JSON──▶ eSEND app /api/public/enquiries
                                                          ├─ stored in the WebsiteEnquiry table
                                                          ├─ in-app alert to every platform administrator
                                                          └─ optional email to ENQUIRY_NOTIFY_EMAIL (link only)
platform administrator ──▶ eSEND app ▸ Website enquiries   (status, notes, reply, erase, CSV download)
```

Protection on the app side: only origins listed in `WEBSITE_ORIGINS` may post; a hidden honeypot field and a
minimum fill time stop simple bots; each sender (by hashed IP, never stored raw) can send 5 an hour and the site
300 a day. The CSV download asks for the administrator's password again, like other exports. Without JavaScript the
form still works: the app redirects back to `thanks.html`.

## Deploy

1. **App.** Deploy the eSEND app from this branch (it adds the `WebsiteEnquiry` table, so run `prisma db push`
   as usual, which the Docker entrypoint already does). In its env file set:
   ```
   WEBSITE_ORIGINS=https://esend360.example,https://www.esend360.example
   ENQUIRY_NOTIFY_EMAIL=hello@esend360.example   # optional
   ```
2. **Website settings.** Edit `assets/js/config.js`: `appUrl` (the app that signs people in and receives the form),
   `controller` (the legal name of the organisation responsible for enquiry data) and `privacyEmail`. The privacy
   notice shows a fallback until those two are filled in.
3. **Serve the folder.** Copy `nginx-esend360.conf` to `/etc/nginx/sites-available/esend360`, set the domain and
   `APP_DOMAIN`, link it into `sites-enabled`, then `nginx -t && systemctl reload nginx` and
   `certbot --nginx -d <domain> -d www.<domain>`. Any static host works too.
4. **Social preview.** `og:image` is relative; change it to the full `https://<domain>/assets/img/og.png` once the
   domain is known, as some sites only read absolute addresses.

If `index.html`'s one inline script changes, update its `sha256-…` hash in the nginx Content-Security-Policy.

## Preview locally

```bash
cd website && python3 -m http.server 8090      # site on http://localhost:8090
# in app/.env: WEBSITE_ORIGINS=http://localhost:8090, and point config.js appUrl at http://localhost:3000
```

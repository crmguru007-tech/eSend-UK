# eSEND 360 website

The public marketing site for eSEND 360: a static site (HTML, CSS and a little JavaScript) with no build step,
no cookies, no analytics and no third-party requests. Fonts are self-hosted.

Built to the stakeholder's **design suggestion 4** (white, navy, blue, yellow and pink, photos in blob frames,
a pink line that draws itself down the page as you scroll).

```text
website/
  index.html          Home: story, the child first, "Then everyone joins in" carousel, an ordinary Tuesday,
                      "Which one are you?" role tabs, Secure & Trusted, Come and see it
  features.html       Four jobs: Ask, Write, Do, Review
  team.html           Our team (founder, plus placeholders for the people you'll meet)
  contact.html        Let's talk: the Book a demo form
  policies.html       The small print, in big letters
  careers.html        Careers and open roles (placeholders)
  signup.html         Sign up (asks to set up a school) and Log in (goes to the app)
  privacy.html        privacy notice for the website's forms
  thanks.html         shown after a form is sent without JavaScript
  assets/js/config.js the only file to edit per deployment (app address, company details, phone, email)
  assets/img/photos/  photos from Pexels and Unsplash; see PHOTO_CREDITS.txt
  nginx-esend360.conf example server block, with security headers
```

## How the forms reach the app

Both forms post to the app. **Book a demo** arrives as interest "Book a demo"; **Sign up** arrives as
"Set up a school", for a platform administrator to create the school and send its first invite.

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
   `companyName`, `companyNumber`, `controller`, `privacyEmail`, `phone` and `email`. Lines that use an empty
   value are hidden.
3. **Serve the folder.** Copy `nginx-esend360.conf` to `/etc/nginx/sites-available/esend360`, set the domain and
   `APP_DOMAIN`, link it into `sites-enabled`, then `nginx -t && systemctl reload nginx` and
   `certbot --nginx -d <domain> -d www.<domain>`. Any static host works too.
4. **Social preview.** `og:image` is relative; change it to the full `https://<domain>/assets/img/og.jpg` once the
   domain is known, as some sites only read absolute addresses.

If `index.html`'s one inline script changes, update its `sha256-…` hash in the nginx Content-Security-Policy.

## Preview locally

```bash
cd website && python3 -m http.server 8090      # site on http://localhost:8090
# in app/.env: WEBSITE_ORIGINS=http://localhost:8090, and point config.js appUrl at http://localhost:3000
```

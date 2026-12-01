# Tablet return pages + "last scanned location" prototype

Scanning a tablet's NFC tag opens a page that says where the tablet belongs. The finder can then press a button to report where they found it. That sends **one** location reading from their phone, which is stored in a Cloudflare D1 database and shown on a password-protected admin page.

The prototype answers one question: *is a phone's one-time browser location accurate enough, inside the factory, to tell us roughly where a tablet was found?*

**It is not tracking.** The phone's location is requested only after the person presses the button and allows it. One reading is sent, then the page stops. There is no `watchPosition`, no background tracking, and no record of who scanned the tag.

## Files

```
wrangler.jsonc       Cloudflare configuration (Worker, static files, D1 binding)
schema.sql           D1 table for scan reports (run once)
src/
  worker.js          /found page, report API, admin pages
  tablets.js         list of tablet IDs and their home areas
public/              static files, served as they are
  found.js           report button: one location reading, then stops
  styles.css         shared design for every page (public and admin)
  sewing.html        /sewing    (original location pages, still work)
  cutting.html       /cutting
  warehouse.html     /warehouse
  404.html           shown for any address that doesn't exist
README.md            this file
```

## Addresses

| Address | Who | What it does |
| --- | --- | --- |
| `/found?id=SEW01` | Anyone | Where the tablet belongs, plus the "Report where I found it" button |
| `POST /api/report` | Anyone (from the /found page) | Saves one reading for a known tablet. It cannot be used to read data. |
| `/admin` | Password | Latest report for each tablet |
| `/admin/history` | Password | Every report, newest first (`?tablet=SEW01` filters to one tablet) |
| `/sewing`, `/cutting`, `/warehouse` | Anyone | The original static pages, unchanged |

## Set up (once)

This runs as a **Cloudflare Worker with static assets** (one project for the pages, the API and the admin view), not as a Pages project.

### 1. Create the D1 database

1. In the Cloudflare dashboard, go to **Storage & databases > D1 SQL database**.
2. Select **Create database**, name it `tablet-return`, and create it.

### 2. Create the table

1. Open the `tablet-return` database and select **Console**.
2. Paste the whole of `schema.sql` and select **Execute**.
3. Under **Tables** you should now see `scan_reports`.

### 3. Connect the database in `wrangler.jsonc`

1. On the database's page, copy its **Database ID**.
2. In `wrangler.jsonc`, replace `PASTE-YOUR-DATABASE-ID-HERE` with it.
3. Commit and push to GitHub.

The binding name `DB` is how the Worker code reaches the database. The browser never talks to D1 directly.

### 4. Deploy from GitHub

1. Go to **Workers & Pages > Create application > Import a repository** and choose this GitHub repository.
2. Set the project name to `tablet-return`. It must match `"name"` in `wrangler.jsonc`.
3. Leave the build command blank. The deploy command is `npx wrangler deploy`.
4. Select **Save and Deploy**. Your address will be `https://tablet-return.<your-subdomain>.workers.dev`.

Every push to the main branch redeploys automatically. If your site already runs as a Worker called `tablet-return`, skip this step: pushing is enough.

### 5. Set the admin password

1. Make a long random password (20+ characters) with a password manager.
2. Open the Worker > **Settings > Variables and Secrets > Add**.
3. Type: **Secret**. Name: `ADMIN_PASSWORD`. Value: your password. Deploy.

The password lives only in Cloudflare, not in the code or on GitHub, and it survives future deploys. Until it is set, `/admin` refuses to open.

### 6. Check it

- Open `/found?id=SEW01`: you should see the Sewing page with the report button.
- Open `/admin`: your browser asks for a username and password. Type any username and the password from step 5.

### Command-line alternative

From a computer with Node.js installed:

```sh
npx wrangler login
npx wrangler d1 create tablet-return                      # copy the database_id into wrangler.jsonc
npx wrangler d1 execute tablet-return --remote --file=./schema.sql
npx wrangler deploy
npx wrangler secret put ADMIN_PASSWORD
```

### The old Pages project

The previous Pages project keeps serving the old pages until you delete it. Delete it once no tags point at its address.

## Admin protection

The admin pages use the browser's built-in password prompt over HTTPS. The password is checked against the `ADMIN_PASSWORD` secret, and the admin pages refuse to open if no password is set. Public visitors can submit a report but can't read any.

Cloudflare Access would be better (named people, no shared password), but not for this prototype. On a `workers.dev` address, Access can only protect the whole Worker, which would lock the public pages too. Setting up Zero Trust also needs payment details, even on the free plan. Once the site has a company domain, add an Access application for `/admin*` that allows named email addresses, then remove the password.

## NFC tag addresses

Replace `YOUR-SUBDOMAIN` with your workers.dev subdomain (or use your own domain later).

| Tablet | Home | Address to write on its tag |
| --- | --- | --- |
| SEW01 | Sewing | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=SEW01` |
| SEW02 | Sewing | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=SEW02` |
| SEW03 | Sewing | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=SEW03` |
| CUT01 | Cutting | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=CUT01` |
| CUT02 | Cutting | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=CUT02` |
| WH01 | Warehouse | `https://tablet-return.YOUR-SUBDOMAIN.workers.dev/found?id=WH01` |

Write each one as a **URL** record (for example with the NFC Tools app: Write > Add a record > URL). Test every tag with an iPhone and an Android phone. Only lock a tag once its address is final, because locking can't be undone.

## Add a tablet

1. Add a line to `src/tablets.js`, for example `SEW04: "Sewing",`.
2. Commit and push. It redeploys.
3. Write `.../found?id=SEW04` onto the new tablet's tag.

The `/found` page and the report API reject any ID that isn't in this list.

## Privacy

- Each report stores only: tablet ID, home area, latitude, longitude, the accuracy the phone reported, and the time.
- Nothing identifies the person: no names, email addresses, IP addresses, browser or device details, or cookies. Request logging is switched off in `wrangler.jsonc`.
- The home area and time are set by the server, not taken from the phone.
- Tell the people taking part in the trial what is recorded. When the trial ends, delete the test data by running `DELETE FROM scan_reports;` in the D1 console.

## Test procedure

### A. After deploying (about 10 minutes)

- [ ] `/found?id=SEW01` shows Sewing, and no location prompt appears until you press the button.
- [ ] `/found?id=XX99` shows "Tag not recognised".
- [ ] Press **Report where I found it** and allow location. You see "Location reported. Thank you." and an accuracy line.
- [ ] `/admin` lists SEW01 with the time, accuracy and **View map**. The map opens in Google Maps.
- [ ] On another tablet's page, press the button and choose **Don't allow**. The page says no location was recorded, and `/admin/history` shows no new row.
- [ ] In a private browser window, open `/admin` and cancel the password prompt. No data is shown.

### B. Phone settings before the accuracy trial

- **iPhone (Safari):** Settings > Privacy & Security > Location Services on > Safari Websites > While Using the App, with **Precise Location** on.
- **Android (Chrome, Samsung Internet):** Location on. In the phone's app location permissions, set the browser to "Allow only while using the app" with **precise location** on. If the browser offers precise or approximate, choose precise.
- Leave Wi-Fi switched on. Phones use nearby Wi-Fi networks to improve indoor location.

### C. Accuracy trial

1. In each of Sewing, Cutting and Warehouse, mark three spots: the middle of the area, near an outside wall or door, and the point furthest from any window.
2. At each spot, with each browser (iPhone Safari, Android Chrome, Samsung Internet), scan a tablet's tag and press the button. Do three reports per spot, about 20 seconds apart. The site accepts up to 5 reports per tablet per minute.
3. Write every attempt in the log below, including failures and timeouts.
4. Afterwards, open `/admin/history`, match each row to the log by time, and open **View map** in satellite view. Note whether the pin is inside the area you were standing in, and roughly how far off it is.

| Time | Tablet | Area | Spot | Phone + browser | Accuracy shown | Pin in the right area? | Rough error (m) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | |

### D. Reading the results

- **Good enough for area-level location** if, in an area, at least 8 reports in 10 put the pin inside the right area and the reported accuracy is under about half the area's narrowest width (for example, better than ±15 m in a 30 m-wide area).
- **Not good enough** if pins often land in the wrong area, or accuracy is usually ±30 m or worse. Then browser location only confirms the building, and the person choosing the area is the better source.
- The accuracy figure is the phone's own estimate, not a guarantee. Indoors the real error can be bigger, which is why the pins are checked against known spots.

## Known limits

- One shared admin password (fine for a short trial; see Admin protection).
- Tablet IDs are guessable. Anyone who knows an ID could send a false report, though reports are limited to 5 per tablet per minute. Before wider use, switch the tags to random codes.
- Each press records the phone's first location fix. Indoors that can be rough, which is exactly what the trial measures.
- Times on the admin pages are UK time.

## Change the design

Colours are at the top of `public/styles.css`. The location pages, the /found page and the admin pages all use it.

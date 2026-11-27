<p align="center"><img src="icons/logo.png" width="140" alt="Antz Cuts logo"></p>

# Antz Cuts: booking + Style Finder for a neighborhood barbershop

Customers pick a service, day and time, and **PayPal** holds the chair with a $5 no-show deposit. The **Style Finder** scans a selfie and shows which of Anthony's services fit. The site installs to a phone's home screen like an app.

## Features

| | |
|---|---|
| **Online booking** | Service, calendar and open time slots. A "Send to Anthony" button opens a pre-filled email. |
| **PayPal no-show deposits** | $5 deposit via PayPal Orders v2 (create + capture on the server). A booking confirms only after PayPal returns `COMPLETED` for the exact amount. |
| **Style Finder** | Scans a camera shot or photo in the browser (MediaPipe), then opens a result page with Anthony's service picks. |
| **Installable app (PWA)** | Manifest, icons and an offline-friendly service worker. |

## Run it locally

Needs **Node.js 18+**. There are no npm packages to install.

```bash
git clone https://github.com/ronwiafejr23/Antz-cuts-webpage-.git
cd Antz-cuts-webpage-
cp .env.example .env        # Windows: copy .env.example .env
```

Add your **Sandbox** `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` from [developer.paypal.com](https://developer.paypal.com) to `.env`, then:

```bash
npm start
```

Open **http://localhost:3000**. On Windows you can also double-click `start-server.bat`.

## Deploy to Render

1. Push this repo to GitHub.
2. On [render.com](https://render.com): **New → Blueprint** → pick this repo. `render.yaml` sets everything up.
3. Paste `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` when Render asks.

## Files

```
index.html  about.html  contact.html  book.html   pages
style-finder.html  style-result.html              scanner and result page
styles.css                                        shared styles
booking.js                                        services, booking flow, PayPal buttons
server.js                                         static server + PayPal Orders API (holds the secrets)
app.js, sw.js, manifest.webmanifest, icons/       installable app
render.yaml                                       one-click Render deploy
.env.example                                      template for your keys
```

## License

[MIT](LICENSE)

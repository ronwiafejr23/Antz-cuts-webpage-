# Antz Cuts

A website for Anthony Williams's barbershop. Customers can see services and prices, learn about Anthony, and book a haircut online. When they book, they can hold their spot by saving a card with Square. They are charged $0, and Anthony only charges a $5 fee if they don't show up.

Final project for Fall Web Design & Development (CSC-2001-01).

## Pages

| Page | What it does |
|---|---|
| `index.html` | Home: services, prices, photos and videos, hours |
| `about.html` | About Anthony and the shop |
| `contact.html` | Contact info and a message form |
| `book.html` | Booking: pick a service, day and time, enter details, hold the spot with Square |
| `admin.html` | Anthony's PIN-protected page to set hours, days off and blocked times, and charge or release no-show holds |

## External API: Square

The booking page uses the [Square API](https://developer.squareup.com/reference/square) and Square's Web Payments SDK.

- `GET /v2/locations` gets the shop's location ID so Square's card form can load.
- `POST /v2/customers` and `POST /v2/cards` save the customer's card ($0 charged).
- `POST /v2/payments` charges the $5 no-show fee, only when Anthony chooses to.

The Square access token is secret, so only the server talks to Square. The token lives in `.env`, which is never committed.

Square is set up and working in sandbox mode. The site is not taking real appointments yet because Anthony is still working toward his barber license.

## Backend (Node.js + Express)

`server.js` is an Express server. It serves the site from the `public` folder and provides these JSON endpoints:

| Method | Endpoint | Returns |
|---|---|---|
| GET | `/api/services` | Anthony's full service menu (name, price, minutes) |
| GET | `/api/services/:id` | One service, for example `/api/services/adult` (404 if the id doesn't exist) |
| GET | `/api/schedule` | Anthony's weekly hours, days off and blocked times (the booking calendar is built from this) |
| GET | `/api/config` | Public Square IDs and the no-show fee for the booking page |
| POST | `/api/hold` | Saves the customer's card with Square and records the hold |
| POST | `/api/admin/login` | Checks Anthony's PIN |
| POST | `/api/admin/schedule` | Saves new hours, days off and blocked times (PIN required) |
| GET | `/api/admin/holds` | Lists saved holds (PIN required) |
| POST | `/api/admin/holds/:id/charge` or `/release` | Charges the no-show fee or releases the card (PIN required) |

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
git clone https://github.com/ronwiafejr23/Antz-cuts-webpage-.git
cd Antz-cuts-webpage-
npm install
cp .env.example .env        # Windows: copy .env.example .env
```

Fill in `.env`:

| Key | What it is |
|---|---|
| `ADMIN_PIN` | Any PIN you choose. It unlocks `/admin.html`. |
| `SQUARE_APPLICATION_ID`, `SQUARE_ACCESS_TOKEN` | From [developer.squareup.com](https://developer.squareup.com): your app, then **Credentials**, then the **Sandbox** tab. |

Then start the server:

```bash
npm start
```

Open http://localhost:3000. On Windows you can also double-click `start-server.bat`.

Without Square keys, the site still runs. The booking page shows a message and a "Book without a card" button.

## Test the backend

With the server running, open these in a browser or use curl:

```bash
curl http://localhost:3000/api/services
curl http://localhost:3000/api/services/adult
curl http://localhost:3000/api/services/nope      # 404: {"error":"No service with that id."}
curl http://localhost:3000/api/schedule
curl http://localhost:3000/api/config
```

To test a booking end to end, go to **Book Now**, pick a service, day and time, enter a name and a 10-digit phone number, and save the Square sandbox test card `4111 1111 1111 1111` (any future expiry, CVV `111`, any ZIP).

## Files

```
server.js            Express server and Square API calls
package.json         project info and the Express dependency
package-lock.json    exact package versions
start-server.bat     Windows shortcut to start the server
.env.example         template for your keys (copy to .env)
public/              everything the browser loads
  index.html  about.html  contact.html  book.html  admin.html
  styles.css           shared styles
  booking.js           booking flow and Square card form
  admin.js             Anthony's schedule editor
  icons/  images and videos
```

<p align="center">
  <img src="https://github.com/KenWeTech/Restoqit/blob/main/logo.png?raw=true" alt="Restoqit Logo" width="200"/>
</p>

# Restoqit

**Monitor it. Shop for it. Restock it.**

Restoqit is a self-hosted companion app for [Grocy](https://grocy.info/) that makes managing your inventory and grocery shopping easier.

Get a quick overview of expired, expiring and low-stock items, manage your grocery lists, and restock your inventory directly as you shop. Shopping Mode allows you to record purchases across multiple stores and import them into Grocy individually or in batches.

With an easy to use interface, offline shopping support, customizable settings and user-specific permissions, Restoqit brings your Grocy inventory management experience to your desktop and mobile devices.

## Features

- **At-a-Glance Overview:** View expired, expiring soon and low-stock items alongside your grocery list.
- **Detailed Views:** Separate pages for Expired, Expiring Soon, Low Stock and Grocery Lists.
- **Interactive Grocery Lists:** Tap items to check them off as you shop, without changing Grocy inventory.
- **Shopping Mode:** Enter purchased quantities, unit or total prices, stores, storage locations and best-before dates. Queue purchases across multiple stores and submit them individually or in batches. Partial purchases can leave the remaining quantity on the list.
- **Interactive Stock Actions (Optional):** Add low-stock or expired items to an available shopping list, or mark expired stock as spoiled.
- **User Permissions:** Admins can control Shopping Mode access and assign all, selected or no grocery lists to individual users. Grocy write access is optional.
- **PWA & Offline Shopping:** Install on supported mobile and desktop browsers, view saved data, and record purchases offline after preparing your lists while connected. Submit them when your server is reachable again.
- **Self-Hosted & Customizable:** Keep your inventory connection on your own server, with light/dark themes, weather, date/time formats and flexible deployment options.

### Screenshots

Main screen
<p align="center">
  <img src="https://github.com/KenWeTech/Restoqit/blob/main/Restoqit_Dash.png?raw=true" alt="Overview" width="800"/>
</p>

Main screen with `dark mode` active
<p align="center">
  <img src="https://github.com/KenWeTech/Restoqit/blob/main/Restoqit_Dash_DarkM.png?raw=true" alt="Overview Dark Mode" width="800"/>
</p>

Grocery list section with menu open
<p align="center">
  <img src="https://github.com/KenWeTech/Restoqit/blob/main/Restoqit_GL.png?raw=true" alt="Grocery List" width="800"/>
</p>

Mobile view in both modes
<p align="center">
  <img src="https://github.com/KenWeTech/Restoqit/blob/main/Restoqit_Mobile.GIF?raw=true" alt="Mobile View" width="300"/>
</p>

## Getting Started (Docker Recommended)

1. **Create a `docker-compose.yml` file:**

```yaml
services:
  restoqit:
    image: ghcr.io/kenwetech/restoqit:latest
    container_name: restoqit
    restart: unless-stopped
    # To enable mDNS discovery, uncomment the line below where host networking is supported.
    # When using host mode, comment out the ports section.
    # network_mode: "host"
    ports:
      - "8686:8686"
    env_file:
      - ./.env
    volumes:
      - ./restoqit_data:/app/data
```

The `restoqit_data` folder stores your database, preserving settings, accounts and recorded purchase transactions across container updates.

2. **Create a `.env` file** in the same directory:

    ```dotenv
    # The port the application will listen on.
    # Default is 8686 if not specified.
    PORT=8686
    
    # The secret key used to sign the session cookie.
    # IMPORTANT: Change this to a long, random, and unique string for production. (see below)
    SESSION_SECRET="a_very_secret_key_for_restoqit"
    
    # Set to 'true' if your application is being served over HTTPS.
    # This ensures cookies are only sent over secure connections.
    # Set to 'false' for local usage without HTTPS.
    SECURE_COOKIE=false
    
    # Set the application's timezone.
    # If not specified, the system's local timezone will be used as the default.
    # Example: "America/New_York"
    #APP_TIMEZONE=
    
    ```

Generate a session secret with `openssl rand -hex 48` or `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` and paste the output into `SESSION_SECRET`. Keep this secret private. Grocy and weather API keys are configured in Settings, not in `.env`.

3.  **Start the container:** Open a terminal in the same directory as your `docker-compose.yml` file and run:

```bash
docker compose up -d
```

4. **Access Restoqit:** Open `http://localhost:8686`, or `http://restoqit.local:8686` if your network and container networking support mDNS. For access from other devices, use the server address.

## First-Time Setup

- **Default Username:** `admin`
- **Default Password:** `password`

Change the default administrator password in Settings before exposing Restoqit to other networks. The warning can be dismissed or suppressed, but doing so does not change the password.

Configure the following in Settings:

1. **Grocy URL:** The full URL to your Grocy instance (e.g., `http://192.168.1.50:9283`).
2. **Grocy API Key:** Your API key generated within Grocy.
3. **Default Grocery List:** Select the list displayed on the Overview. Save the Grocy connection first to load available lists. Restricted users see an authorized list instead if the default is not assigned to them.

### Optional Settings

- **Grocy Write Access:** Enable write access to allow inventory or shopping-list changes. The existing stock actions can be restricted to admins only or enabled for all users. Shopping Mode has its own global switch and individual non-admin permissions. Turning off write access disables both kinds of writes.
- **Grocery List Permissions:** Under User Management, assign all grocery lists, selected grocery lists or no grocery list access to individual non-admin accounts. Administrators always have access to all lists. These permissions apply even with write access disabled.
- **Weather API Settings:** Enter an OpenWeatherMap API key and your location (e.g., New York, NY, USA).
- **Display Settings:** Customize weather units, date/time formats and automatic refresh.

## Shopping Mode

Enable Grocy Write Access and Shopping Mode in Settings. Grant Shopping Mode to any non-admin accounts that need it; they do not need to be administrators.

On the Grocery List page, switch on Shopping Mode, choose your current store and open an item to record what you bought. Adjust its quantity, price, store, location and dates as needed. Save purchase details to the queue or submit immediately. Review the queue to submit selected purchases across one or more stores. Change stores at any time without changing previously saved purchases.

Reopen an item to edit or clear its saved purchase details. Turning Shopping Mode off or closing the purchase form does not discard saved information. If a purchase response is interrupted, check Grocy before resolving its status; do not blindly retry an uncertain stock transaction.

### Offline use

Install Restoqit as a PWA using HTTPS (or localhost for local testing). While connected, open Grocery List and allow it to reach **Offline ready**. Available lists and purchase information are saved on that device. You can continue recording and reviewing purchases when your server is unreachable, including after reopening the prepared PWA. Reconnect and explicitly submit when ready.

Unsubmitted drafts and queues are stored in the browser, not synchronized between devices. Clearing site data can erase them. Offline data reflects the last authorized snapshot; changes to account permissions take effect when the device reconnects. Purchases cannot be submitted without current server authorization.

### HTTPS

`TRUST_PROXY_HOPS` is an optional advanced setting (default 0 for HTTP, 1 for HTTPS behind a single proxy); configure it to match your actual network path.

## Manual Installation (Alternative)

If you prefer to run the application directly without Docker using a release build:

1. **Prerequisites:**
   - [Node.js](https://nodejs.org/) (v18 or later)
   - npm
2. Download the latest release archive (`Restoqit-vX.X.X.zip`) from [Releases](https://github.com/KenWeTech/Restoqit/releases) and extract it.
3. Open a terminal in the extracted `Restoqit` directory, copy `example.env` to `.env` and configure your settings.
4. Install dependencies and start:

```bash
npm install
npm start
```

The application will be available at `http://localhost:8686` or `http://restoqit.local:8686` where mDNS is supported.

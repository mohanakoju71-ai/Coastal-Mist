# Coastal Mist Weather

**Live App:** [Open Coastal Mist Weather](https://ais-pre-i43tcqtmvtu2faz4bdy6ew-252406858603.asia-east1.run.app)

A full-stack weather, air-quality, weather-along-route, and multi-city comparison dashboard built with React, TypeScript, Vite, Tailwind CSS, Leaflet, and Express. Bookmark favourite cities for one-click coordinate-based loading, restore your last viewed city and `°C / °F` preference automatically, compare today against 10 years of historical climate averages, inspect interactive 24-hour temperature curves and daylight sun arcs, export publication-grade PNG summary cards, plan weather-aware routes with a 5-day Best Day optimizer and persistent packing checklist, monitor personal threshold alerts, and browse comfortably on mobile (`375px`) with full keyboard support.

![Coastal Mist Weather Dashboard](src/assets/images/coastal_mist_dashboard_1797173225165.jpg)

---

## Features

### Saved Favourite Cities & Persistent Preferences
- **One-Click Star "Save city" Toggle**: Bookmark or unbookmark the active city right next to the city heading (`Save city` ↔ `Saved`).
- **Clickable Saved Cities Bar (`localStorage`)**: Displays saved cities as keyboard-accessible `<button>` chips above Recent searches, loading live weather directly from stored `{ name, latitude, longitude }` coordinates without re-typing.
- **Duplicate Prevention & Safe Storage**: Prevents saving the same city twice using both coordinate proximity and case-insensitive name matching, with defensive `try/catch` `JSON.parse` validation and one-click `×` removal.
- **Session Memory (`°C / °F` & Last Viewed City)**: Automatically remembers your chosen temperature unit and last viewed city so the dashboard opens right where you left off.
- **Mobile (`375px`) & Keyboard Accessibility**: Responsive layouts tested for zero horizontal scrolling on phone-sized screens, native `<button>` controls, ARIA states, and clear `:focus-visible` focus rings.

### Weather, Historical Climate, Curves & Daylight Arc
- **Live Current Conditions & Quick Refresh**: Displays real-time temperature, feels-like temperature, condition summary, wind speed, relative humidity, daily high/low range, sunrise/sunset, an `"Updated"` timestamp, and a one-click **Refresh** button.
- **Historical Climate Context ("How Unusual Is Today?")**: Compares today's temperature against the 10-year Open-Meteo Archive average for this exact calendar date, complete with an expandable interactive 10-year SVG bar chart and practical takeaway.
- **24-Hour Hourly Strip & Interactive Temperature Curve (`hourly=temperature_2m`)**: Horizontally scrollable 24-hour forecast paired with a pure React + SVG smooth Bézier **24-Hour Temperature Curve** supporting hover, tap, and arrow-key hour inspection with High/Low markers.
- **Timezone-Accurate Daylight & Sun Arc**: Live horizon sun trajectory calculated in the active city's exact local timezone (including half-hour offsets such as IST `+5:30`) with a 1-minute live clock ticker, daylight length, remaining daylight, solar noon, and morning/evening golden hour windows.
- **Interactive 7-Day Forecast**: Click any upcoming day card to preview its detailed conditions and diurnal trend, with a one-click **Back to Today** action.
- **Active Weather Alerts & Quiet Watchlist Notices**: Displays official advisories plus a quiet, dismissible inline alert notice whenever a watched city crosses your custom threshold.
- **Zero-Cost Open-Meteo Resilience Fallback**: Automatically falls back to keyless Open-Meteo geocoding and 7-day/24-hour forecasts if Google Weather credentials are unavailable or reach quota.

### 1-Click Shareable PNG Weather, AQI, Compare & Trip Cards
- **Client-Side Canvas Export Studio**: Generate and preview crisp PNG summary cards for any **City Forecast**, **Air Quality Report**, **Multi-City Comparison**, or **Route Plan** with live **16:9 Landscape / 1:1 Square / 9:16 Story** format switching, **Coastal Light / Deep Ocean Dark** themes, Download PNG, and Copy Image.

### Personal Weather Watchlist & Threshold Alerts
- **Custom Multi-City Alert Rules**: Track saved cities with custom thresholds (`AQI`, `Rain %`, `Temp High/Low`, `Wind`, `UV`), 1-click alert presets, inline threshold editing, optional 15-minute auto-check, and PWA browser notifications.

### Search, Autocomplete & Location Detection
- **Instant Worldwide City Autocomplete**: Debounced zero-cost Open-Meteo city suggestions with full keyboard navigation (`↑` / `↓` / `Enter` / `Esc`) directly inside the main Search Bar.
- **Use My Location (GPS + Automatic IP Fallback)**: Uses browser geolocation when permitted and falls back automatically to approximate network/IP geolocation (`/api/geolocate-ip`) if GPS is unavailable or blocked.
- **Persistent Recent Searches & Featured Cities**: Saves up to 8 recent lookups in `localStorage` alongside quick featured cities and offline sample fallback.

### Multi-City Comparison Workbench (Zero-Cost)
- **Pin Up to 5 Cities + Saved Comparison Sets**: Compare up to 5 cities worldwide persisted in `localStorage`, save and switch named city sets, copy plain-text digests, or export full CSV spreadsheets.
- **Comfort Score Verdict & Baseline `±Δ` Diff Mode**: Computes a 0–100 Weather Comfort Score, highlights category winners (`Best Overall`, `Warmest`, `Coolest`, `Cleanest Air`, `Driest`, `Longest Daylight`), shows live local clocks/timezones, and calculates inline `±Δ` differences relative to any chosen Baseline city.
- **4-Metric 24-Hour Interactive Overlay SVG**: Compare **Temperature**, **Rain Chance (%)**, **Wind Speed**, and **UV Index** across all pinned cities with clickable legend isolation and synchronized hour scrubbing.
- **5-Day Side-by-Side Forecast & Full 26-Metric Matrix**: Shared-scale 5-day Min/Max temperature range bars plus a filterable 26-metric table covering Comfort, Rain & Sky, Wind & Pressure, Sun & Time, and full Air Quality pollutants—with one-click **Dashboard & Map** focus reusing the existing map.

### Weather-Along-Route Planner (Zero-Cost)
- **OSRM + Open-Meteo + Leaflet**: Plan **Driving**, **Cycling**, or **Walking** routes anywhere with worldwide origin/destination autocomplete, one-click **Plan Trip** handoff from the Weather card, departure time picker, and saved routes in `localStorage`.
- **Interactive Severity-Colored Route Map**: Leaflet map with weather-severity-colored road segments, checkpoint weather pins, zoom/fit/fullscreen controls, checkpoint ETA timeline, hazard alerts, and a **Best 24-Hour Departure Window** recommender.
- **Smart "Best Day to Go" (5-Day Optimizer)**: Scores the next 5 days for Road Trip, Picnic/Outdoor, Beach/Cycling, or Stargazing with a 4-factor breakdown (`Rain · Wind · Comfort · Sky`) and one-click **"Plan for [Day]"** departure sync.
- **What to Wear & Pack Checklist**: Translates route temperature swings, UV, wind, and rain timing into a practical packing list with **Day Trip / Overnight** modes, route-saved `localStorage` progress, custom personal items, and one-click **Copy List**.

### Dedicated Air Quality View & Live AQI Map
- **Header View Controls**: Dedicated **ROUTE PLANNER** button and fixed-width **AIR QUALITY ↔ WEATHER** toggle in the top header, plus a compact **Air Quality Summary Card** on the Weather dashboard.
- **Open-Meteo + Optional WAQI Ground Stations**: Live US AQI, European AQI, `PM2.5`, `PM10`, `O₃`, `NO₂`, `SO₂`, `CO`, UV Index, 24-hour hourly AQI forecast, health guidance, and an expandable 6-level EPA/WAQI reference guide.
- **Embedded Real-Time AQI Map with Fullscreen Mode**: Live `aqicn.org` station map synced to the active city with **City (11×)** / **Region (7×)** presets and full-viewport **Fullscreen** (`Esc` to exit).

### Interactive Location & Radar Map
- **Google Maps + RainViewer Precipitation Radar**: Interactive location map with **Click-to-Check Weather**, **Standard / Satellite / Terrain** layers, live **RainViewer** precipitation radar overlay with adjustable opacity (`20%`–`90%`), custom zoom controls, and fullscreen mode.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`, `leaflet`, `@vis.gl/react-google-maps` |
| **Backend** | Express 4, Node.js, `tsx`, `dotenv` |
| **External APIs** | Google Maps Platform (Maps JS, Geocoding v4, Weather v1), Open-Meteo (Forecast, Geocoding, Air Quality), OSRM / FOSSGIS Public Routing, WAQI Geo Feed (optional), `aqicn.org` Maplet, RainViewer Radar API, `ipwho.is` / GeoJS IP Geolocation |

---

## APIs & Environment Variables

Copy `.env.example` to `.env` and configure any optional/primary keys:

| Variable | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | Optional (Open-Meteo fallback built in) | Primary server-side key for Google Geocoding v4 and Google Weather v1. |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | Browser-scoped Google Maps JavaScript API key for the interactive Google location map. |
| `WAQI_API_TOKEN` | Optional | Free token from [aqicn.org/data-platform/token](https://aqicn.org/data-platform/token/) to enrich Air Quality with official ground-station readings. |
| `PORT` | Optional | Server port (defaults to `3000`). |

> **Note:** Open-Meteo Weather/Geocoding/Air Quality, OSRM Route Weather, Multi-City Comparison, the embedded `aqicn.org` map, RainViewer precipitation radar, and approximate IP geolocation fallback all work with **no API keys** at ₹0 cost.

---

## Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (optional)
cp .env.example .env

# 3. Run Express + Vite dev server on port 3000
npm run dev

# 4. Type-check and build for production
npm run lint
npm run build

# 5. Start production server
NODE_ENV=production npm start
```

---

## Deploying to Render (Free)

This repository includes a ready-to-use `render.yaml` Blueprint so you can deploy straight from GitHub with zero API keys required:

### Option A — 1-Click Blueprint Deploy
1. Push this repository to GitHub.
2. In [Render](https://render.com), click **New → Blueprint**, connect your GitHub repo, and click **Apply**.
3. Render automatically provisions the free Node Web Service, runs the build, verifies `/api/health`, and publishes your live `https://<your-app>.onrender.com` URL.

### Option B — Manual Web Service Setup
1. In [Render](https://render.com), click **New → Web Service** and select your GitHub repository.
2. Configure:
   - **Runtime:** `Node`
   - **Build Command:** `npm install --include=dev --legacy-peer-deps && npm run build`
   - **Start Command:** `npx tsx server.ts`
   - **Health Check Path:** `/api/health`
   - **Instance Type:** `Free`
3. Under **Environment Variables**, add:
   - `NODE_ENV` = `production`
   - `NODE_VERSION` = `22.14.0`
   - *(Optional)* `GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `WAQI_API_TOKEN`

---

## Backend API Endpoints

All external requests are proxied through Express in `server.ts` with input validation, timeouts, and bounded caching:

| Method & Route | Description |
| --- | --- |
| `GET /api/health` | Lightweight health check endpoint (`{ status: "ok" }`) for Render zero-downtime deploys. |
| `GET /api/weather/by-city?q=<city>` | Returns normalized current conditions, 24h hourly forecast, 7-day forecast, timezone metadata, and active alerts (Google Weather with automatic Open-Meteo fallback). |
| `GET /api/weather/by-coords?lat=<lat>&lng=<lng>` | Reverse-geocodes coordinates and returns the full normalized weather payload (with automatic Open-Meteo fallback). |
| `GET /api/air-quality?lat=<lat>&lng=<lng>` | Fetches Open-Meteo Air Quality + optional WAQI ground-station data (5-minute cache). |
| `GET /api/route/geocode?q=<query>` | Keyless Open-Meteo worldwide place autocomplete (10-minute cache). |
| `POST /api/route/plan` | Computes OSRM/FOSSGIS route geometry + batched 4-day Open-Meteo hourly weather along route checkpoints (5-minute cache). |
| `POST /api/compare/weather` | Batched Open-Meteo 6-day Forecast + Air Quality comparison for up to 5 cities in a single request (5-minute cache). |
| `GET /api/climate-context?lat=<lat>&lng=<lng>` | Computes 10-year historical temperature averages, anomaly delta, 10-year yearly series, and practical takeaway via Open-Meteo Archive API (24-hour cache). |
| `POST /api/watchlist/check` | Batched live weather and AQI lookup for all watched cities in a single request (5-minute cache). |
| `GET /api/geolocate-ip` | Validates the visitor's public IP and returns an approximate `{ lat, lng, city, region, country }` fallback (5-minute cache). |
| `GET /api/radar/latest` | Returns the latest RainViewer radar frame manifest and max native zoom. |
| `GET /api/radar/tile/:z/:x/:y?path=<path>` | Proxies and caches RainViewer precipitation radar PNG tiles. |
| `GET /api/maps-config` | Supplies client Maps JS availability configuration. |

---

## Project Structure

```text
.
├── server.ts                              # Express API proxy, Open-Meteo fallbacks & Vite server
├── index.html                             # HTML entry point & Google Fonts (Plus Jakarta Sans, DM Sans)
├── metadata.json                          # App metadata & geolocation frame permission
├── .env.example                           # Environment variable template
└── src/
    ├── App.tsx                            # Main dashboard state, preference persistence & view router
    ├── index.css                          # Coastal Mist theme tokens, responsive layouts & component styles
    ├── services/
    │   └── weatherApi.ts                  # Typed client API helpers for weather, AQI, route & comparison
    ├── data/
    │   ├── sampleWeather.ts               # Built-in sample cities, unit converters & weather moods
    │   ├── airQualityLevels.ts            # 6-level US EPA / WAQI scale definitions & pollutant labels
    │   ├── routeWeather.ts                # WMO weather mapper, route hazard scoring & 24h departure windows
    │   └── multiCityCompare.ts            # Comfort score, verdicts, timezone clocks, CSV & digest builders
    └── components/
        ├── SearchBar.tsx                  # Live autocomplete city search, GPS/IP locate & recent history
        ├── CurrentWeatherCard.tsx         # Primary weather showcase card, timestamp & Refresh control
        ├── HourlyForecastRow.tsx          # 24-hour scrollable forecast strip
        ├── WeatherInsightsRow.tsx         # Interactive 24h Temperature Curve & Daylight Sun Arc SVGs
        ├── ForecastRow.tsx                # Clickable 7-day forecast cards
        ├── WeatherAlertBanner.tsx         # Collapsible active weather alert banner
        ├── AirQualitySummaryCard.tsx      # Compact AQI preview card on the Weather dashboard
        ├── AirQualitySection.tsx          # Dedicated Air Quality view, pollutants, 24h AQI & fullscreen map
        ├── MultiCityComparisonSection.tsx # 5-city comparison studio, presets, 5-day grid & 26-metric matrix
        ├── MultiCityHourlyChart.tsx       # 4-metric 24h multi-city SVG overlay chart with hour scrubber
        ├── RoutePlannerSection.tsx        # Weather-along-route planner, hazards & departure recommender
        ├── RouteWeatherMap.tsx            # Leaflet severity-colored route map with fullscreen mode
        ├── WeatherLocationMap.tsx         # Interactive Google Map, layers, RainViewer radar & fullscreen
        └── WeatherSkeleton.tsx            # Full-layout accessible loading skeleton matching all sections
```

---

## Data Sources & Attributions

- **Primary Weather, Geocoding & Location Map**: [Google Maps Platform](https://developers.google.com/maps)
- **Fallback Weather, City Autocomplete, Air Quality & Multi-City Comparison**: [Open-Meteo](https://open-meteo.com/)
- **Route Geometry**: [OSRM](https://project-osrm.org/) & [OpenStreetMap](https://www.openstreetmap.org/copyright)
- **Ground Station AQI & Live AQI Map**: [World Air Quality Index Project (aqicn.org)](https://aqicn.org/)
- **Precipitation Radar Tiles**: [RainViewer](https://www.rainviewer.com/api.html)
- **Approximate IP Geolocation Fallback**: [ipwho.is](https://ipwho.is/) & [GeoJS](https://www.geojs.io/)

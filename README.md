# Coastal Mist Weather

A full-stack weather and air-quality dashboard built with React, TypeScript, Vite, Tailwind CSS, and Express. Search any city worldwide, detect your current location automatically, inspect 24-hour and 7-day forecasts, monitor live air quality and pollutants, and explore interactive location, radar, and AQI maps in a calm, accessible interface.

---

## Features

### Weather & Forecasts
- **Live Current Conditions**: Displays real-time temperature, feels-like temperature, condition description, wind speed, relative humidity, daily high/low range, and local sunrise/sunset times.
- **24-Hour Hourly Forecast**: Horizontally scrollable hourly forecast strip with smooth left/right controls and current-hour highlighting.
- **Interactive 7-Day Forecast**: Click any upcoming day card to preview its detailed conditions, summary, and diurnal hourly trend, with a one-click **Back to Today** action.
- **Animated °C / °F Unit Switch**: Click anywhere on the single sliding-thumb switch to smoothly toggle temperatures (`°C` ↔ `°F`) and wind speeds (`km/h` ↔ `mph`) across current conditions, hourly slots, 7-day cards, and recent search history.
- **Active Weather Alerts**: Displays official weather advisories, watches, and warnings with issuer details, effective timeframe, safety guidance, and dismissible controls.

### Search, History & Location Detection
- **Global City Search**: Search any city worldwide with input validation, loading skeletons, disabled buttons during active requests, and friendly error recovery for unknown cities or offline connections.
- **Use My Location (GPS + Automatic IP Fallback)**:
  - Uses the browser's `navigator.geolocation` API for precise coordinates when permitted.
  - Automatically falls back to approximate network/IP geolocation (`/api/geolocate-ip`) if exact GPS is unavailable, timed out, or blocked by browser/frame policy, accompanied by a brief dismissible notice.
- **Persistent Recent Searches & Featured Cities**: Saves up to 8 recent lookups in `localStorage` with quick-switch, individual removal, and clear-all controls alongside curated featured cities (`Vijayawada`, `Visakhapatnam`, `Hyderabad`, `Bengaluru`, `Chennai`, `London`, `Tokyo`) and built-in offline sample fallback.

### Dedicated Air Quality View & Live AQI Map
- **Header View Switch & Weather Summary Card**: Toggle seamlessly between the **Weather** dashboard and the dedicated **Air Quality** view from the top-right header while keeping city search persistent across both views. A compact **Air Quality Summary Card** also appears on the Weather view for at-a-glance AQI and pollutant checks.
- **Open-Meteo + Optional WAQI Ground Stations**:
  - Works out of the box using the free keyless **Open-Meteo Air Quality API** for live US AQI, European AQI, pollutant concentrations (`PM2.5`, `PM10`, `O₃`, `NO₂`, `SO₂`, `CO`), UV Index, and a 24-hour hourly AQI forecast.
  - Automatically upgrades headline AQI readings with nearby official government ground-station data, dominant pollutant, and agency attributions whenever an optional `WAQI_API_TOKEN` is configured.
- **Health Guidance & 6-Level Scale Guide**: Displays real-time Health Implications and PM2.5 Cautionary Statements alongside an expandable 6-level US EPA / WAQI reference table (`Good` through `Hazardous`) highlighting the active band.
- **Embedded Real-Time AQI Map with Fullscreen Mode**: Integrates the live `aqicn.org` station map synced to the active city's coordinates with **City (11×)** and **Region (7×)** zoom presets plus a top-left **Fullscreen** toggle (directly below the map zoom controls) that expands the map to 100% of the viewport with `Esc` and **Exit** support.

### Interactive Location & Radar Map
- **Google Maps Integration**: Interactive location map pinned to the active city with **Click-to-Check Weather** anywhere on the globe.
- **Map Layers & Precipitation Radar**: Switch between **Standard**, **Satellite**, and **Terrain** base layers, and toggle a live **RainViewer** precipitation radar overlay with a color intensity legend and adjustable opacity slider (`20%`–`90%`).
- **Custom View Controls**: Includes **City / Region** presets, `+/-` step zoom with live zoom readout, and a full-viewport **Fullscreen** toggle (with `Esc` key support and a compact city/coordinate header).

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`, `@vis.gl/react-google-maps` |
| **Backend** | Express 4, Node.js, `tsx`, `dotenv` |
| **External APIs** | Google Maps Platform (Maps JS, Geocoding v4, Weather v1), Open-Meteo Air Quality API, WAQI Geo Feed (optional), `aqicn.org` Maplet, RainViewer Radar API, `ipwho.is` / GeoJS IP Geolocation |

---

## APIs & Environment Variables

Copy `.env.example` to `.env` and configure the environment variables below:

| Variable | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | Yes (for live weather & geocoding) | Server-side key for Google Geocoding API v4 and Google Weather API v1. |
| `VITE_GOOGLE_MAPS_API_KEY` | Yes (for interactive location map) | Browser-scoped Google Maps JavaScript API key for rendering the interactive map. |
| `WAQI_API_TOKEN` | Optional | Free token from [aqicn.org/data-platform/token](https://aqicn.org/data-platform/token/) to enrich Air Quality with live government ground-station readings. |
| `PORT` | Optional | Server port (defaults to `3000`). |

> **Note:** Open-Meteo Air Quality, the embedded `aqicn.org` map, RainViewer precipitation radar, and approximate IP geolocation fallback all work with **no additional API keys**. Built-in sample city data is also available as an offline fallback.

---

## Getting Started

### Prerequisites
- **Node.js** `20+` (or `22+`)
- **npm** (or `bun`)

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
```bash
cp .env.example .env
```
Edit `.env` and add your `GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, and (optionally) `WAQI_API_TOKEN`.

### 3. Run in development
Starts the Express API server with Vite middleware on port `3000`:
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

### 4. Type-check and build for production
```bash
npm run lint
npm run build
```

### 5. Start the production server
```bash
NODE_ENV=production npm start
```

---

## Backend API Endpoints

All external requests are proxied through Express in `server.ts` so server secrets stay off the client:

| Method & Route | Description |
| --- | --- |
| `GET /api/weather/by-city?q=<city>` | Forward-geocodes a city name and returns normalized current conditions, 24h hourly forecast, 7-day forecast, and active alerts. |
| `GET /api/weather/by-coords?lat=<lat>&lng=<lng>` | Reverse-geocodes coordinates and returns the full normalized weather payload. |
| `GET /api/air-quality?lat=<lat>&lng=<lng>` | Fetches Open-Meteo Air Quality + optional WAQI station data (5-minute cache). |
| `GET /api/geolocate-ip` | Validates the visitor's public IP and returns an approximate `{ lat, lng, city, region, country }` fallback (5-minute cache). |
| `GET /api/radar/latest` | Returns the latest RainViewer radar frame manifest and max native zoom. |
| `GET /api/radar/tile/:z/:x/:y?path=<path>` | Proxies and caches RainViewer precipitation radar PNG tiles. |
| `GET /api/maps-config` | Supplies client Maps JS availability configuration. |

---

## Project Structure

```text
.
├── server.ts                          # Express API proxy & Vite dev/static server
├── index.html                         # HTML entry point & Google Fonts (Plus Jakarta Sans, DM Sans)
├── metadata.json                      # App metadata & geolocation frame permission
├── .env.example                       # Environment variable template
└── src/
    ├── App.tsx                        # Main dashboard state, geolocation orchestrator & layout
    ├── index.css                      # Coastal Mist theme tokens, responsive layout & AQI band styles
    ├── services/
    │   └── weatherApi.ts              # Typed client helpers for weather, AQI, radar & IP fallback
    ├── data/
    │   ├── sampleWeather.ts           # Built-in sample cities, unit converters & weather mood helpers
    │   └── airQualityLevels.ts        # 6-level US EPA / WAQI scale definitions & pollutant labels
    └── components/
        ├── SearchBar.tsx              # City search, Use My Location, recent history & feedback notices
        ├── CurrentWeatherCard.tsx     # Primary weather showcase card & metric grid
        ├── HourlyForecastRow.tsx      # 24-hour scrollable forecast strip
        ├── ForecastRow.tsx            # Clickable 7-day forecast cards
        ├── WeatherAlertBanner.tsx     # Collapsible active weather alert banner
        ├── AirQualitySummaryCard.tsx  # Compact AQI preview card on the Weather dashboard
        ├── AirQualitySection.tsx      # Dedicated Air Quality view, pollutants, 24h AQI, level guide & fullscreen aqicn map
        ├── WeatherLocationMap.tsx     # Interactive Google Map, layers, RainViewer radar & fullscreen
        └── WeatherSkeleton.tsx        # Accessible loading skeleton matching dashboard geometry
```

---

## Data Sources & Attributions

- **Weather, Geocoding & Location Map**: [Google Maps Platform](https://developers.google.com/maps)
- **Air Quality Forecast & Pollutants**: [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api)
- **Ground Station AQI & Live AQI Map**: [World Air Quality Index Project (aqicn.org)](https://aqicn.org/)
- **Precipitation Radar Tiles**: [RainViewer](https://www.rainviewer.com/api.html)
- **Approximate IP Geolocation Fallback**: [ipwho.is](https://ipwho.is/) & [GeoJS](https://www.geojs.io/)

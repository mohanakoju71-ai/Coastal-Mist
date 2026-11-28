# Coastal Mist Weather 🌤️

A calm, responsive, data-driven weather dashboard built during my web development internship. Designed around the **Coastal Mist** palette, the app separates meteorological data from UI presentation and combines real-time forecasts, conditional weather-mood styling, severe weather alerts, and an interactive Google Map with live precipitation radar.

---

## 🎯 Internship Progress

### Week 1 — Foundation & Layout
- Built a clean, semantic, responsive weather dashboard layout centered around a calm Coastal Mist CSS variable system (`:root` tokens, zero inline styles).
- Established current weather readings, responsive forecast cards, and accessible typography (`Plus Jakarta Sans` + `DM Sans` with tabular numerals).

### Week 2 — Data-Driven UI, Unit Conversion & Full Interactivity
- **Data Separated from Display:** Replaced static markup with structured data objects (`current`, 24-hour `hourly`, and 7-day `forecast` arrays) so changing data dynamically updates the entire dashboard.
- **Single Source of Truth (°C → °F):** All temperatures are stored canonically in Celsius and converted only at render time using `Math.round(c * 9 / 5 + 32)` so readings never drift.
- **Condition-to-Emoji Helper:** Maps weather conditions (`sunny`, `partly cloudy`, `cloudy`, `rain`, `thunderstorm`, `windy`, `snow`) to clear native weather emojis across every view.
- **Form Validation & Search History:** Prevents page reload on submit, rejects empty searches and invalid cities with clear inline error feedback + retry/sample fallback, and saves recent searches in `localStorage`.
- **Stretch Goal — Conditional Weather Moods:** Dynamically shifts the full-page color palette based on active weather (`sunny`, `partly-cloudy`, `cloudy`, `rainy`, `stormy`, `cool`).

---

## ✨ Key Features Built

- **Dynamic Current, 24-Hour & 7-Day Views:** Click any day in the 7-day strip to inspect its forecast, scroll through 24 hourly readings, and view feels-like temperature, humidity, wind speed, sunrise, and sunset.
- **Conditional Severe Weather Alert Banner:** Displays a warm-amber alert banner strictly when severe weather is active for the selected city, complete with expandable safety guidance, official source attribution, and a dismiss button.
- **Automatic GPS Location Detection:** One-click **Use My Location** lookup using browser geolocation + reverse geocoding.
- **Interactive Google Map & Live Radar:**
  - Click anywhere on the map to fetch weather for those exact coordinates.
  - Switch between **Standard**, **Satellite (Hybrid with labels)**, and **Terrain** base maps.
  - Toggle an independent live **Weather Radar** precipitation overlay with a color-coded intensity legend and real-time opacity slider (`20%`–`90%`).
  - Custom **City / Region / + −** zoom controller and an in-place **Fullscreen** overlay (`Esc` to exit) that expands without reloading the map.
- **Resilient UX & Loading States:** Shimmer loading skeletons matching card geometry, graceful fallback to bundled sample cities if offline/unavailable, and full `prefers-reduced-motion` support.

---

## 🛠️ Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend Proxy:** Node.js + Express (`server.ts`)
- **Maps & Weather Data:**
  - Google Maps Platform (`@vis.gl/react-google-maps`, Maps JavaScript API, Geocoding API v4, Weather API v1)
  - RainViewer Public Weather Maps API (server-cached precipitation radar tiles with client-side canvas overzooming)

---

## 🏗️ Architecture Overview

```text
Browser (React + TypeScript)
 ├── Weather Dashboard UI (Current, 24h Hourly, 7-Day, Alerts, Search History)
 ├── Interactive Google Map (Standard / Satellite / Terrain + Zoom + Fullscreen)
 └── Weather Radar Canvas Layer (smooth overzooming for z > 7)
        │
        ▼  Same-origin requests (keeps API keys server-side & avoids CORS)
Express Server Proxy (server.ts)
 ├── GET /api/weather/by-city    → Google Geocoding v4 + Weather API v1
 ├── GET /api/weather/by-coords  → Reverse Geocoding v4 + Weather API v1
 ├── GET /api/radar/latest       → Cached RainViewer manifest (5-min TTL)
 └── GET /api/radar/tile/:z/:x/:y → Validated & cached radar PNG tiles


// Loads a local .env file if present (see .env.example). Safe no-op in
// hosts that already inject real environment variables.
require('dotenv').config();

const express = require('express');
const fetch = require('node-fetch');
const WebSocket = require('ws');
const http = require('http');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { createSessionGuard } = require('./session-guard');

// ATASOFT: PORT is now configurable via env (most hosts assign this),
// defaulting to 4000 for local/dev use - matches DEPLOYMENT.md.
const PORT = process.env.PORT || 4000;
// ATASOFT CRITICAL BUGFIX: per the official 24data API docs, /acft-data is
// the MAIN ATC24 server's aircraft traffic; /acft-data/event is a SEPARATE,
// occasional "event server" (special events only) with little to no traffic
// most of the time. This was polling the event endpoint, which is almost
// certainly why the radar showed few or no aircraft under normal conditions.
const API_URL = 'https://24data.ptfs.app/acft-data';
const POLL_INTERVAL_MS = 3000;
const FLIGHTPLAN_TTL_MS = 60 * 60 * 1000; // 1 hour
const MISSING_AC_TTL_MS = 120 * 1000; // 30 seconds
const lastSeenMap = new Map(); // key: playerName, value: last seen timestamp

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const altitudeThreshold = 100;
const groundSpeedThreshold = 100;

// ATASOFT: this used to be a single hardcoded origin belonging to the
// upstream author's own GitHub Pages deployment (https://t-arpin.github.io),
// plus a personal dev IP. Neither is meaningful for an ATASOFT deployment.
// Set ALLOWED_ORIGINS (comma-separated) in the environment for production;
// these defaults cover the ATASOFT production domain and common local dev
// setups so the app still runs out of the box.
const allowedOrigins = (process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : [
        'https://atc24radar.atasoft.xyz',
        'http://localhost:5500',
        'http://127.0.0.1:5500',
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost:4000',
        'http://127.0.0.1:4000',
    ]
).filter(Boolean);

app.use(express.static('public'));
app.use(cors({ origin: allowedOrigins }));

// Middleware to protect all GET requests
app.use((req, res, next) => {
    if (req.method === 'GET') {
        // ATASOFT fix: same-origin fetch() calls (which is exactly what this
        // frontend does - it's served from the same domain as the API, per
        // DEPLOYMENT.md) do NOT send an Origin header at all; browsers only
        // attach Origin for actually cross-origin requests. Falling back to
        // Referer was unreliable (stripped by Referrer-Policy, ad blockers,
        // privacy modes, some proxies/CDNs) and caused the legitimate
        // same-domain frontend to get 403'd on every request. Since a
        // cross-site attacker's browser DOES always send Origin (even for
        // GET), it's enough - and more robust - to only enforce the
        // allowlist when Origin is actually present.
        const origin = req.get('Origin');
        // Exact match, not startsWith: startsWith let
        // "https://atc24radar.atasoft.xyz.evil.com" pass before, since it
        // starts with the allowed string.
        const allowed = !origin || allowedOrigins.includes(origin);

        if (!allowed) {
            const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
            console.warn(`403 Forbidden request from IP: ${ip}, Origin: ${origin}`);
            // ATASOFT: this used to sendFile('403.html'), a file that does not
            // exist anywhere in the project - any actual 403 would have
            // crashed the request with an ENOENT error. Inlined instead.
            return res.status(403).type('html').send(
                '<!doctype html><meta charset="utf-8"><title>403 Forbidden</title>' +
                '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;' +
                'background:#060814;color:#f2f2fb;font-family:system-ui,sans-serif;">' +
                '<p>403 &mdash; Forbidden</p></body>'
            );
        }
    }
    next();
});

const getLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute window
    max: 60, // max 30 requests per IP per minute
    message: 'Too many requests from this IP, please try again later.',
    standardHeaders: true,
    legacyHeaders: false,
});

app.use((req, res, next) => {
    if (req.method === 'GET') {
        getLimiter(req, res, next);
    } else {
        next();
    }
});

app.get('/approaches/:icao', (req, res) => {
    const airport = req.params.icao.toUpperCase();
    if (!/^[A-Z]{4}$/.test(airport)) {
        return res.status(400).json({ error: 'Invalid airport code' });
    }
    // ATASOFT bugfix: this pointed at src/assets/maps/<airport>, which never
    // existed - the approach charts actually live under public/assets/maps/.
    // The endpoint 404'd unconditionally before this fix.
    const folder = path.join(__dirname, '..', 'public', 'assets', 'maps', airport);

    fs.readdir(folder, (err, files) => {
        if (err) return res.status(404).json({ error: `Airport not found, ${folder}` });

        const svgs = files.filter(f => f.endsWith('.svg') && f.toUpperCase() !== 'GROUND.SVG');
        res.json(svgs);
    });
});

// ATASOFT: confirmed correct against the official 24data API docs -
// GET https://24data.ptfs.app/atis returns ATIS[] for every airport in one
// call (no per-airport route upstream), which is why this is cached locally
// and served per-ICAO below.
const atisCache = {};

async function updateAtisData() {
  try {
    const response = await fetch('https://24data.ptfs.app/atis');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const atisList = await response.json();

    // ATASOFT bugfix: the previous version compared atisCache[airport] to
    // entry.letter *after* already overwriting atisCache[airport] with
    // entry.letter on the line above, so the comparison could never be
    // true, and the (dead) branch referenced an undefined `atisFullData`
    // variable that would have thrown if it were ever reached. Simplified
    // to what's actually used downstream: the current letter per airport.
    for (const entry of atisList) {
      if (atisCache[entry.airport] !== entry.letter) {
        console.log(`ATIS changed for ${entry.airport}: ${atisCache[entry.airport] ?? '(none)'} \u2794 ${entry.letter}`);
      }
      atisCache[entry.airport] = entry.letter;
    }
  } catch (err) {
    console.error('Error updating ATIS cache:', err.message);
  }
}
setInterval(updateAtisData, 6000);

const requireSession = createSessionGuard();

app.get('/atis/:icao', requireSession, (req, res) => {
    const icao = req.params.icao.toUpperCase();
    const atis = atisCache[icao];

    if (atis) {
        res.json({ airport: icao, letter: atis });
    } else {
        res.status(404).json({ error: 'ATIS data not available for this airport.' });
    }
});

// Internal flight plan storage by playerName
const flightPlanMap = new Map(); // key: playerName, value: { ...flightPlan, timestamp }

// Cleanup old flight plans every 1 minute
setInterval(() => {
    const now = Date.now();
    for (const [playerName, plan] of flightPlanMap.entries()) {
        if (now - plan.timestamp > FLIGHTPLAN_TTL_MS) {
            flightPlanMap.delete(playerName);
        }
    }
}, 60000);

// WebSocket to 24data for flight plan stream
const externalWS = new WebSocket('wss://24data.ptfs.app/wss');

externalWS.on('open', () => {
    console.log('Connected to 24data WebSocket for flight plans');
});

externalWS.on('message', (data) => {
    try {
        const msg = JSON.parse(data);
        const { t: type, d: payload } = msg;

        // ATASOFT: matches the main-server data source above (API_URL) -
        // EVENT_FLIGHT_PLAN corresponds to the separate event server and
        // would never match main-server aircraft/callsigns.
        if (type === 'FLIGHT_PLAN') {
            const playerName = payload.robloxName; // NEW: use playerName instead of callsign

            if (!playerName) {
                console.warn('FLIGHT_PLAN missing playerName. Skipping.');
                return;
            }

            const sanitizedPlan = {
                callsign: payload.callsign,
                aircraft: payload.aircraft,
                flightrules: payload.flightrules,
                departing: payload.departing,
                arriving: payload.arriving,
                route: payload.route,
                flightlevel: payload.flightlevel,
                timestamp: Date.now()
            };

            flightPlanMap.set(playerName, sanitizedPlan);
            console.log(`Stored flight plan for player: ${playerName}, with callsign : ${payload.callsign}`);
        }
    } catch (err) {
        console.error('Error parsing flight plan message:', err.message);
    }
});

externalWS.on('error', (err) => {
    console.error('WebSocket error (flight plan):', err.message);
});

externalWS.on('close', () => {
    console.warn('24data flight plan WebSocket closed');
});

let latestEnrichedData = {};

async function fetchAircraftData() {
    try {
        const res = await fetch(API_URL);
        const rawData = await res.json();

        const enrichedData = {};
        const now = Date.now();
        const currentPlayers = new Set();

        for (const [callsign, ac] of Object.entries(rawData)) {
            const playerName = ac.playerName;
            if (playerName) {
                currentPlayers.add(playerName);
                lastSeenMap.set(playerName, now);
            }

            const flightPlan = playerName ? flightPlanMap.get(playerName) ?? null : null;
            const flightStatus = updateFlightStatus(callsign, ac, flightPlan);

            enrichedData[callsign] = {
                heading: ac.heading,
                altitude: ac.altitude,
                playerName,
                aircraftType: ac.aircraftType,
                position: ac.position,
                speed: ac.speed,
                wind: ac.wind,
                isOnGround: ac.altitude < altitudeThreshold && ac.groundSpeed < groundSpeedThreshold,
                isTaxiing: ac.isOnGround,
                groundSpeed: ac.groundSpeed,
                flightPlan,
                flightStatus
            };
        }

        // Remove flight plans for missing aircraft
        for (const [playerName, lastSeen] of lastSeenMap.entries()) {
            if (!currentPlayers.has(playerName) && now - lastSeen > MISSING_AC_TTL_MS) {
                flightPlanMap.delete(playerName);
                lastSeenMap.delete(playerName);
            }
        }

        // Save for GET endpoint
        latestEnrichedData = enrichedData;

        // Still broadcast via WebSocket to your own clients (if needed)
        const packet = JSON.stringify({
            type: 'ENRICHED_AIRCRAFT_DATA',
            data: enrichedData
        });
        wss.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(packet);
            }
        });

    } catch (err) {
        console.error('Error fetching aircraft data:', err.message);
    }
}

// NEW: GET endpoint for frontend polling
app.get('/data', (req, res) => {
    res.json(latestEnrichedData);
});

const aircraftStates = {}; // keyed by callsign

function stationaryFor(callsign, ms) {
    const s = aircraftStates[callsign];
    return s && Date.now() - s.lastPositionTime >= ms;
}

function updateFlightStatus(callsign, ac, flightPlan) {
    if (!flightPlan) return "No FLP";
    if (!aircraftStates[callsign]) {
        aircraftStates[callsign] = {
            lastState: "parked",
            lastPositionTime: Date.now(),
            cruiseAltitude: flightPlan?.flightlevel ? flightPlan.flightlevel * 100 : null,
            lastAltitude: ac.altitude,
            lastOnGround: ac.isOnGround,
            lastFlightPlanCallsign: flightPlan?.callsign || null
        };
    }

    const s = aircraftStates[callsign];
    let state = s.lastState;

    const cruiseAlt = s.cruiseAltitude || (flightPlan?.flightlevel ? flightPlan.flightlevel * 100 : null);

    // Detect new flight plan (reset landed lock)
    const newPlan = flightPlan?.callsign && flightPlan.callsign !== s.lastFlightPlanCallsign;
    if (newPlan) {
        s.lastFlightPlanCallsign = flightPlan.callsign;
        if (state === "landed") {
            state = "parked"; // start parked
        }
    }

    // Update stationary timer
    if (ac.groundSpeed < 1 && ac.isOnGround) {
        // stationary
    } else {
        s.lastPositionTime = Date.now();
    }

    // Handle sticky landed
    if (state === "landed") {
        if (stationaryFor(callsign, 5 * 60 * 1000)) {
            state = "parked";
        }
        if (ac.isOnGround) {
            // If still landed and no new plan, don't change
            s.lastAltitude = ac.altitude;
            s.lastOnGround = ac.isOnGround;
            s.lastState = state;
            return state;
        } 
    }

    // State logic
    if (ac.isOnGround) {
        if (!s.lastOnGround && ac.altitude < 50) {
            state = "landed";
        } else if (ac.groundSpeed > 1) {
            state = "taxiing";
        } else if (stationaryFor(callsign, 5 * 60 * 1000)) {
            state = "parked";
        }
    } else {
        if (ac.altitude > s.lastAltitude + 50 && cruiseAlt && ac.altitude < cruiseAlt - 500) {
            state = "climbing";
        } else if (cruiseAlt && Math.abs(ac.altitude - cruiseAlt) <= 500) {
            state = "cruising";
        } else if (ac.altitude < s.lastAltitude - 50 && cruiseAlt && ac.altitude < cruiseAlt - 500) {
            state = "descending";
        }
        if (isNaN(cruiseAlt)) {
            state = "inFlight";
        }
    }

    // Save changes
    s.lastState = state;
    s.lastAltitude = ac.altitude;
    s.lastOnGround = ac.isOnGround;

    return state;
}

setInterval(fetchAircraftData, POLL_INTERVAL_MS);
fetchAircraftData();

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});

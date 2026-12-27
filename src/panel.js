// Panel feature module: aircraft/airport panels, flight strips, flight board, ATIS generator and airport UI extracted from src/main.js.
import { ctx } from './radarContext.js?v=804894396';
import AircraftWikiMap from "../src/data/AircraftWikiMap.js?v=804894396";
import AircraftPhotoOverrides from "../src/data/AircraftPhotoOverrides.js?v=804894396";
import airportInfo from '../src/data/AirportInfo.js?v=804894396';
import { parseAtisRunways, atisApproachCue } from './approachAtis.js?v=804894396';
import { initEmergencyModule, evaluateEmergenciesAndTraffic, getActiveTrafficConflicts, getRunwayOccupancy, setTrafficArea, setTrafficNudgeGate, setActiveStation, isTrafficPointInMyArea, isPointInActiveStationArea, setAlertCardSink } from './emergency.js?v=804894396';
import { initCentreModule, evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, requestCentreRoute, getCentreRoute, isCentreModeEnabled, isCentreAutoRouteEnabled, turnDirection, applyCentreConfiguration, getArrivalBriefing, getCentreAdviceSummaries, resetCentreTrafficAdvice, acknowledgeGoAround, hideCentreRoutePanel } from './centre.js?v=804894396';
import { initRadarTheme, setRadarMode, DEFAULT_RADAR_MODE } from './radarTheme.js?v=804894396';
import { safePhotoSrc, photoLoadOutcome, photoPlaceholderText, nextPhotoToken, photoRequestIsCurrent } from './photoFrame.js?v=804894396';
import { findAirportMatch, openAirportPanel, refreshAirportPanel, closeAirportPanel, isAirportPanelOpen, getAirportPanelCode } from './airportPanel.js?v=804894396';
import { refreshAirportFlights, filedPlansFor, filedListFor } from './airportFlights.js?v=804894396';
import { initFlightBoard, onFlightBoardChange, flightKeyFor, getFlightField, getFlightRecord, formatFlightMeta, setFlightField, applyFlightPatch, isFlightBoardShared, flushFlightBoard, setFlightBoardClaimProvider, getFlightAmendmentPermission, getLastAmendmentBlock, claimFromPositions } from './flightBoard.js?v=804894396';
import { initAtisPanel, parsePublishedAtis, getPublishedAtisFor } from './atisPanel.js?v=804894396';
import { initVoiceSettings, announceAtisChange, announceClaim, announceQueue, announceOnline, announceAirspace, announceTraffic, announceNotice, cancelSpeech, ordinal, speak } from './voice.js?v=804894396';
import { renderTaxiClearancePanel } from './taxiClearancePanel.js?v=804894396';
import { assetUrl } from './assetUrl.js?v=804894396';
import { activateStation, applyAmendmentLocks, applyApproachChartStyle, applyChartMapStyle, applyLevelMatch, applyRunwaySelection, approachAidsVisible, approachSearchQuery, chartKindLabel, chartOffsetTransform, commitRowOpsField, currentControllerLabel, getWorldUnitsPerPixel, initSentenceHelper, markFiledOnlyRow, planFlightKey, redrawAllRunwayAids, refreshAutoSquawkButtons, removeApproachSVG, removeRunwayAid, renderRunwayAidToggles, routePreviewDeps, sameOriginLogoUrl, setActiveChartSvg, syncRowOpsTitle } from './radarCore.js?v=804894396';
import { airportNameOf, atcText, fpField, selectAircraftById } from './drawer.js?v=804894396';
import { buildAltitudeHistoryHTML, buildRouteProgressHTML, computeEtaText, renderAircraftTelemetry } from './telemetry.js?v=804894396';
import { addAirportChart, applyTaxiwayChartStyle, loadAirportData, loadGroundDisplay } from './split.js?v=804894396';
import { scopePositionsAt } from './badge.js?v=804894396';
import { announceEvent } from './toast.js?v=804894396';
import { updateLabel } from './hover.js?v=804894396';
import { buildAtisBroadcast } from './arrivalBriefing.js?v=804894396';

if (typeof window !== 'undefined' && !window.__atasoftReadAtisReady) {
    window.__atasoftReadAtisReady = true;
    window.addEventListener('atasoft:read-atis', (event) => {
        const d = event && event.detail ? event.detail : {};
        const letter = String(d.letter || '').trim().toUpperCase();
        const text = String(d.text || '').trim();
        const station = String(d.station || '').trim().toUpperCase();
        if (!letter && !text) return;
        // READ ATIS speaks the same FAA/NATO broadcast the ATIS change
        // announcement uses (src/arrivalBriefing.js buildAtisBroadcast):
        // "Information Kilo", ICAO letters, runway and altimeter in words.
        const spoken = buildAtisBroadcast({ airport: station, letter, content: text }, { spoken: true }) || text;
        speak(spoken, { force: true, interrupt: true, volume: 0.95, key: `atis-read:${station}:${letter}:${Date.now()}`, cooldownMs: 0 });
    });
}

export function airlineKey(value) {
    return String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

export function resolveAirlineRecord(value) {
    const key = airlineKey(value);
    if (!key) return null;
    return ctx.airlineRegistryByAlias.get(key) || null;
}

export function loadAirlineLogos() {
    if (ctx.ATASOFT_GUEST) return;
    const urls = [`${ctx.apiBase}/logos.php`, assetUrl('public/assets/airline-logos.json')];
    (async () => {
        for (const url of urls) {
            try {
                const r = await fetch(url, { cache: 'no-store' });
                if (r.ok) {
                    const json = await r.json();
                    if (json && typeof json === 'object' && Object.keys(json).length > 0) {
                        for (const [k, v] of Object.entries(json)) {
                            if (v) ctx.airlineLogoMap.set(k, sameOriginLogoUrl(v));
                        }
                        if (ctx.curentAircraftId && ctx.aircraftData[ctx.curentAircraftId]) {
                            updateOverlay(ctx.curentAircraftId, ctx.aircraftData[ctx.curentAircraftId]);
                        }
                        return;
                    }
                }
            } catch (_) {}
        }
    })();
}

export function loadAdminAircraftImages() {
    if (ctx.ATASOFT_GUEST) return;
    fetch(`${ctx.apiBase}/aircraft-images.php`, { credentials: 'same-origin', cache: 'no-store' })
        .then(response => response.ok ? response.json() : null)
        .then(data => {
            if (!data || !Array.isArray(data.entries)) return;
            ctx.adminAircraftImages = data.entries.filter(entry => entry && entry.airline && entry.url);
        })
        .catch(() => {});
}

export function normalizeAircraftImageModel(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function aircraftImageModelMatches(entryModel, info, typeCode) {
    const wanted = normalizeAircraftImageModel(entryModel);
    if (!wanted) return true; // airline-wide image
    const type = normalizeAircraftImageModel(typeCode);
    const raw = normalizeAircraftImageModel(info?.aircraftType);
    if (!type && !raw) return false;
    return wanted === type || wanted === raw
        || (raw.length >= 4 && raw.includes(wanted))
        || (wanted.length >= 4 && wanted.includes(raw));
}

export function aircraftImageAirlineMatches(entry, id, info) {
    const wanted = airlineKey(entry.airline);
    if (!wanted) return false;
    const candidates = airlineLogoCandidates(id, info).map(airlineKey);
    if (candidates.includes(wanted)) return true;
    const wantedRecord = resolveAirlineRecord(entry.airline);
    const identity = airlineIdentityFor(id, info);
    return !!(wantedRecord && identity && wantedRecord.icao === identity.icao);
}

export function findAdminAircraftImage(id, info, typeCode) {
    const matches = ctx.adminAircraftImages.filter(entry =>
        aircraftImageAirlineMatches(entry, id, info)
        && aircraftImageModelMatches(entry.model, info, typeCode));
    if (!matches.length) return null;
    // A model-specific image beats the airline's default; newest wins a tie.
    matches.sort((a, b) => {
        const aSpecific = a.model ? 1 : 0;
        const bSpecific = b.model ? 1 : 0;
        if (aSpecific !== bSpecific) return bSpecific - aSpecific;
        return Number(b.added_at || 0) - Number(a.added_at || 0);
    });
    return matches[0];
}

export function airlineCandidates(id, info) {
    const out = [];
    const add = (value) => {
        const text = String(value || '').trim();
        if (!text) return;
        const upper = text.toUpperCase();
        if (!out.includes(upper)) out.push(upper);
        const key = airlineKey(text);
        if (key && !out.includes(key)) out.push(key);
    };

    if (id) {
        const carrier = String(id).split("-")[0].trim();
        add(carrier);
        add(ctx.callsignMap.get(carrier));
        add(ctx.airlineMap.get(carrier));
        const prefix = carrier.match(/^([A-Za-z]{2,4})/);
        if (prefix) add(prefix[1]);
    }

    const fp = info?.flightPlan || null;
    if (fp) {
        add(fp.airline);
        add(fp.airlineName);
        add(fp.icao);
        add(fp.iata);
        const fpCallsign = String(fp.callsign || '');
        const prefix = fpCallsign.match(/^([A-Za-z]{2,4})/);
        if (prefix) add(prefix[1]);
    }
    return out;
}

export function airlineIdentityFor(id, info) {
    const candidates = airlineCandidates(id, info);
    for (const candidate of candidates) {
        const record = resolveAirlineRecord(candidate);
        if (record) return record;
    }
    return null;
}

export function getAirlineIcao(id, info) {
    if (!id) return null;
    const candidates = airlineCandidates(id, info);

    // Direct logo-map keys (admin may have entered ICAO, IATA, callsign or
    // name). Exact first, then a normalised comparison.
    for (const candidate of candidates) {
        if (ctx.airlineLogoMap.has(candidate)) return candidate;
    }
    for (const candidate of candidates) {
        const key = airlineKey(candidate);
        for (const [logoKey] of ctx.airlineLogoMap) {
            if (airlineKey(logoKey) === key) return logoKey;
        }
    }

    // World airline registry: an ICAO here is authoritative even when the
    // airline has no logo (or is not flying in this session at all).
    const identity = airlineIdentityFor(id, info);
    if (identity) return identity.icao;

    // Game nickname maps still cover private/GA callsigns the registry does
    // not list; keep their ICAO for the callsign display.
    const carrier = String(id).split("-")[0].trim();
    const fromCallsignMap = ctx.callsignMap.get(carrier);
    if (fromCallsignMap) return fromCallsignMap;

    return null;
}

export function airlineLogoCandidates(id, info) {
    const out = airlineCandidates(id, info);
    const add = (value) => {
        const text = String(value || '').trim();
        if (!text) return;
        const upper = text.toUpperCase();
        if (!out.includes(upper)) out.push(upper);
        const key = airlineKey(text);
        if (key && !out.includes(key)) out.push(key);
    };
    const identity = airlineIdentityFor(id, info);
    if (identity) {
        add(identity.icao);
        add(identity.iata);
        add(identity.callsign);
        add(identity.name);
        for (const alias of identity.aliases || []) add(alias);
    }
    return out;
}

export function getAirlineLogoUrl(id, info) {
    if (!id) return null;
    const candidates = airlineLogoCandidates(id, info);
    for (const candidate of candidates) {
        if (ctx.airlineLogoMap.has(candidate)) return sameOriginLogoUrl(ctx.airlineLogoMap.get(candidate)) || null;
    }
    for (const candidate of candidates) {
        const key = airlineKey(candidate);
        for (const [logoKey, url] of ctx.airlineLogoMap) {
            if (airlineKey(logoKey) === key) return sameOriginLogoUrl(url) || null;
        }
    }
    return null;
}

export function aircraftPointInMyAirspace(ac) {
    const pos = ac && ac.position;
    if (!pos) return false;
    const x = Number(pos.x) / 100;
    const y = Number(pos.y) / 100;
    return isTrafficPointInMyArea(x, y);
}

export function stripAirportLabel(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function filedAirportCode(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const upper = text.toUpperCase();
    if (airportInfo[upper]) return upper;
    if (!ctx.filedAirportIndex) {
        ctx.filedAirportIndex = new Map();
        for (const code of Object.keys(airportInfo)) {
            const info = airportInfo[code];
            for (const label of [info && info.fullName, info && info.name]) {
                const key = String(label || '').trim().toUpperCase();
                if (key && !ctx.filedAirportIndex.has(key)) ctx.filedAirportIndex.set(key, code);
                const stripped = stripAirportLabel(label);
                if (stripped && !ctx.filedAirportIndex.has(stripped)) ctx.filedAirportIndex.set(stripped, code);
            }
        }
    }
    return ctx.filedAirportIndex.get(upper) || ctx.filedAirportIndex.get(stripAirportLabel(text)) || '';
}

export function renderArrivalBriefing(id) {
    const briefing = getArrivalBriefing(id);
    if (!briefing) return '';
    const occupiedClass = briefing.occupied ? ' is-occupied' : '';
    // A full runway makes the alternatives row blink even when the only honest
    // alternative is "None": silence would hide the one line the controller
    // must see before clearing the approach.
    const blinkClass = briefing.occupied ? ' is-blink' : '';
    const goAround = briefing.goAround
        ? `<div class="briefing-warn">GO AROUND ADVISED - ${atcText(briefing.goAround)}</div>`
        : '';
    const occupied = briefing.occupied
        ? `<div class="briefing-warn">${atcText(briefing.occupiedText)}</div>`
        : '';
    // Runway traffic: who else is on this field's arrival runways and how the
    // selected flight sits in that sequence. Compact by default (three rows),
    // with the rest available on hover rather than turning the panel into a
    // second flight board.
    const trafficRows = (briefing.traffic || []).filter(row => row.isSelected || row.rwy === briefing.runway);
    const trafficHtml = trafficRows.slice(0, 3).map(row => `
        <div class="briefing-traffic-row${row.isSelected ? ' is-self' : ''}${row.conflict ? ' is-conflict' : ''}"${trafficRows.length > 3 && trafficRows.indexOf(row) === 2 ? ` title="${atcText(trafficRows.slice(3).map(r => `${r.callsign} RWY ${r.rwy || '?'} #${r.seq || '?'}`).join(' · '))}"` : ''}>
            <span>${atcText(row.callsign)}${row.isSelected ? ' (this flight)' : ''}</span>
            <span>${row.rwy ? 'RWY ' + atcText(row.rwy) : 'RWY ?'}${row.seq ? ` · #${row.seq}/${row.total || '?'}` : ''}</span>
            <span>${row.distNm != null ? row.distNm.toFixed(1) + ' NM' : '—'}${row.spacingNm != null ? ` · ${row.spacingNm.toFixed(1)} NM gap` : ''}</span>
        </div>`).join('');
    const trafficOverflow = trafficRows.length > 3
        ? `<div class="briefing-note">+${trafficRows.length - 3} more on this runway - hover the last row.</div>`
        : '';
    const sequence = briefing.sequenceText
        ? `<div class="briefing-row briefing-sequence${briefing.sequence && briefing.sequence.conflict ? ' is-conflict' : ''}">
                <span class="briefing-label">RUNWAY SEQUENCE</span>
                <span>${atcText(briefing.sequenceText)}</span>
            </div>`
        : '';
    const checks = (briefing.runwayChecks || []).length
        ? `<details class="briefing-check">
                <summary>QUICK RWY CHECK</summary>
                ${briefing.windText ? `<div class="briefing-wind">${atcText(briefing.windText)}</div>` : ''}
                ${briefing.runwayChecks.map(row => `
                    <div class="briefing-check-row${row.selected ? ' is-selected' : ''}">
                        <span class="briefing-check-rwy">${row.selected ? '●' : '○'} RWY ${atcText(row.rwy)}</span>
                        <span>${row.headwindKt != null
                            ? (row.headwindKt >= 0 ? `${row.headwindKt} kt head` : `${Math.abs(row.headwindKt)} kt tail`)
                            : 'wind n/a'}${row.crosswindKt != null ? ` / ${row.crosswindKt} kt cross` : ''}</span>
                        <span>${row.farSide ? 'far side' : 'direct join'}${row.loadN ? ` · ${row.loadN} in trail` : ''}</span>
                    </div>`).join('')}
            </details>`
        : '';
    return `
        <div class="briefing-card">
            <div class="briefing-head">
                <span>ARRIVAL BRIEFING</span>
                <span class="briefing-icao">${atcText(briefing.icao)}</span>
            </div>
            <div class="briefing-row">
                <span class="briefing-label">ESTIMATED RUNWAY</span>
                <span class="briefing-runway${occupiedClass}">${briefing.runway ? `RWY ${atcText(briefing.runway)}` : 'UNKNOWN'}</span>
            </div>
            <div class="briefing-row">
                <span class="briefing-label">ALTERNATIVE RUNWAYS</span>
                <span class="briefing-alt${blinkClass}">${atcText(briefing.alternatesText)}</span>
            </div>
            ${sequence}
            <div class="briefing-row">
                <span class="briefing-label">TRAFFIC EST.</span>
                <span class="briefing-traffic"><b>${briefing.arrivals}</b> Arrivals · <b>${briefing.departures}</b> Departures</span>
            </div>
            ${trafficHtml ? `<div class="briefing-traffic-list">${trafficHtml}</div>${trafficOverflow}` : ''}
            ${checks}
            ${briefing.estimated ? '<div class="briefing-note">Estimated from published ATIS, wind and live traffic.</div>' : ''}
            ${occupied}
            ${goAround}
        </div>`;
}

export function renderAircraftPhoto(photoBox, result) {
    // Only a real http(s) or same-origin relative image URL is accepted; a
    // javascript:/data: value can never become markup here.
    const rawSrc = result && result.src ? String(result.src).trim() : '';
    const safeSrc = safePhotoSrc(rawSrc);
    const typeLabel = photoPlaceholderText(photoBox.dataset.photoType || '');
    if (!result || !safeSrc) {
        renderAircraftSilhouette(photoBox, typeLabel);
        return;
    }
    const altText = atcText(result.title || result.altFallback || 'Aircraft reference photo');
    let creditHtml = '';
    const safePage = typeof result.page === 'string' && /^https:\/\/en\.wikipedia\.org\//i.test(result.page) ? result.page : '';
    if (safePage) {
        // Wikipedia result: always has a title and a page to link credit to.
        creditHtml = `<a class="aircraft-photo-credit" href="${atcText(safePage)}" target="_blank" rel="noopener noreferrer">${altText} &middot; reference photo via Wikipedia</a>`;
    } else if (result.title) {
        // Manual override with creditText filled in, but no page to link -
        // plain text, not a link.
        creditHtml = `<span class="aircraft-photo-credit">${atcText(result.title)}</span>`;
    }
    // Pending: a clean type placeholder is visible at once (never an empty
    // 132 px box and never a blank gap). Both listeners bind in the same tick
    // as innerHTML, BEFORE the request can settle. A real decode swaps the
    // placeholder for the photo (has-photo); a failure swaps in the silhouette.
    photoBox.classList.remove('show', 'is-placeholder', 'has-photo');
    const frameToken = nextPhotoToken(photoBox.dataset.photoToken || 0);
    photoBox.dataset.photoToken = String(frameToken);
    photoBox.innerHTML = `<div class="aircraft-photo-pending" aria-hidden="true"><span class="apf-type">${atcText(typeLabel)}</span><span class="apf-note">LOADING PHOTO</span></div>`
        + `<img src="${atcText(safeSrc)}" alt="${altText}" referrerpolicy="no-referrer" decoding="async">${creditHtml}`;
    photoBox.classList.add('show');
    const photoImg = photoBox.querySelector('img');
    if (!photoImg) { renderAircraftSilhouette(photoBox, typeLabel); return; }
    // A slow photo for aircraft A must never paint into aircraft B's frame:
    // the callback fires only while its own <img> is still mounted AND the
    // frame token is still the one this request started with.
    const isCurrentRequest = () => photoBox.querySelector('img') === photoImg
        && photoRequestIsCurrent(photoBox.dataset.photoToken, frameToken);
    const ready = () => {
        if (isCurrentRequest()) photoBox.classList.add('has-photo');
    };
    const fail = () => {
        if (isCurrentRequest()) renderAircraftSilhouette(photoBox, typeLabel);
    };
    photoImg.addEventListener('load', ready, { once: true });
    photoImg.addEventListener('error', fail, { once: true });
    const outcome = photoLoadOutcome({ complete: photoImg.complete, naturalWidth: photoImg.naturalWidth });
    if (outcome === 'ready') ready();
    else if (outcome === 'failed') fail();
}

export function aircraftPhotoFamilyCandidates(typeCode) {
    const code = String(typeCode || '').trim().toUpperCase();
    if (!code) return [];
    const family = Object.keys(ctx.AIRCRAFT_PHOTO_FAMILIES).find(prefix => code.startsWith(prefix));
    if (!family) return [];
    return ctx.AIRCRAFT_PHOTO_FAMILIES[family]
        .filter(candidate => candidate !== code && AircraftWikiMap[candidate]);
}

export function renderAircraftSilhouette(photoBox, typeCode) {
    if (!photoBox) return;
    const label = photoPlaceholderText(typeCode);
    // Invalidate any pending photo request for this frame.
    photoBox.dataset.photoToken = String(nextPhotoToken(photoBox.dataset.photoToken || 0));
    photoBox.classList.remove('has-photo');
    photoBox.classList.add('is-placeholder');
    photoBox.innerHTML = `<div class="aircraft-photo-fallback" role="img" aria-label="${atcText(label)} reference photo not available">
        <svg class="apf-icon" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
            <g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
                <path d="M60 12c3 0 5 4 5 10v20l34 20v7l-34-9v19l10 8v5l-15-4-15 4v-5l10-8V80L21 89v-7l34-20V22c0-6 2-10 5-10z"/>
                <path d="M55 22h10M48 70h24"/>
            </g>
        </svg>
        <span class="apf-type">${atcText(label)}</span>
        <span class="apf-note">NO REFERENCE PHOTO</span>
    </div>`;
    photoBox.classList.add('show');
}

export async function loadAircraftReferencePhoto(id, typeCode, info) {
    const photoBox = document.getElementById('aircraft-photo-container');
    if (!photoBox) return;
    // Remember the ICAO type for the placeholder tile (also used on error).
    photoBox.dataset.photoType = typeCode || '';

    // ATASOFT v6.1.6: an admin-entered image wins over every automatic source.
    // It is matched by airline (ICAO/IATA/callsign/name) and, when given, by
    // aircraft model; otherwise the type photo / Wikipedia fallback below is
    // used exactly as before.
    const adminImage = findAdminAircraftImage(id, info, typeCode);
    if (adminImage) {
        renderAircraftPhoto(photoBox, {
            src: adminImage.url,
            page: null,
            title: adminImage.credit || null,
            altFallback: `${adminImage.airline}${adminImage.model ? ' ' + adminImage.model : ''}`,
        });
        return;
    }

    // Manual override wins outright when filled in - no fetch, no cache, no
    // "is this still the selected aircraft" race to worry about.
    const override = typeCode ? AircraftPhotoOverrides[typeCode] : null;
    if (override && override.src) {
        renderAircraftPhoto(photoBox, {
            src: override.src,
            page: null,
            // Empty creditText means no credit line at all (see this file's
            // own header comment) - but the <img alt> should still say
            // something useful, so that one keeps a fallback.
            title: override.creditText || null,
            altFallback: (AircraftWikiMap[typeCode] || typeCode || 'Aircraft').replace(/_/g, ' '),
        });
        return;
    }

    const exactTitle = typeCode ? AircraftWikiMap[typeCode] : null;
    const familyCode = (!exactTitle && typeCode) ? (aircraftPhotoFamilyCandidates(typeCode)[0] || null) : null;
    const wikiTitle = exactTitle || (familyCode ? AircraftWikiMap[familyCode] : null);
    if (!wikiTitle) {
        renderAircraftSilhouette(photoBox, typeCode);
        return;
    }

    if (ctx.aircraftPhotoCache.has(wikiTitle)) {
        const cached = ctx.aircraftPhotoCache.get(wikiTitle);
        if (cached) renderAircraftPhoto(photoBox, cached);
        else renderAircraftSilhouette(photoBox, typeCode);
        return;
    }

    // Show the local drawing immediately; it is replaced by the photo when
    // the article returns a usable image.
    renderAircraftSilhouette(photoBox, typeCode);
    const myToken = ++ctx.aircraftPhotoRequestToken;

    let result = null;
    try {
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
        if (res.ok) {
            const data = await res.json();
            const src = (data.thumbnail && data.thumbnail.source) || (data.originalimage && data.originalimage.source) || null;
            if (src) {
                const page = (data.content_urls && data.content_urls.desktop && data.content_urls.desktop.page)
                    || `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle)}`;
                result = { src, page, title: data.title || wikiTitle.replace(/_/g, ' ') };
            }
        }
    } catch (e) {
        // offline, blocked, renamed article, etc. - result stays null.
    }

    ctx.aircraftPhotoCache.set(wikiTitle, result);
    // The panel may have moved on to a different aircraft (or another request
    // for the same type may already be in flight) while this was pending -
    // never paint a stale photo over whatever is selected now.
    if (myToken === ctx.aircraftPhotoRequestToken && ctx.curentAircraftId === id) {
        if (result) renderAircraftPhoto(photoBox, result);
        else renderAircraftSilhouette(photoBox, typeCode);
    }
}

export function updateOverlay(id, info) {
    const callsignParts = String(id).split("-");
    const carrier = callsignParts[0];
    // Feed ids may be "QFA-123" or "QFA123"; never build "QFAundefined".
    const number = callsignParts[1] || (String(id).match(/^[A-Za-z]+(.*)$/) || [])[1] || '';

    // ATASOFT: Centre Mode - generate this aircraft's temporary route the
    // first time it's selected while Centre Mode is on (spec: routes are
    // created when the Centre clicks an aircraft, not automatically for
    // everyone). Re-selecting an aircraft that already has a route does
    // nothing here - evaluateCentreMode() keeps it updated every cycle.
    if (isCentreModeEnabled() && isCentreAutoRouteEnabled() && info.position && !getCentreRoute(id)) {
        requestCentreRoute(id);
    }

    const icon = info.isOnGround || info.isTaxiing ? ctx.onGroundSVG : ctx.inFlightSVG;
    // ATASOFT: flight-plan matching needs 24data's own WebSocket feed (not
    // available from this PHP backend - see DEPLOYMENT.md), so departure/
    // arrival is usually unknown. Instead of leaving a dead-end "N/A", let
    // an ATC/pilot manually tag the airports themselves; kept client-side
    // only (per browser tab), cleared once the aircraft leaves the feed.
    const manualPlan = ctx.manualFlightPlanOverrides[id];
    const effectiveDeparting = info.flightPlan ? info.flightPlan.departing : (manualPlan && manualPlan.departing);
    const effectiveArriving = info.flightPlan ? info.flightPlan.arriving : (manualPlan && manualPlan.arriving);
    const posX = info.position ? info.position.x / 100 : null;
    const posY = info.position ? info.position.y / 100 : null;

    if (info.flightPlan != null) {
        const fp = info.flightPlan;
        const etaText = posX !== null ? computeEtaText(posX, posY, fp.arriving, info.speed) : null;
        ctx.infoOverlay.querySelector('#route-container').innerHTML = `
            <div id="departure" class="route">
                ${atcText(fp.departing || '----')}
                <span class="airport-name">${atcText(airportNameOf(fp.departing))}</span>
            </div>
            <div id="plane-icon-container"></div>
            <div id="arrival" class="route">
                ${atcText(fp.arriving || '----')}
                <span class="airport-name">${atcText(airportNameOf(fp.arriving))}</span>
            </div>`;

        // ATASOFT: this card used to repeat the callsign already shown in the
        // header and then the whole plan again in the "FLIGHT PLAN" card at
        // the bottom of the panel. One plan, once: cruise and rules as the two
        // values a controller scans for, then the filed route. The header now
        // carries the filed callsign itself (plus the ICAO code - see
        // #callsign-bar below), so a "FILED C/S" row here would print the same
        // text twice; only who filed it (fp.robloxName) is its own thing.
        const filedPilot = fpField(fp.robloxName);
        ctx.infoOverlay.querySelector('#flight-plan').innerHTML = `
            <div id="fp-info" class="fp-summary">
                <div class="fp-summary-head">
                    <span class="fp-summary-title">${fp.published ? 'PUBLISHED FLIGHT PLAN' : 'FILED FLIGHT PLAN'}</span>
                    <span class="fp-badge-row">
                        ${fp.published ? '<span class="fp-badge fp-badge-pub" title="Published by a controller">PUBLISHED</span>' : ''}
                        <span class="fp-badge">${atcText(fpField(fp.flightrules))}</span>
                        <span class="fp-badge fp-badge-fl">${atcText(fpField(fp.flightlevel))}</span>
                    </span>
                </div>
                <div class="fp-route-row">
                    <span class="fp-route-label">ROUTE</span>
                    <span class="fp-route-val">${atcText(fpField(fp.route))}</span>
                </div>
                ${(() => {
                    // ATASOFT: the waypoint this flight is actually flying to -
                    // the same cursor the scope line uses, so the panel and the
                    // picture name the same fix. Nothing when there is no filed
                    // fix ahead (on the ground, no plan, all fixes flown).
                    try {
                        const next = ctx.routePreview.nextFor(id, ctx.aircraftData, routePreviewDeps());
                        if (!next || !next.nextFix) return '';
                        const nm = Number.isFinite(next.nextNm) ? ` · ${next.nextNm.toFixed(1)} NM` : '';
                        return `<div class="fp-route-row"><span class="fp-route-label">NEXT</span><span class="fp-route-val">${atcText(next.nextFix)}${atcText(nm)}</span></div>`;
                    } catch (_) { return ''; }
                })()}
                <div class="fp-meta-row">
                    <span>Status <b>${atcText(info.flightStatus || '—')}</b></span>
                    ${fpField(fp.climb) !== 'NONE' ? `<span>Climb <b>${atcText(fpField(fp.climb))}</b></span>` : ''}
                    ${fp.published && fp.publishedBy ? `<span>By <b>${atcText(fp.publishedBy)}</b></span>` : ''}
                    ${etaText ? `<span>ETA <b>${atcText(etaText)}</b></span>` : ''}
                    ${fp.filedAt ? `<span>Filed <b>${new Date(fp.filedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}z</b></span>` : ''}
                    ${filedPilot !== 'NONE' ? `<span>Pilot <b>${atcText(filedPilot)}</b></span>` : ''}
                </div>
            </div>
        `;
    } else {
        const routeBox = (role, icao) => {
            if (icao && airportInfo[icao]) {
                return `<div id="${role}" class="route route-manual" data-role="${role}" title="Click to change">
                    ${atcText(icao)}<span class="airport-name">${atcText(airportInfo[icao].name)} *</span>
                </div>`;
            }
            // ATASOFT: an unset departure/arrival shows the same four-dash
            // placeholder the FLIGHT PLAN card uses for a missing airport
            // ("----"), not "N/A" - which reads like a broken value rather
            // than "nothing filed yet, click to set it".
            return `<div id="${role}" class="route route-manual route-unset" data-role="${role}" title="Click to select airport">
                ----<span class="airport-name">Click to set</span>
            </div>`;
        };

        ctx.infoOverlay.querySelector('#route-container').innerHTML =
            routeBox('departure', effectiveDeparting) +
            `<div id="plane-icon-container"></div>` +
            routeBox('arrival', effectiveArriving);

        // ATASOFT: no callsign block here - the header already carries it.
        // The manual DEP/ARR boxes above are the only thing this flight can
        // be given, so the card says exactly that, once.
        ctx.infoOverlay.querySelector('#flight-plan').innerHTML = `
            <div id="fp-info" class="fp-no-plan">
                <span class="fp-no-plan-title">NO FILED FLIGHT PLAN</span>
                <span>Click the DEP / ARR boxes above to tag this flight.</span>
            </div>
        `;

        ctx.infoOverlay.querySelectorAll('.route-manual').forEach(box => {
            box.addEventListener('click', () => openAirportPicker(id, box));
        });
    }

    // ATASOFT: route-completion bar - works the same whether the route came
    // from a filed plan or the manual DEP/ARR tag, since both end up in
    // effectiveDeparting/effectiveArriving above. Empty string from the
    // builder (unknown airport, or too close to mean anything) collapses
    // the box via the .show class never being added.
    const progressBox = ctx.infoOverlay.querySelector('#route-progress-container');
    if (progressBox) {
        const progressHtml = buildRouteProgressHTML(posX, posY, effectiveDeparting, effectiveArriving, info.speed);
        progressBox.innerHTML = progressHtml;
        progressBox.classList.toggle('show', progressHtml !== '');
    }

    // ATASOFT: the header used to LEAD with the constructed ICAO callsign
    // ("AAL1781") - a code neither the pilot nor the FPL uses. It now leads
    // with the callsign from the FILED FLIGHT PLAN ("Delta-39W", "Cathay
    // 7046"), i.e. what the pilot actually filed and what ATC says on the
    // radio; with no plan on file it falls back to the feed's own callsign
    // ("American-175"), the text on the radar tag. The ICAO code stays as one
    // small line underneath, so a handoff or a strip still has it.
    const resolvedIcao = getAirlineIcao(id, info) || ctx.callsignMap.get(carrier) || '';
    const icaoCode = resolvedIcao || carrier;
    const callsignDisplay = icaoCode + number;
    const airlineName = ctx.airlineMap.get(carrier) || ctx.callsignMap.get(carrier) || '';
    const filedCallsignHeader = info.flightPlan && typeof info.flightPlan.callsign === 'string'
        ? info.flightPlan.callsign.trim()
        : '';
    const normalCallsign = filedCallsignHeader || id;
    // Only promise an ICAO callsign when one was actually resolved. For a GA /
    // private callsign with no airline match the code above falls back to the
    // carrier text, which would print the nonsense "ICAO Striker2863" - a
    // made-up code is worse than no line at all.
    const showIcaoLine = /^[A-Z]{3}$/.test(String(resolvedIcao).toUpperCase())
        && callsignDisplay.toUpperCase() !== normalCallsign.toUpperCase();
    ctx.infoOverlay.querySelector('#callsign-bar').innerHTML =
        `<span class="callsign-code">${atcText(normalCallsign)}</span>` +
        (showIcaoLine ? `<span class="callsign-icao">ICAO ${atcText(callsignDisplay)}</span>` : '') +
        (airlineName ? `<span class="callsign-airline-name">${atcText(airlineName)}</span>` : '');
    ctx.infoOverlay.querySelector('#player-name').innerHTML = atcText(info.playerName || '');
    // ATASOFT: some feed types are not in AcftTypeMap (the player's own custom
    // model name can arrive verbatim). Fall back to what the feed says instead
    // of printing "undefined" beside the callsign.
    const resolvedTypeCode = ctx.acftTypeMap.get(info.aircraftType);
    ctx.infoOverlay.querySelector('#aircraft-tag').innerHTML = atcText(resolvedTypeCode || info.aircraftType || '—');
    let fplButton = ctx.infoOverlay.querySelector('#panel-fpl-button');
    if (!fplButton) {
        fplButton = document.createElement('button');
        fplButton.type = 'button';
        fplButton.id = 'panel-fpl-button';
        fplButton.className = 'panel-fpl-btn';
        fplButton.innerHTML = '<span class="panel-fpl-kicker">FLIGHT PLAN</span><strong class="panel-fpl-label">EDIT FPL</strong>';
        const photo = ctx.infoOverlay.querySelector('#aircraft-photo-container');
        if (photo && photo.parentNode) photo.parentNode.insertBefore(fplButton, photo);
        else ctx.infoOverlay.appendChild(fplButton);
    }
    fplButton.dataset.fplId = id;
    fplButton.setAttribute('aria-label', `Edit flight plan for ${callsignDisplay || id}`);
    loadAircraftReferencePhoto(id, resolvedTypeCode, info);
    // ATASOFT: shared FL / squawk card for this flight (see flightBoard.js).
    renderFlightOpsCard(id, info, callsignDisplay);

    // ATASOFT: airline logo next to the callsign/aircraft-type header, if
    // one has been configured for this airline via /admin.php.
    // Uses getAirlineLogoUrl(id, info) — multi-source ICAO resolver.
    // The logo tile is ALWAYS present: a real logo when one exists and loads,
    // otherwise a clean three-letter monogram. It never collapses the header
    // grid into a misaligned column.
    const logoUrl = getAirlineLogoUrl(id, info);
    let logoBox = ctx.infoOverlay.querySelector('#airline-logo-box');
    if (!logoBox) {
        logoBox = document.createElement('div');
        logoBox.id = 'airline-logo-box';
        ctx.infoOverlay.querySelector('#callsign-container').prepend(logoBox);
    }
    logoBox.style.display = '';
    logoBox.classList.remove('is-missing');
    logoBox.innerHTML = '';
    const monogram = atcText(String(resolvedIcao || callsignDisplay || carrier || 'ATC').slice(0, 3).toUpperCase());
    const showMonogram = () => {
        logoBox.classList.add('is-missing');
        logoBox.innerHTML = `<span class="airline-logo-mono" aria-hidden="true">${monogram}</span>`;
    };
    if (logoUrl) {
        const logoEl = document.createElement('img');
        logoEl.id = 'airline-logo';
        logoEl.setAttribute('referrerpolicy', 'no-referrer');
        logoEl.alt = ctx.airlineMap.get(carrier) || carrier || 'Airline logo';
        logoEl.addEventListener('error', showMonogram, { once: true });
        logoEl.src = logoUrl;
        logoBox.appendChild(logoEl);
    } else {
        showMonogram();
    }
    renderAircraftTelemetry(id, info);

    // ATASOFT: the panel used to print the airline name and aircraft type a
    // second time here (both are already in the header), then scatter altitude,
    // heading and speed through a sentence-like row. They are now one compact
    // instrument grid, in the data face and large enough to read at a glance.
    // Winds come from the SAME resolver as the top-bar field wind, so the panel
    // can no longer disagree with the main readout; if no reading near the
    // selected field exists, the aircraft's own reported wind is labelled as
    // such instead of being presented as the field wind.
    const fieldWind = getAirportWind(ctx.airportSelector ? ctx.airportSelector.value : null);
    const fieldWindText = fieldWind
        ? `${String(fieldWind.dir).padStart(3, '0')}°/${String(fieldWind.spd).padStart(2, '0')}kt`
        : '';
    const acftWindText = info.wind ? String(info.wind) : '';
    const windText = fieldWindText || acftWindText || '—';
    const windLabel = fieldWindText ? 'WIND · FIELD' : (acftWindText ? 'WIND · ACFT' : 'WIND');
    const altitudeText = (info.altitude === null || info.altitude === undefined) ? '—' : `${info.altitude}`;
    const headingText = (info.heading === null || info.heading === undefined) ? '—' : String(info.heading).padStart(3, '0');
    const speedText = (info.speed === null || info.speed === undefined) ? '—' : `${Math.round(info.speed)}`;
    // ATASOFT: speed and groundSpeed are two separate fields the feed actually
    // sends (data.php passes both through untouched - see docs.php). A redesign
    // pass had collapsed them into one cell still labelled "GS" while quietly
    // binding it to `speed`, which is wrong whenever the two differ (wind).
    // Keep both, correctly labelled, instead of guessing they're the same number.
    const groundSpeedText = (info.groundSpeed === null || info.groundSpeed === undefined) ? '—' : `${Math.round(info.groundSpeed)}`;
    const fpmNumber = Number(info.fpm);
    const fpmText = Number.isFinite(fpmNumber) && info.fpm !== null && info.fpm !== undefined
        ? `${fpmNumber > 0 ? '+' : ''}${fpmNumber}` : '—';
    const fpmClass = fpmNumber > 0 ? 'is-up' : (fpmNumber < 0 ? 'is-down' : '');

    ctx.infoOverlay.querySelector("#detailed-info").innerHTML = `
                <div class="ac-data-grid">
                    <div class="ac-data-cell">
                        <span class="ac-data-label">ALT</span>
                        <span class="ac-data-value">${altitudeText}<small>ft</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">HDG</span>
                        <span class="ac-data-value">${headingText}<small>°</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">SPD</span>
                        <span class="ac-data-value">${speedText}<small>kt</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">GS</span>
                        <span class="ac-data-value">${groundSpeedText}<small>kt</small></span>
                    </div>
                    <div class="ac-data-cell">
                        <span class="ac-data-label">V/S</span>
                        <span class="ac-data-value ${fpmClass}">${fpmText}<small>fpm</small></span>
                    </div>
                    <div class="ac-data-cell ac-data-cell-wide">
                        <span class="ac-data-label">${windLabel}</span>
                        <span class="ac-data-value">${windText}</span>
                    </div>
                </div>
                ${buildAltitudeHistoryHTML(id)}
    `;
    ctx.infoOverlay.querySelector('#plane-icon-container').innerHTML = icon;

    // ATASOFT: scratchpad - sync the (stable, never-recreated) input's value
    // to this aircraft's saved note, but never while the controller is
    // actively typing in it. See setupScratchpad() for the write side.
    const scratchInput = document.getElementById('scratchpad-input');
    if (scratchInput && document.activeElement !== scratchInput) {
        scratchInput.dataset.forId = id;
        scratchInput.value = ctx.scratchpadNotes.get(id) || '';
    }

    // ATASOFT: Centre Mode route block - appended after the flight-plan
    // panel, only present when Centre Mode is on and this aircraft has an
    // active generated route (see centre.js).
    let centreBlock = document.getElementById('centre-route-container');
    if (!centreBlock) {
        centreBlock = document.createElement('div');
        centreBlock.id = 'centre-route-container';
        const fpBlock = document.getElementById('scratchpad-container');
        if (fpBlock && fpBlock.parentNode) fpBlock.parentNode.insertBefore(centreBlock, fpBlock.nextSibling);
    }
    centreBlock.innerHTML = getCentreRoutePanelHtml(id);

    // ATASOFT: arrival briefing - runway, alternatives, traffic counts.
    let briefingBlock = document.getElementById('arrival-briefing');
    if (!briefingBlock) {
        briefingBlock = document.createElement('div');
        briefingBlock.id = 'arrival-briefing';
        const scratch = document.getElementById('scratchpad-container');
        if (scratch && scratch.parentNode) scratch.parentNode.insertBefore(briefingBlock, scratch);
    }
    briefingBlock.innerHTML = renderArrivalBriefing(id);

    // C13: taxi clearance phrase from the ground chart for the selected
    // aircraft, with its own COPY button. Hidden for airborne traffic.
    try {
        const taxiStation = ctx.airportSelector ? String(ctx.airportSelector.value || '').toUpperCase() : '';
        renderTaxiClearancePanel(id, info, {
            callsign: callsignDisplay || id,
            airport: taxiStation,
            runways: (airportInfo[taxiStation] && airportInfo[taxiStation].runways) || [],
        });
    } catch (err) {
        console.error('[ATASOFT] taxi clearance render:', err);
    }

    // ATASOFT: the ATC Sentence Helper, appended last so nothing the panel
    // already draws moves or shrinks. It renders nothing while its setting is
    // off, and its own render is cached against the panel's values, so the
    // once-per-second refresh of this busy panel is not rebuilding it.
    try {
        (ctx.sentenceHelper || initSentenceHelper()).render(id, info);
    } catch (err) {
        console.error('[ATASOFT] sentence helper render:', err);
    }

    // ATASOFT: the separate "FLIGHT PLAN" card at the bottom of this panel was
    // a second printout of the same plan (same DEP/ARR, same route, same FL) -
    // the reported "flight plan written out twice". Everything it carried now
    // lives once, in #flight-plan above; this container is kept only so older
    // markup/tests can still find it, and is always empty.
    const extraContainer = ctx.infoOverlay.querySelector('#fpl-extra-container');
    if (extraContainer) extraContainer.innerHTML = '';
}

export function openAirportPicker(id, box) {
    if (box.querySelector('select')) return; // already open

    const role = box.dataset.role; // 'departure' | 'arrival'
    const overrideKey = role === 'departure' ? 'departing' : 'arriving';
    const current = (ctx.manualFlightPlanOverrides[id] && ctx.manualFlightPlanOverrides[id][overrideKey]) || '';

    const icaos = Object.keys(airportInfo).sort();
    const options = ['<option value="">— Select —</option>']
        .concat(icaos.map(code => `<option value="${code}" ${code === current ? 'selected' : ''}>${code} · ${airportInfo[code].name}</option>`))
        .join('');

    box.innerHTML = `<select class="apt-pick">${options}</select>`;
    const select = box.querySelector('select');
    select.addEventListener('click', e => e.stopPropagation());
    select.addEventListener('change', () => {
        if (!ctx.manualFlightPlanOverrides[id]) ctx.manualFlightPlanOverrides[id] = {};
        if (select.value) {
            ctx.manualFlightPlanOverrides[id][overrideKey] = select.value;
        } else {
            delete ctx.manualFlightPlanOverrides[id][overrideKey];
        }
        if (ctx.aircraftData[id]) updateOverlay(id, ctx.aircraftData[id]);
    });
    select.focus();
}

export function updateAirportSelector() {
    activateStation(ctx.airportSelector.value);
    loadAirportData(ctx.airportSelector);
    ctx.groundAircraftElements = {};
    document.querySelectorAll('#ground-container').forEach(cont => {
        loadGroundDisplay(cont.parentElement);
    });
    document.querySelectorAll('#chart-container').forEach(cont => {
        addAirportChart(cont.parentElement);
        ctx.previousChartTransform = null;
    });
    document.querySelector('#departures-table tbody').innerHTML = '';
    ctx.departuresElements = {};
    ctx.departuresTimestamps = {};
    updateDepartures(ctx.aircraftData);
    // ATASOFT: the arrivals board is station-driven too (it holds rows for the
    // airports in currentStations), so it has to be cleared here as well -
    // otherwise the previous airport's arrival rows linger until the next
    // data cycle, looking like they belong to the airport just selected.
    document.querySelector('#arrivals-table tbody').innerHTML = '';
    ctx.arrivalsElements = {};
    ctx.arrivalsTimestamps = {};
    updateArrivals(ctx.aircraftData);
    applyFlightBoardToTables();
    loadRunwayOptions();
    MultiselectDropdown();
    generateATIS();
    loadApproachList(ctx.airportSelector.value);
    renderRunwayAidToggles(ctx.airportSelector.value);
    reapplyAtisApproachSelection(ctx.airportSelector.value);
    ctx.currentStations = new Set();
    ctx.currentStations.add(ctx.airportSelector.value);
    // ATASOFT: the DEP/ARR boards are built from currentStations, so fetch the
    // new airport's filed lists immediately instead of leaving the board empty
    // until the normal 10 s refresh window comes round.
    refreshAirportFlights(ctx.currentStations, { force: true });
    loadTopDown();
    refreshAutoSquawkButtons();
    try { window.dispatchEvent(new CustomEvent('atasoft:station', { detail: ctx.airportSelector.value })); } catch (_) {}
}

export function applySuggestedSettings() {
    const setInput = (id, value) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = String(value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const setCheckbox = (id, value) => {
        const el = document.getElementById(id);
        if (!el || el.type !== 'checkbox') return;
        el.checked = !!value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const clickToggle = (id, value) => {
        const el = document.getElementById(id);
        if (!el || el.type !== 'checkbox') return;
        el.checked = !!value;
        // These two old controls listen for click rather than change.
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };

    // Operations / sizes / fixed values from the reference images.
    setCheckbox('centre-mode-toggle', true);
    setCheckbox('centre-debug-toggle', false);
    setCheckbox('fpl-callsign-on-radar-toggle', true);
    setInput('font-size-input', 120);
    setInput('font-size-input-ground', 120);
    setInput('ground-nm-input', 5);
    setInput('fix-font-size', 104);
    setInput('fix-size', 90);
    setInput('fix-color-mode', 'type');
    clickToggle('fix-button', true);
    setCheckbox('fix-labels-toggle', true);
    setCheckbox('fix-type-labels-toggle', false);
    setCheckbox('bounds-check', true);
    clickToggle('min-tool', true);

    // Radar aids.
    setCheckbox('speed-vector-toggle', true);
    setInput('speed-vector-minutes', '1');
    setCheckbox('wind-arrow-toggle', true);
    setInput('trail-mode', 'full');
    setCheckbox('trail-selected-only', false);
    setCheckbox('approach-lines-toggle', true);
    setCheckbox('ils-cones-toggle', true);
    setCheckbox('atis-approach-auto-toggle', true);

    // Alerts / audio / notifications from the reference images. Voice Alerts
    // is the emergency/traffic alert channel in that screenshot (off); the
    // robotic readback master switch below it stays on. Either can be turned
    // back on immediately - Suggested changes controls, it never removes them.
    setCheckbox('voice-alerts-toggle', false);
    setCheckbox('voice-auto-read-toggle', true);
    setCheckbox('scope-toasts-toggle', true);
    setCheckbox('scope-atis-chime', true);
    setCheckbox('scope-airspace-chime', true);
    setInput('scope-airspace-radius', 40);
    setCheckbox('route-preview-toggle', true);
    setInput('scope-position', 'CTR');

    // 9.1.0: Suggested is the preset a new controller flies with. Traffic
    // Advisory is on, and every channel starts at 20% so the first load is
    // quiet enough to think over.
    const notificationValues = {
        atis: { on: true, volume: 20 },
        claim: { on: true, volume: 20 },
        queue: { on: true, volume: 20 },
        online: { on: true, volume: 20 },
        airspace: { on: true, volume: 20 },
        traffic: { on: true, volume: 20 },
        fpl: { on: true, volume: 20 },
        surface: { on: true, volume: 20 },
    };
    for (const [kind, values] of Object.entries(notificationValues)) {
        const row = document.querySelector(`[data-notification="${kind}"]`);
        if (!row) continue;
        const toggle = row.querySelector('[data-notify-toggle]');
        const range = row.querySelector('[data-notify-volume]');
        if (toggle) {
            toggle.checked = values.on;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (range) {
            range.value = String(values.volume);
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    // Display theme: suggested is the gold-transparent console (gold accent,
    // gold script face, clear panels). Advanced overrides stay available and
    // are re-applied the next time the controller changes one.
    const modeSelect = document.getElementById('radar-mode-select');
    if (modeSelect) {
        modeSelect.value = DEFAULT_RADAR_MODE;
        modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
        setRadarMode(DEFAULT_RADAR_MODE);
    }
}

export function initSuggestedSettingsButton() {
    const button = document.getElementById('settings-suggested');
    if (!button) return;
    button.addEventListener('click', () => {
        applySuggestedSettings();
        const previous = button.textContent;
        button.textContent = 'APPLIED';
        button.classList.add('is-applied');
        setTimeout(() => {
            button.textContent = previous;
            button.classList.remove('is-applied');
        }, 1600);
    });
}

export function loadTopDown() {
    const stationToggles = document.getElementById('station-toggles');
    stationToggles.innerHTML = '';

    for (const [key, value] of ctx.stationMap) {
        if (value === ctx.airportSelector.value && key != ctx.airportSelector.value) {
            const label = document.createElement('label');
            label.setAttribute('for', `${key}-topdown`);
            label.style.fontSize = '.8em';
            label.style.marginRight = 'auto';
            label.textContent = key;

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `${key}-topdown`;

            checkbox.addEventListener('change', () => {
                if (checkbox.checked) {
                    ctx.currentStations.add(key);
                } else {
                    ctx.currentStations.delete(key);
                }
            });
            const cont = document.createElement('div');
            cont.classList.add('topdown-div')
            cont.append(label);
            cont.append(checkbox);

            stationToggles.append(cont);
        }
    }
}

export function loadRunwayOptions() {
    const dep = document.getElementById('depRwy');
    const arr = document.getElementById('arrRwy');
    dep.innerHTML = '';
    arr.innerHTML = '';
    for (const runway of airportInfo[ctx.airportSelector.value].runways) {
        const opt = document.createElement('option');
        opt.setAttribute('value', runway);
        opt.innerHTML = runway;
        dep.appendChild(opt);
    }
    for (const runway of airportInfo[ctx.airportSelector.value].runways) {
        const opt = document.createElement('option');
        opt.setAttribute('value', runway);
        opt.innerHTML = runway;
        arr.appendChild(opt);
    }
}

export function MultiselectDropdown(options) {
    var config = {
        search: true,
        height: 'auto',
        placeholder: 'select',
        txtSelected: 'selected',
        txtAll: 'All',
        width: '100%',
        ...options
    };
    function newEl(tag, attrs) {
        var e = document.createElement(tag);
        if (attrs !== undefined) Object.keys(attrs).forEach(k => {
            if (k === 'class') { Array.isArray(attrs[k]) ? attrs[k].forEach(o => o !== '' ? e.classList.add(o) : 0) : (attrs[k] !== '' ? e.classList.add(attrs[k]) : 0) }
            else if (k === 'style') {
                Object.keys(attrs[k]).forEach(ks => {
                    e.style[ks] = attrs[k][ks];
                });
            }
            else if (k === 'text') { attrs[k] === '' ? e.innerHTML = '&nbsp;' : e.innerText = attrs[k] }
            else e[k] = attrs[k];
        });
        return e;
    }

    document.querySelectorAll('.multiselect-dropdown').forEach(el => el.remove());

    document.querySelectorAll("select[multiple]").forEach((el, k) => {
        var div = newEl('div', { class: 'multiselect-dropdown', style: { width: config.style?.width, padding: config.style?.padding ?? '' } });
        el.style.display = 'none';
        el.parentNode.insertBefore(div, el.nextSibling);
        var listWrap = newEl('div', { class: 'multiselect-dropdown-list-wrapper' });
        var list = newEl('div', { class: 'multiselect-dropdown-list', style: { height: config.height } });
        var search = newEl('input', { class: ['multiselect-dropdown-search'].concat([config.searchInput?.class ?? 'form-control']), style: { width: '100%', display: el.attributes['multiselect-search']?.value === 'true' ? 'block' : 'none' }, placeholder: 'search' });
        listWrap.appendChild(search);
        div.appendChild(listWrap);
        listWrap.appendChild(list);

        el.loadOptions = () => {
            list.innerHTML = '';

            if (el.attributes['multiselect-select-all']?.value == 'true') {
                var op = newEl('div', { class: 'multiselect-dropdown-all-selector' })
                var ic = newEl('input', { type: 'checkbox' });
                op.appendChild(ic);
                op.appendChild(newEl('label', { text: config.txtAll }));

                op.addEventListener('click', () => {
                    op.classList.toggle('checked');
                    op.querySelector("input").checked = !op.querySelector("input").checked;

                    var ch = op.querySelector("input").checked;
                    list.querySelectorAll("input").forEach(i => i.checked = ch);
                    Array.from(el.options).map(x => x.selected = ch);

                    el.dispatchEvent(new Event('change'));
                });
                ic.addEventListener('click', (ev) => {
                    ic.checked = !ic.checked;
                });

                list.appendChild(op);
            }

            Array.from(el.options).map(o => {
                var op = newEl('div', { class: o.selected ? 'checked' : '', optEl: o })
                var ic = newEl('input', { type: 'checkbox', checked: o.selected });
                op.appendChild(ic);
                op.appendChild(newEl('label', { text: o.text }));

                op.addEventListener('click', () => {
                    op.classList.toggle('checked');
                    op.querySelector("input").checked = !op.querySelector("input").checked;
                    op.optEl.selected = !!!op.optEl.selected;
                    el.dispatchEvent(new Event('change'));
                });
                ic.addEventListener('click', (ev) => {
                    ic.checked = !ic.checked;
                });

                list.appendChild(op);
            });
            div.listEl = listWrap;

            div.refresh = () => {
                div.querySelectorAll('span.optext, span.placeholder').forEach(t => div.removeChild(t));
                var sels = Array.from(el.selectedOptions);
                if (sels.length > (el.attributes['multiselect-max-items']?.value ?? 5)) {
                    div.appendChild(newEl('span', { class: ['optext', 'maxselected'], text: sels.length + ' ' + config.txtSelected }));
                }
                else {
                    sels.map(x => {
                        var c = newEl('span', { class: 'optext', text: x.text });
                        div.appendChild(c);
                    });
                }
                if (0 == el.selectedOptions.length) div.appendChild(newEl('span', { class: 'placeholder', text: el.attributes['placeholder']?.value ?? config.placeholder }));
            };
            div.refresh();
        }
        el.loadOptions();

        search.addEventListener('input', () => {
            list.querySelectorAll("div").forEach(d => {
                var txt = d.querySelector("label").innerText.toUpperCase();
                d.style.display = txt.includes(search.value.toUpperCase()) ? 'block' : 'none';
            });
        });

        div.addEventListener('click', () => {
            div.listEl.style.display = 'block';
            search.focus();
            search.select();
        });

        document.addEventListener('click', function (event) {

            if (!div.contains(event.target) && !event.target.classList.contains('atis-dropdown')) {
                listWrap.style.display = 'none';
                div.refresh();
            }
        });
    });
}

export function generateATIS() {
    const nextLetter = letter => String.fromCharCode((letter.charCodeAt(0) - 65 + 1) % 26 + 65);
    const code = nextLetter(ctx.currentAtisCode);
    const qnh = document.getElementById('qnh').value;
    const charts = document.getElementById('charts').value;
    const depRwys = Array.from(document.getElementById('depRwy').selectedOptions).map(opt => opt.value).join(' ');;
    const arrRwys = Array.from(document.getElementById('arrRwy').selectedOptions).map(opt => opt.value).join(' ');;

    const time = new Date().toISOString().slice(11, 16).replace(':', '') + 'z';

    // ATASOFT: the ATIS wind must be the SELECTED FIELD's wind, not the first
    // aircraft in the feed (which is usually nowhere near this station). Same
    // resolver as the top-bar readout and the aircraft panel.
    const fieldWind = getAirportWind(ctx.airportSelector.value);
    const dir = fieldWind ? String(fieldWind.dir).padStart(3, '0') : '000';
    const speed = fieldWind ? String(fieldWind.spd).padStart(2, '0') : '00';

    const chartsLink = charts == 'Offical' ? `https://github.com/Treelon/ptfs-charts/tree/main/${airportInfo[ctx.airportSelector.value].ChartsLinkPath}` : '';

    const atis =
        `${ctx.airportSelector.value} ATIS INFO ${code} TIME ${time}
DEP RWY ${depRwys} ARR RWY ${arrRwys}
${dir}/${speed} 9999 OVC045 00/06 Q${qnh}
ACKNOWLEDGE RECEIPT OF INFORMATION ${code}
AND ADVISE AFCT TYPE ON FIRST CONTACT WITH ${airportInfo[ctx.airportSelector.value].name.toUpperCase()}
END OF INFORMATION ${code}

Charts Link: ${chartsLink}`;

    const command = `/updateatis airport: ${ctx.airportSelector.value} arr_rwys: ${arrRwys} dep_rwys: ${depRwys} qnh: ${qnh} chart_link: ${chartsLink}`;

    document.getElementById('output').textContent = atis;
    document.getElementById('output').setAttribute('command', command);
}

export function copyATIS() {
    const text = document.getElementById('output').getAttribute('command');
    navigator.clipboard.writeText(text).then(() => {
        document.getElementById('copied-text').innerHTML = 'ATIS command copied';
    });
}

export function getAirportWind(icao) {
    const b = ctx.airportBounds.find(a => a.code === icao);
    if (!b) return null;
    let bestGround = null, bestGroundDist = Infinity;
    let bestAny = null, bestAnyDist = Infinity;
    for (const ac of Object.values(ctx.aircraftData)) {
        if (!ac || !ac.wind || !ac.position) continue;
        const parts = String(ac.wind).split('/');
        if (parts.length < 2) continue;
        const dir = parseInt(parts[0], 10), spd = parseInt(parts[1], 10);
        if (!Number.isFinite(dir) || !Number.isFinite(spd)) continue;
        // Full distance comparison in NM. This used to pick the first aircraft
        // in the feed whenever none was parked on the field - which is exactly
        // why the panel and the top bar could show two different winds. A
        // reading farther than the circuit is no reading for this field.
        const distNm = Math.hypot(ac.position.x / 100 - b.cx, ac.position.y / 100 - b.cy) / ctx.NM_TO_UNITS;
        const onGround = ac.isOnGround === true || ac.isTaxiing === true;
        if (onGround && distNm <= ctx.WIND_GROUND_RADIUS_NM && distNm < bestGroundDist) {
            bestGroundDist = distNm;
            bestGround = { dir, spd };
        }
        if (distNm <= ctx.WIND_ANY_RADIUS_NM && distNm < bestAnyDist) {
            bestAnyDist = distNm;
            bestAny = { dir, spd };
        }
    }
    return bestGround || bestAny || null;
}

export function setWinds() {
    const icao = ctx.airportSelector ? ctx.airportSelector.value : null;
    const wind = icao ? getAirportWind(icao) : null;
    const container = document.getElementById('wind-container');
    if (container) {
        container.innerHTML = wind
            ? `W: ${String(wind.dir).padStart(3, '0')}/${String(wind.spd).padStart(2, '0')}`
            : 'W: No Data';
    }
    drawAirportWindArrow(icao, wind);
}

export function drawAirportWindArrow(icao, wind) {
    const svg = document.getElementById('map-svg');
    if (!svg) return;
    let g = document.getElementById('wind-arrow-layer');
    const b = icao ? ctx.airportBounds.find(a => a.code === icao) : null;

    if (!ctx.windArrowEnabled || !wind || !b) {
        if (g) g.style.display = 'none';
        return;
    }
    if (!g) {
        g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('id', 'wind-arrow-layer');
        g.setAttribute('pointer-events', 'none');
        const NS = 'http://www.w3.org/2000/svg';
        const line = document.createElementNS(NS, 'line');
        line.setAttribute('class', 'wind-arrow-shaft');
        line.setAttribute('stroke', '#7fd8ff');
        line.setAttribute('stroke-width', 1.4);
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        line.setAttribute('marker-end', 'url(#wind-arrow-head)');
        g.appendChild(line);
        const text = document.createElementNS(NS, 'text');
        text.setAttribute('class', 'wind-arrow-label');
        text.setAttribute('fill', '#7fd8ff');
        text.setAttribute('text-anchor', 'middle');
        g.appendChild(text);

        // Arrowhead marker (defined once, reused)
        if (!document.getElementById('wind-arrow-head')) {
            let defs = svg.querySelector('defs');
            if (!defs) {
                defs = document.createElementNS(NS, 'defs');
                svg.insertBefore(defs, svg.firstChild);
            }
            const marker = document.createElementNS(NS, 'marker');
            marker.setAttribute('id', 'wind-arrow-head');
            marker.setAttribute('markerWidth', 6);
            marker.setAttribute('markerHeight', 6);
            marker.setAttribute('refX', 4);
            marker.setAttribute('refY', 3);
            marker.setAttribute('orient', 'auto');
            marker.setAttribute('markerUnits', 'userSpaceOnUse');
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', 'M0,0 L6,3 L0,6 Z');
            path.setAttribute('fill', '#7fd8ff');
            marker.appendChild(path);
            defs.appendChild(marker);
        }
        svg.appendChild(g);
    }

    g.style.display = '';
    const u = getWorldUnitsPerPixel();
    const lenPx = 34, gapPx = 16; // shaft length / gap from the airport center, in screen px
    // Wind direction is reported as the bearing it blows FROM; the arrow is
    // drawn pointing where it blows TO (dir + 180), same convention as a
    // simple wind-sock readout.
    const rad = ((wind.dir + 180) % 360) * Math.PI / 180;
    const dx = Math.sin(rad), dy = -Math.cos(rad);
    const x1 = b.cx + dx * gapPx * u, y1 = b.cy + dy * gapPx * u;
    const x2 = b.cx + dx * (gapPx + lenPx) * u, y2 = b.cy + dy * (gapPx + lenPx) * u;

    const line = g.querySelector('.wind-arrow-shaft');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);

    const text = g.querySelector('.wind-arrow-label');
    text.setAttribute('x', x2 + dx * 12 * u);
    text.setAttribute('y', y2 + dy * 12 * u + 3 * u);
    text.setAttribute('font-size', 8 * u);
    text.textContent = `${String(wind.dir).padStart(3, '0')}°/${wind.spd}kt`;
}

export function renderApproachToggles(icao, requestSeq) {
    const container = document.getElementById('approach-toggles');
    if (!container) return;
    container.innerHTML = '';
    const query = approachSearchQuery();
    let shown = 0;
    ctx.approachListFiles.forEach(file => {
        const kind = chartKindLabel(file);
        const haystack = `${icao} ${file} ${kind}`.toLowerCase();
        if (query && !haystack.includes(query)) return;
        shown += 1;
        const row = document.createElement('div');
        row.className = 'approach-row';
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.dataset.file = file;

        // ATASOFT v6.1.3: the published taxiway overlay is no longer a manual
        // chart. Every field that ships TAXIWAYS.svg gets it on automatically,
        // and the box is shown checked + disabled so the layer is visible and
        // clearly not something the controller has to remember to switch on.
        const isTaxiways = /^TAXIWAYS\.svg$/i.test(file);
        if (isTaxiways) {
            checkbox.checked = true;
            checkbox.disabled = true;
            checkbox.title = 'Taxiway overlay loads automatically for every airport';
            loadApproachSVG(icao, file, requestSeq);
        } else {
            checkbox.addEventListener('change', e => {
                if (e.target.checked) {
                    loadApproachSVG(icao, file);
                } else {
                    removeApproachSVG(file);
                }
            });
        }

        const name = document.createElement('span');
        name.className = 'approach-name';
        name.textContent = file.replace('.svg', '') + (isTaxiways ? ' · AUTO' : '');
        const badge = document.createElement('span');
        badge.className = 'approach-kind';
        badge.textContent = kind;
        label.appendChild(checkbox);
        label.appendChild(name);
        label.appendChild(badge);
        row.appendChild(label);
        container.appendChild(row);
    });
    if (!shown) {
        const empty = document.createElement('div');
        empty.className = 'approach-empty';
        empty.textContent = 'No chart matches this search.';
        container.appendChild(empty);
    }
}

export async function loadApproachList(icao) {
    // The approach list is a signed-in endpoint; a shared replay does not need
    // the live approach toggles, so a guest does not ask for them at all.
    if (ctx.ATASOFT_GUEST) return;
    // An airport switch clears the old charts immediately, but the new files
    // are fetched asynchronously. Without a generation check, a slow response
    // for the previous field could land after the new field and paint the
    // wrong TAXIWAYS/approach overlay (and then block the new one by id).
    const requestSeq = ++ctx.approachListRequestSeq;
    const svgContainer = document.getElementById('map-svg');
    if (svgContainer) {
        // The chart may sit inside its airport's chart-offset group (see
        // chartOffsetTransform). Removing only the inner SVG left an empty
        // wrapper behind on every airport switch; remove the wrapper too.
        svgContainer.querySelectorAll('.approach-path').forEach(el => {
            const wrap = el.closest('g.chart-offset');
            (wrap || el).remove();
        });
    }

    // 9.1.0: the catalogue is the primary list. It names each plate, is cached
    // by the API and carries the same files the folder scan would return. The
    // old endpoint stays as a fallback for a host that has not deployed the
    // catalogue route yet.
    let files = [];
    try {
        const catalogRes = await fetch(`${ctx.apiBase}/api/charts?icao=${icao}`);
        if (catalogRes.ok) {
            const catalog = await catalogRes.json();
            files = (Array.isArray(catalog.charts) ? catalog.charts : [])
                .filter(chart => chart && chart.file && chart.kind !== 'ground')
                .map(chart => chart.file);
        }
    } catch (_) { /* the fallback below still answers */ }
    if (!files.length) {
        const res = await fetch(`${ctx.apiBase}/approaches.php?icao=${icao}`);
        if (!res.ok) return console.error('Could not load approaches');
        const raw = await res.json();
        // The original ground chart is shown by GROUND / the chart library;
        // approach toggles only list the remaining original plates.
        files = (Array.isArray(raw) ? raw : []).filter(file =>
            !/ (?:Ground|Heliport) Chart\.svg$/i.test(String(file)));
    }
    ctx.approachListFiles = files;
    ctx.approachListIcao = icao;
    if (requestSeq !== ctx.approachListRequestSeq) return;
    renderApproachToggles(icao, requestSeq);
}

// ATASOFT: an ATIS report can arrive before the map and its runway-aid
// selector are ready. Once the selector exists, turn the stored report back
// into the automatic runway ticks so the ILS cone appears without a click.
export function reapplyAtisApproachSelection(icao) {
    const field = String(icao || '').toUpperCase();
    const stored = ctx.lastAtisApproach;
    if (!ctx.approachAtisAuto || !/^[A-Z]{4}$/.test(field)) return false;
    if (!stored || String(stored.field || '').toUpperCase() !== field) return false;
    const runways = Array.isArray(stored.arrival) && stored.arrival.length
        ? stored.arrival
        : (Array.isArray(stored.departure) ? stored.departure : []);
    if (!runways.length) return false;
    applyAtisRunwaySelection(field, runways);
    const vis = approachAidsVisible();
    if (vis.lines || vis.cones) redrawAllRunwayAids();
    return true;
}

export function applyAtisApproachVisibility(entry) {
    if (!entry) return;
    const field = String(entry.airport || '').toUpperCase();
    const raw = [entry.content, ...(Array.isArray(entry.lines) ? entry.lines : [])]
        .filter(Boolean).join('\n').toUpperCase();
    if (!raw) return;
    if (!ctx.approachAtisAuto) {
        refreshAtisApproachStatus();
        return;
    }

    const { arrival, departure } = parseAtisRunways(raw);
    const cue = atisApproachCue(raw);
    if (field && field === String(ctx.airportSelector.value || '').toUpperCase()) {
        ctx.lastAtisApproach = { field, arrival, departure, cue };
        applyAtisRunwaySelection(field, arrival.length ? arrival : departure);
        refreshAtisApproachStatus();
    }

    // A runway the controller ticked by hand outranks the report, then an
    // explicit instrument/visual word, then the mere presence of a selected
    // ATIS runway (which is why the lines now appear for a plain
    // "ARR RWY 25L" report that carries no approach type at all).
    let next = null;
    if (ctx.runwayAidsManual.size) next = true;
    else if (cue === 'instrument') next = true;
    else if (cue === 'visual') next = false;
    else if (ctx.runwayAidsAuto.size) next = true;
    if (next === null || next === ctx.atisApproachAllowed) {
        // The state did not change, but the runway-aid layer may be missing
        // (fresh map SVG): redraw the enabled aids so the cone is never lost.
        const layer = document.getElementById('runway-aids-layer');
        const vis = approachAidsVisible();
        if ((vis.lines || vis.cones) && ctx.runwayAidsEnabled.size && (!layer || !layer.children.length)) {
            redrawAllRunwayAids();
        }
        return;
    }
    ctx.atisApproachAllowed = next;
    redrawAllRunwayAids();
    refreshAtisApproachStatus();
}

export function applyAtisRunwaySelection(icao, runways) {
    const field = String(icao || '').toUpperCase();
    if (!field || field !== String(ctx.airportSelector.value || '').toUpperCase()) return;
    if (ctx.runwayAidsAirport !== field) return; // the selector is not built for this field yet

    const known = new Set(((airportInfo[field] && airportInfo[field].runways) || [])
        .map(r => String(r).toUpperCase()));
    const wanted = [];
    runways.forEach(rwy => {
        const key = `${field}-${rwy}`;
        if (known.has(String(rwy).toUpperCase()) && !ctx.atisApproachDismissed.has(key)) wanted.push(key);
    });

    let changed = false;
    Array.from(ctx.runwayAidsAuto).forEach(key => {
        if (wanted.includes(key)) return;
        ctx.runwayAidsAuto.delete(key);
        if (ctx.runwayAidsManual.has(key)) return;
        if (ctx.runwayAidsEnabled.delete(key)) {
            removeRunwayAid(key);
            changed = true;
        }
    });
    wanted.forEach(key => {
        if (ctx.runwayAidsManual.has(key) || ctx.runwayAidsAuto.has(key)) return;
        ctx.runwayAidsAuto.add(key);
        if (!ctx.runwayAidsEnabled.has(key)) {
            ctx.runwayAidsEnabled.add(key);
            changed = true;
        }
    });

    if (!changed) {
        const layer = document.getElementById('runway-aids-layer');
        if (ctx.runwayAidsEnabled.size && (!layer || !layer.children.length)) redrawAllRunwayAids();
        return;
    }
    ctx.runwayAidsLastScale = getWorldUnitsPerPixel();
    redrawAllRunwayAids();
    renderRunwayAidToggles(field); // show the automatic ticks in the overlay
}

export function setAtisApproachStatus(text) {
    const el = document.getElementById('atis-approach-status');
    if (el) el.textContent = text;
}

export function refreshAtisApproachStatus() {
    if (!ctx.approachAtisAuto) {
        setAtisApproachStatus('AUTO OFF - tick the runways you want below');
        return;
    }
    const field = String(ctx.lastAtisApproach.field || '').toUpperCase();
    if (!field) {
        setAtisApproachStatus('ATIS AUTO - waiting for the published report');
        return;
    }
    const autoKeys = Array.from(ctx.runwayAidsAuto);
    const manual = ctx.runwayAidsManual.size > 0;
    if (!autoKeys.length && !manual) {
        setAtisApproachStatus(`ATIS AUTO ${field} - no arrival runway published, tick a runway below`);
        return;
    }
    const vis = approachAidsVisible();
    const label = manual
        ? 'manual selection'
        : autoKeys.map(k => `RWY ${k.slice(k.indexOf('-') + 1)}`).join(' / ') + ' selected';
    setAtisApproachStatus(`ATIS AUTO ${field} - ${label}, ILS/APP lines ${vis.lines || vis.cones ? 'shown' : 'hidden'}`);
}

export function acceptAtisEntry(entry, requestedIcao) {
    const letter = String((entry && entry.letter) || '').toUpperCase();
    // `airport` is the field the ATIS belongs to; the requested ICAO is only a
    // fallback, because the chime must be about the field this controller is
    // on duty at, not whichever station the page happened to ask last.
    const atisField = String((entry && entry.airport) || requestedIcao || '').toUpperCase();
    if (!letter) return ctx.currentAtisCode;
    try { window.dispatchEvent(new CustomEvent('atasoft:atis', { detail: entry })); } catch (_) {}
    // A station switch is a new watch, not an information change. Without this
    // guard, switching from a field whose letter was A to one whose letter was
    // B announced B as a fresh ATIS and read the wrong field's report.
    const previousAtis = ctx.atisWatchField === atisField ? String(ctx.currentAtisCode || '') : '';
    ctx.atisWatchField = atisField;
    // A new information letter is a new report: a runway the controller
    // unticked under the previous letter may be the right one again now.
    if (ctx.currentAtisCode && ctx.currentAtisCode !== letter) ctx.atisApproachDismissed.clear();
    // Apply even when the letter has not changed: the panel may have just
    // fetched the report for an already-known letter on first load.
    applyAtisApproachVisibility(entry);
    if (ctx.currentAtisCode == letter) return ctx.currentAtisCode;

    console.log(`ATIS letter updated: ${ctx.currentAtisCode} -> ${letter}`);
    ctx.currentAtisCode = letter;
    // Notify only on a REAL change - the first load starts from "Atis Error",
    // which is not a new information letter - and only when this controller
    // holds a position at that airport, so a visitor's tab stays silent.
    if (/^[A-Z]$/.test(previousAtis) && atisField && scopePositionsAt(atisField).length) {
        announceEvent(
            'atis',
            `ATIS ${atisField} - information ${letter}`,
            `A new information letter is published: ${previousAtis} to ${letter}`,
            ctx.scopeAlertSettings.atisChime,
            'atis',
            { spoken: false },
        );
        // The list response that produced the change also carries its fresh
        // `content`/`lines`. Never use the panel cache here: it can still hold
        // the previous letter and that is exactly how the old report was read
        // after the new letter had already been announced.
        if (entry && String(entry.letter || '').toUpperCase() === letter) {
            announceAtisChange(entry);
        }
    }
    // Only relabel the station when this build actually knows the airport the
    // ATIS came from - `airportInfo[data.airport].frequency` threw for anything
    // else and cost the panel its letter.
    const atisAirport = airportInfo[atisField];
    if (atisAirport) {
        document.querySelector('#station-info').innerHTML = `${ctx.stationMap.get(atisField)}-${atisAirport.frequency.CTR == null ? 'TWR' : 'CTR'} (${ctx.currentAtisCode})`;
    }
    return letter;
}

export async function atisLetter(icao) {
    if (ctx.ATASOFT_GUEST) return ctx.currentAtisCode;
    const requested = String(icao || '').toUpperCase();
    const requestSeq = ++ctx.atisRequestSeq;
    try {
        const response = await fetch(`${ctx.apiBase}/${ctx.SCOPE_ATIS_LIST_PATH}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const list = await response.json();
        if (!Array.isArray(list)) throw new Error('Unexpected ATIS payload');
        // A response for a field the controller has already switched away from
        // must not overwrite the new field's letter (or read its old report).
        if (requestSeq !== ctx.atisRequestSeq
            || requested !== String(ctx.airportSelector.value || '').toUpperCase()) {
            return ctx.currentAtisCode;
        }
        const entry = list.find((item) => String((item && item.airport) || '').toUpperCase() === requested);
        // A field with no published report is not an error at this cadence. Keep
        // the last known letter and try again on the next second.
        if (!entry || !entry.letter) return ctx.currentAtisCode;
        return acceptAtisEntry(entry, requested);
    } catch (err) {
        // A transient failure must not turn a valid current letter into "Atis
        // Error" and make the next success look like a change.
        console.error('Error fetching ATIS letter:', err);
        return ctx.currentAtisCode;
    }
}

export async function fetchAtisLetter(icao) {
    const currentAtisLetter = await atisLetter(icao);
    // The selector may have moved while the request was in flight. Do not let
    // the old field's response relabel or reload the new field.
    if (String(icao || '').toUpperCase() !== String(ctx.airportSelector.value || '').toUpperCase()) return;
    ctx.currentAtisCode = currentAtisLetter;
    updateAirportSelector();
}

export function renderFlightStrips(data) {
    const panel = document.getElementById('strips-overlay');
    if (!panel || !panel.classList.contains('show')) return;
    renderStripSection('departures', data);
    renderStripSection('arrivals', data);
}

export function renderStripSection(section, data) {
    const body = document.getElementById(`strips-${section}-body`);
    if (!body) return;
    const newIds = new Set();

    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp) continue;
        if (section === 'departures') {
            if (!ctx.currentStations.has(fp.departing)) continue;
            if (info.flightStatus === 'descending' || info.flightStatus === 'inFlight' || info.flightStatus === 'cruising') continue;
        } else {
            if (!ctx.currentStations.has(fp.arriving)) continue;
            if (info.isOnGround) continue;
        }
        newIds.add(id);

        let row = ctx.stripsElements[section][id];
        if (!row) {
            row = buildStripRow(section, id);
            ctx.stripsElements[section][id] = row;
            body.appendChild(row);
        }
        updateStripRow(row, id, info);
    }

    for (const id of Object.keys(ctx.stripsElements[section])) {
        if (!newIds.has(id)) {
            ctx.stripsElements[section][id].remove();
            delete ctx.stripsElements[section][id];
            ctx.stripCleared.delete(id);
        }
    }
}

export function buildStripRow(section, id) {
    const row = document.createElement('div');
    row.className = 'strip-row';
    row.dataset.id = id;
    row.draggable = true;
    row.innerHTML = `
        <div class="strip-drag-handle">⠿</div>
        <div class="strip-callsign"></div>
        <div class="strip-route"></div>
        <div class="strip-vitals"></div>
        <input class="strip-scratch" type="text" maxlength="14" placeholder="note" autocomplete="off">
        <input class="strip-cleared-check" type="checkbox" title="Mark handled">
    `;

    row.addEventListener('click', (e) => {
        if (e.target.closest('input') || e.target.closest('.strip-drag-handle')) return;
        selectAircraftById(id);
    });

    const scratch = row.querySelector('.strip-scratch');
    scratch.addEventListener('click', e => e.stopPropagation());
    scratch.addEventListener('input', () => {
        const value = scratch.value.toUpperCase();
        if (value) ctx.scratchpadNotes.set(id, value);
        else ctx.scratchpadNotes.delete(id);
        const group = ctx.aircraftElements[id];
        const ac = ctx.aircraftData[id];
        if (group && ac) updateLabel(group, ac, id);
        const sideInput = document.getElementById('scratchpad-input');
        if (sideInput && sideInput.dataset.forId === id && document.activeElement !== sideInput) {
            sideInput.value = value;
        }
    });

    const clearedBox = row.querySelector('.strip-cleared-check');
    clearedBox.addEventListener('click', e => e.stopPropagation());
    clearedBox.addEventListener('change', () => {
        if (clearedBox.checked) { ctx.stripCleared.add(id); row.classList.add('strip-cleared'); }
        else { ctx.stripCleared.delete(id); row.classList.remove('strip-cleared'); }
    });

    // Simple native drag-to-reorder within this section only.
    row.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
        row.classList.add('strip-dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('strip-dragging'));
    row.addEventListener('dragover', e => e.preventDefault());
    row.addEventListener('drop', e => {
        e.preventDefault();
        const draggedId = e.dataTransfer.getData('text/plain');
        const draggedRow = ctx.stripsElements[section][draggedId];
        if (draggedRow && draggedRow !== row && draggedRow.parentNode === row.parentNode) {
            row.parentNode.insertBefore(draggedRow, row);
        }
    });

    return row;
}

export function updateStripRow(row, id, info) {
    const fp = info.flightPlan;
    const carrier = id.split('-')[0];
    const number = id.split('-')[1] || '';
    const icaoCode = getAirlineIcao(id, info) || ctx.callsignMap.get(carrier) || carrier;
    const callsignText = (ctx.showFplCallsignOnRadar && fp.callsign) ? fp.callsign : (icaoCode + number);

    const callsignBox = row.querySelector('.strip-callsign');
    const stripLogoUrl = getAirlineLogoUrl(id, info);
    let stripLogo = callsignBox.querySelector('.strip-airline-logo');
    if (stripLogoUrl) {
        if (!stripLogo) {
            stripLogo = document.createElement('img');
            stripLogo.className = 'strip-airline-logo';
            stripLogo.alt = '';
            stripLogo.loading = 'lazy';
            stripLogo.referrerPolicy = 'no-referrer';
            stripLogo.addEventListener('error', () => stripLogo.remove());
            callsignBox.prepend(stripLogo);
        }
        if (stripLogo.getAttribute('src') !== stripLogoUrl) stripLogo.src = stripLogoUrl;
    } else if (stripLogo) {
        stripLogo.remove();
    }
    let callsignLabel = callsignBox.querySelector('.strip-callsign-text');
    if (!callsignLabel) {
        callsignLabel = document.createElement('span');
        callsignLabel.className = 'strip-callsign-text';
        callsignBox.appendChild(callsignLabel);
    }
    callsignLabel.textContent = callsignText;
    callsignBox.title = `${callsignText} · ${getAirlineIcao(id, info) || carrier}`;
    row.querySelector('.strip-route').textContent = `${fp.departing || '----'} → ${fp.arriving || '----'}`;
    row.querySelector('.strip-vitals').textContent =
        `${Math.round(info.altitude || 0)}ft / ${Math.round(info.speed || 0)}kt`;

    const scratch = row.querySelector('.strip-scratch');
    if (document.activeElement !== scratch) {
        scratch.value = ctx.scratchpadNotes.get(id) || '';
    }

    const clearedBox = row.querySelector('.strip-cleared-check');
    clearedBox.checked = ctx.stripCleared.has(id);
    row.classList.toggle('strip-cleared', ctx.stripCleared.has(id));
}

export function initFlightStripsPanel() {
    const btn = document.getElementById('strips-button');
    const panel = document.getElementById('strips-overlay');
    if (!btn || !panel) return;
    btn.addEventListener('click', () => {
        panel.classList.toggle('show');
        if (panel.classList.contains('show')) renderFlightStrips(ctx.aircraftData);
    });
    const closeBtn = panel.querySelector('.close-svg');
    if (closeBtn) closeBtn.addEventListener('click', () => panel.classList.remove('show'));
}

export function updateDepartures(data) {
    const newIds = new Set();
    const filedDepartures = filedPlansFor('dep', ctx.currentStations, data);

    //add new rows
    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp || !ctx.currentStations.has(fp.departing) || (fp.flightStatus === "landed" || info.flightStatus === "desceding" || info.flightStatus === "inFlight")) continue;

        newIds.add(id);

        const currentAltitude = parseInt(info.altitude);
        let inputCruising = document.querySelector(`#cruise-input-${id}`);
        let filedCruisingAltitude = inputCruising
            ? parseInt(inputCruising.value)
            : parseInt(fp.cruisingAltitude);
        const isCruising = info.flightStatus === "cruising" || info.flightStatus === "climbing";

        if (isCruising && (currentAltitude === filedCruisingAltitude)) {
            const group = ctx.arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.arrivalsElements[id];
            delete ctx.arrivalsTimestamps[id];
        }
        if (info.flightStatus === 'landed' || info.flightStatus === 'cruising' || info.flightStatus === 'descending') {
            const group = ctx.departuresElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.departuresElements[id];
            delete ctx.departuresTimestamps[id];

            continue;
        }

        const currentTimestamp = fp.timestamp;

        if (!ctx.departuresElements[id] || ctx.departuresTimestamps[id] !== currentTimestamp) {

            if (ctx.departuresElements[id]) ctx.departuresElements[id].remove();

            addDepartureRow(info, id);
            ctx.departuresTimestamps[id] = currentTimestamp;
        }
    }

    // ATASOFT: filed-but-not-yet-tracked departures (airport-flights.php).
    // A strip belongs on the board as soon as the plan is filed, exactly like
    // the reference site, instead of only once the aircraft is airborne and
    // matched to its plan by data.php.
    for (const { id, plan } of filedDepartures) {
        newIds.add(id);
        const filedAt = plan.filedAt || 0;
        if (!ctx.departuresElements[id] || ctx.departuresTimestamps[id] !== filedAt) {
            if (ctx.departuresElements[id]) ctx.departuresElements[id].remove();
            addDepartureRow({ flightPlan: plan, aircraftType: plan.aircraft, filedOnly: true }, id);
            ctx.departuresTimestamps[id] = filedAt;
        }
    }

    //delete rows
    for (const id in ctx.departuresElements) {
        if (!newIds.has(id)) {
            const group = ctx.departuresElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.departuresElements[id];
            delete ctx.departuresTimestamps[id];
        }
    }

    reorderDepartureRows();
}

export function tableAircraftType(info) {
    const raw = info && info.aircraftType;
    if (!raw) return '';
    const mapped = ctx.acftTypeMap.get(raw);
    if (mapped) return mapped;
    return info.filedOnly ? String(raw).toUpperCase() : '';
}

export function applyBoardCallsignLogo(cell, id, info) {
    const url = getAirlineLogoUrl(id, info);
    if (!url) return;
    cell.classList.add('board-callsign-cell');
    const logo = document.createElement('img');
    logo.className = 'board-airline-logo';
    logo.src = url;
    logo.alt = '';
    logo.loading = 'lazy';
    logo.referrerPolicy = 'no-referrer';
    logo.addEventListener('error', () => logo.remove());
    cell.prepend(logo);
}

export function addDepartureRow(info, id) {
    const tableBody = document.querySelector('#departures-table tbody');
    const fp = info.flightPlan;

    // Define columns info: name and input type (or "label" for readonly)
    // ATASOFT: the cells a controller types (FL, SQK, RWY, SID, RMK and the
    // "cleared" tick) are backed by the shared flight board, keyed by this
    // flight's callsign - the same key the arrival board of the same flight
    // uses, so a level or squawk entered here is read straight back there.
    // Canonical live key = the feed id (same key FPL window / C++ write to);
    // filed-only rows have no live aircraft and keep their filed callsign key.
    const boardKey = (ctx.aircraftData && ctx.aircraftData[id] && flightKeyFor(id)) || planFlightKey(fp);
    const columns = [
        { name: 'callsign', type: 'text', value: (boardKey ? getFlightField(boardKey, 'callsign') : '') || fp.callsign || '' },
        { name: 'type', type: 'text', value: tableAircraftType(info) },
        { name: 'arrival', type: 'text', value: (boardKey ? getFlightField(boardKey, 'arr') : '') || fp.arriving || '' },
        { name: 'flightRules', type: 'label', value: fp.flightrules || '' },
        { name: 'rwy', type: 'text', value: boardKey ? getFlightField(boardKey, 'rwy') : '' },
        { name: 'sid', type: 'text', value: boardKey ? getFlightField(boardKey, 'sid') : '' },
        // The FL column. Still named "climb" internally because
        // updateDepartures() reads #cruise-input-<row id> for its cruise-level
        // comparison - the stored value is the shared board's `fl`.
        { name: 'climb', type: 'text', value: (boardKey ? getFlightField(boardKey, 'fl') : '') || fp.flightlevel || '' },
        { name: 'squawk', type: 'text', value: (boardKey ? getFlightField(boardKey, 'squawk') : '') || String(info.squawk || '') },
        { name: 'c', type: 'checkbox', value: boardKey ? getFlightField(boardKey, 'cleared') === '1' : false },
        { name: 'rmk', type: 'text', value: boardKey ? getFlightField(boardKey, 'rmk') : '' },
    ];

    // Create a new table row
    const newRow = document.createElement('tr');
    newRow.id = id;
    if (boardKey) {
        newRow.dataset.flightKey = boardKey;
        if (fp.departing) newRow.dataset.opsDep = fp.departing;
        if (fp.arriving) newRow.dataset.opsArr = fp.arriving;
    }
    newRow.dataset.filedFl = fp.flightlevel || '';
    newRow.dataset.baseCallsign = fp.callsign || '';
    newRow.dataset.baseDep = fp.departing || '';
    newRow.dataset.baseArr = fp.arriving || '';
    if (info.filedOnly) markFiledOnlyRow(newRow, fp);

    columns.forEach(col => {
        const cell = document.createElement('td');

        if (col.type === 'label') {
            // Disabled input for label
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value;
            input.disabled = true;
            input.style.width = '100%';
            input.autocomplete = 'off';
            cell.appendChild(input);

        } else if (col.type === 'checkbox') {
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.name = col.name;
            input.checked = col.value === true;  // set checked state
            input.style.display = 'block';
            input.style.margin = '0 auto';
            cell.style.textAlign = 'center';
            input.autocomplete = 'off';
            cell.appendChild(input);

            input.addEventListener('change', () => {
                if (input.checked) {
                    input.dataset.checkedAt = Date.now();
                } else {
                    delete input.dataset.checkedAt;
                }
                commitRowOpsField(newRow, 'c', input.checked);
                reorderDepartureRows();
                // ATASOFT: the data argument is required - updateDepartures()
                // walks it, so calling it with nothing threw
                // "Cannot convert undefined or null to object" the moment a
                // row's cleared tick was used.
                updateDepartures(ctx.aircraftData);
            });

        } else if (col.name === 'climb') {
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('id', `cruise-input-${id}`)
            input.setAttribute('maxlength', '6');
            input.title = 'Cruise level for this flight - shared with the other controller';
            input.dataset.baseTitle = input.title;
            input.autocomplete = 'off';
            cell.appendChild(input);
        } else {
            // Default text input
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('maxlength', col.name === 'squawk' || col.name === 'arrival' ? '4' : (col.name === 'callsign' ? '16' : '40'));
            input.autocomplete = 'off';
            if (col.name === 'arrival') input.title = 'Arrival airport - shared with every controller on this flight';
            if (col.name === 'squawk') {
                const boardSq = boardKey ? getFlightField(boardKey, 'squawk') : '';
                const autoSq = String(info.squawk || '');
                if (!boardSq && autoSq) {
                    input.classList.add('is-auto-squawk');
                    input.title = `Automatic squawk ${autoSq} - edit to override`;
                } else {
                    input.title = 'Discrete squawk assigned to this flight - shared';
                }
            }
            cell.appendChild(input);
        }

        // ATASOFT: every operator-entered cell of a row is pushed to the
        // shared board on change (never per keystroke), so another controller
        // sees it within a couple of seconds.
        const boardField = ctx.OPS_FIELD_BY_COLUMN[col.name];
        if (boardField) {
            const input = cell.querySelector('input');
            if (input) {
                input.addEventListener('change', () => {
                    commitRowOpsField(newRow, col.name, input.type === 'checkbox' ? input.checked : input.value);
                });
            }
        }

        if (col.name === 'callsign') applyBoardCallsignLogo(cell, id, info);
        newRow.appendChild(cell);
    });

    tableBody.appendChild(newRow);
    ctx.departuresElements[id] = newRow;
    syncRowOpsTitle(newRow);
}

export function reorderDepartureRows() {
    const tableBody = document.querySelector('#departures-table tbody');

    const unchecked = [];
    const checked = [];

    for (const id in ctx.departuresElements) {
        const row = ctx.departuresElements[id];
        const cb = row.querySelector('input[name="c"]');
        const isChecked = cb?.checked;

        if (isChecked) {
            checked.push({ id, checkedAt: parseInt(cb.dataset.checkedAt || '0') });
        } else {
            unchecked.push({ id, timestamp: ctx.departuresTimestamps[id] });
        }
    }

    // Sort unchecked by flightplan timestamp (newest first)
    unchecked.sort((a, b) => b.timestamp - a.timestamp);

    // Sort checked by checkedAt (newest first — so they appear at top of checked group)
    checked.sort((a, b) => a.checkedAt - b.checkedAt);

    const sortedIds = [...checked.map(e => e.id), ...unchecked.map(e => e.id)];

    for (const id of sortedIds) {
        const row = ctx.departuresElements[id];
        if (row) tableBody.appendChild(row); // reordering
    }
}

export function updateArrivals(data) {
    const newIds = new Set();
    const filedArrivals = filedPlansFor('arr', ctx.currentStations, data);

    //add new rows
    for (const [id, info] of Object.entries(data)) {
        const fp = info.flightPlan;
        if (!fp || !ctx.currentStations.has(fp.arriving) || info.isOnGround) continue;

        newIds.add(id);

        const currentAltitude = parseInt(info.altitude);
        const isCruising = info.flightStatus === "cruising" || "climbing";

        if (info.flightStatus === 'landed') {
            const group = ctx.arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.arrivalsElements[id];
            delete ctx.arrivalsTimestamps[id];

            continue;
        }

        const currentTimestamp = fp.timestamp;

        if (!ctx.arrivalsElements[id] || ctx.arrivalsTimestamps[id] !== currentTimestamp) {

            if (ctx.arrivalsElements[id]) ctx.arrivalsElements[id].remove();

            addArrivalsRow(info, id);
            ctx.arrivalsTimestamps[id] = currentTimestamp;
        }
    }

    // ATASOFT: filed-but-not-yet-tracked arrivals (airport-flights.php) - the
    // inbound board should list a flight from the moment its plan is filed.
    for (const { id, plan } of filedArrivals) {
        newIds.add(id);
        const filedAt = plan.filedAt || 0;
        if (!ctx.arrivalsElements[id] || ctx.arrivalsTimestamps[id] !== filedAt) {
            if (ctx.arrivalsElements[id]) ctx.arrivalsElements[id].remove();
            addArrivalsRow({ flightPlan: plan, aircraftType: plan.aircraft, filedOnly: true }, id);
            ctx.arrivalsTimestamps[id] = filedAt;
        }
    }

    //delete rows
    for (const id in ctx.arrivalsElements) {
        if (!newIds.has(id)) {
            const group = ctx.arrivalsElements[id];
            if (group && group.parentNode) {
                group.parentNode.removeChild(group);
            }
            delete ctx.arrivalsElements[id];
            delete ctx.arrivalsTimestamps[id];
        }
    }

    //reorderDepartureRows();
}

export function addArrivalsRow(info, id) {
    const tableBody = document.querySelector('#arrivals-table tbody');
    const fp = info.flightPlan;

    // Define columns info: name and input type (or "label" for readonly)
    // ATASOFT: same shared board as the departure table (see
    // addDepartureRow) - the arrival controller reads the level and squawk
    // the departure controller issued, and can change them if the flight is
    // re-cleared en route.
    const boardKey = (ctx.aircraftData && ctx.aircraftData[id] && flightKeyFor(id)) || planFlightKey(fp);
    const columns = [
        { name: 'callsign', type: 'text', value: (boardKey ? getFlightField(boardKey, 'callsign') : '') || fp.callsign || '' },
        { name: 'type', type: 'text', value: tableAircraftType(info) },
        // ATASOFT: where the inbound is coming FROM. Seeded from the filed
        // plan and editable like every other shared FPL field (Turn 31).
        { name: 'from', type: 'text', value: (boardKey ? getFlightField(boardKey, 'dep') : '') || fp.departing || '' },
        { name: 'rwy', type: 'text', value: boardKey ? getFlightField(boardKey, 'rwy') : '' },
        { name: 'fl', type: 'text', value: (boardKey ? getFlightField(boardKey, 'fl') : '') || fp.flightlevel || '' },
        { name: 'squawk', type: 'text', value: (boardKey ? getFlightField(boardKey, 'squawk') : '') || String(info.squawk || '') },
        { name: 'stand', type: 'text', value: boardKey ? getFlightField(boardKey, 'stand') : '' },
        { name: 'rmk', type: 'text', value: boardKey ? getFlightField(boardKey, 'rmk') : '' },
    ];

    // Create a new table row
    const newRow = document.createElement('tr');
    newRow.id = id;
    if (boardKey) {
        newRow.dataset.flightKey = boardKey;
        if (fp.departing) newRow.dataset.opsDep = fp.departing;
        if (fp.arriving) newRow.dataset.opsArr = fp.arriving;
    }
    newRow.dataset.filedFl = fp.flightlevel || '';
    newRow.dataset.baseCallsign = fp.callsign || '';
    newRow.dataset.baseDep = fp.departing || '';
    newRow.dataset.baseArr = fp.arriving || '';
    if (info.filedOnly) markFiledOnlyRow(newRow, fp);

    columns.forEach(col => {
        const cell = document.createElement('td');

        if (col.type === 'label') {
            // Disabled input for label
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value;
            input.disabled = true;
            input.style.width = '100%';
            input.autocomplete = 'off';
            cell.appendChild(input);
            if (col.name === 'from') {
                // Says where the value came from (or why there is none) - it
                // is read from the filed plan, never guessed.
                const name = col.value && airportInfo[col.value] ? ` - ${airportInfo[col.value].name}` : '';
                input.title = col.value
                    ? `From ${col.value}${name} (from this flight's filed plan)`
                    : 'Not known yet - this flight has no filed plan on the feed';
            }
        } else {
            // Default text input
            const input = document.createElement('input');
            input.type = 'text';
            input.name = col.name;
            input.value = col.value || '';
            input.style.width = '100%';
            input.setAttribute('maxlength', col.name === 'squawk' || col.name === 'from' ? '4' : (col.name === 'callsign' ? '16' : '40'));
            input.autocomplete = 'off';
            if (col.name === 'from') input.title = 'Departure airport - shared with every controller on this flight';
            if (col.name === 'fl') {
                input.title = 'Cleared level - shared with the other controller';
                // Kept so the level-check tooltip (see applyLevelMatch) can
                // hand the plain explanation back when the flight is not on
                // its level.
                input.dataset.baseTitle = input.title;
            }
            if (col.name === 'squawk') {
                const boardSq = boardKey ? getFlightField(boardKey, 'squawk') : '';
                const autoSq = String(info.squawk || '');
                if (!boardSq && autoSq) {
                    input.classList.add('is-auto-squawk');
                    input.title = `Automatic squawk ${autoSq} - edit to override`;
                } else {
                    input.title = 'Discrete squawk assigned to this flight - shared';
                }
            }
            cell.appendChild(input);
        }

        const boardField = ctx.OPS_FIELD_BY_COLUMN[col.name];
        if (boardField) {
            const input = cell.querySelector('input');
            if (input) {
                input.addEventListener('change', () => {
                    commitRowOpsField(newRow, col.name, input.value);
                });
            }
        }

        if (col.name === 'callsign') applyBoardCallsignLogo(cell, id, info);
        newRow.appendChild(cell);
    });

    tableBody.appendChild(newRow);
    ctx.arrivalsElements[id] = newRow;
    syncRowOpsTitle(newRow);
}

export function applyFlightBoardToTables(data) {
    const live = data || ctx.aircraftData || {};
    document.querySelectorAll('#departures-table tbody tr, #arrivals-table tbody tr').forEach(row => {
        const key = row.dataset ? row.dataset.flightKey : null;
        const rec = key ? getFlightRecord(key) : null;

        const liveSquawk = String(((live[row.id] || {}).squawk) || '');
        // One sync loop for every shared column, with or without a record:
        // the board record wins, then the feed's own value. callsign, ARR
        // (arrival column) and DEP (from column) are shared FPL fields now,
        // so editing the FPL window updates the row and typing in the row
        // writes the same record the right panel and C++ read.
        for (const column of ctx.OPS_SYNCED_COLUMNS) {
            const input = row.querySelector(`input[name="${column}"]`);
            if (!input || input === document.activeElement) continue;
            const field = ctx.OPS_FIELD_BY_COLUMN[column];
            if (!field) continue;
            let value = rec && typeof rec[field] === 'string' ? rec[field] : '';
            // A PUBLISHED record is authoritative: a field it cleared stays
            // cleared on the row instead of falling back to the filed plan.
            const publishedPlan = !!(rec && rec.published === '1');
            if (value === '' && field === 'fl' && !publishedPlan) value = row.dataset.filedFl || '';
            if (value === '' && field === 'callsign' && !publishedPlan) value = row.dataset.baseCallsign || '';
            if (value === '' && field === 'arr' && !publishedPlan) value = row.dataset.baseArr || '';
            if (value === '' && field === 'dep' && !publishedPlan) value = row.dataset.baseDep || '';
            if (field === 'squawk') {
                const boardHas = value !== '';
                if (!boardHas) value = liveSquawk;
                input.classList.toggle('is-auto-squawk', !boardHas && !!liveSquawk);
                input.title = !boardHas && liveSquawk
                    ? `Automatic squawk ${liveSquawk} - edit to override`
                    : 'Discrete squawk assigned to this flight - shared';
            }
            if (field === 'dep' && value) row.dataset.opsDep = value;
            if (field === 'arr' && value) row.dataset.opsArr = value;
            if (input.value !== value) input.value = value;
        }
        const rulesInput = row.querySelector('input[name="flightRules"]');
        if (rulesInput && rec && ['IFR', 'VFR', 'SVFR'].includes(rec.type) && rulesInput.value !== rec.type) {
            rulesInput.value = rec.type;
        }

        // ATASOFT: runs for every row, with or without a shared record - the
        // level check is about what the aircraft is doing right now.
        applyLevelMatch(row, live, rec);

        if (!rec) return;
        const cleared = row.querySelector('input[name="c"]');
        if (cleared && cleared !== document.activeElement) {
            const wanted = rec.cleared === '1';
            if (cleared.checked !== wanted) {
                cleared.checked = wanted;
                if (wanted) cleared.dataset.checkedAt = cleared.dataset.checkedAt || Date.now();
                else delete cleared.dataset.checkedAt;
            }
        }
        syncRowOpsTitle(row);
    });

    // The amendment rule is part of what the board shows (read-only cells carry
    // the reason), so it is refreshed with the values on every cycle.
    applyAmendmentLocks();
}

export function renderFlightOpsCard(id, info, callsignDisplay) {
    const container = document.getElementById('flight-ops-container');
    if (!container) return;

    // Prefer the filed callsign (the same key the boards use); fall back to
    // the ICAO callsign shown in this panel when no plan is filed.
    const key = flightKeyFor(id) || planFlightKey(info && info.flightPlan) || flightKeyFor(callsignDisplay);
    if (!key) {
        container.innerHTML = '';
        return;
    }

    if (container.dataset.forKey !== key) {
        container.dataset.forKey = key;
        container.innerHTML = `
            <div class="flight-ops-card">
                <div class="flight-ops-head">
                    <span class="flight-ops-title">OPS - SHARED WITH THE OTHER CONTROLLER</span>
                    <span class="flight-ops-status" id="flight-ops-status"></span>
                </div>
                <div class="flight-ops-row">
                    <label for="flight-ops-fl">FL</label>
                    <input id="flight-ops-fl" name="fl" type="text" maxlength="6" autocomplete="off" placeholder="e.g. FL340"
                        data-ops-dep="${atcText((info.flightPlan && info.flightPlan.departing) || '')}"
                        data-ops-arr="${atcText((info.flightPlan && info.flightPlan.arriving) || '')}">
                    <label for="flight-ops-squawk">SQUAWK</label>
                    <input id="flight-ops-squawk" name="squawk" type="text" maxlength="4" autocomplete="off" placeholder="----">
                </div>
                <div class="flight-ops-note" id="flight-ops-note"></div>
            </div>`;
        const push = (field, input) => {
            if (!input) return;
            input.addEventListener('change', () => {
                setFlightField(key, field, input.value, {
                    by: currentControllerLabel(),
                    dep: (info.flightPlan && info.flightPlan.departing) || '',
                    arr: (info.flightPlan && info.flightPlan.arriving) || '',
                });
                syncFlightOpsCard();
            });
        };
        push('fl', container.querySelector('#flight-ops-fl'));
        push('squawk', container.querySelector('#flight-ops-squawk'));
    }

    syncFlightOpsCard();
}

export function syncFlightOpsCard() {
    const container = document.getElementById('flight-ops-container');
    if (!container || !container.dataset.forKey) return;
    const key = container.dataset.forKey;
    const rec = getFlightRecord(key);
    const flInput = container.querySelector('#flight-ops-fl');
    const sqInput = container.querySelector('#flight-ops-squawk');
    if (flInput && flInput !== document.activeElement) flInput.value = (rec && rec.fl) || '';
    const liveAc = ctx.curentAircraftId ? (ctx.aircraftData || {})[ctx.curentAircraftId] : null;
    const autoSq = liveAc && liveAc.squawk ? String(liveAc.squawk) : '';
    if (sqInput && sqInput !== document.activeElement) {
        const boardSq = (rec && rec.squawk) || '';
        sqInput.value = boardSq || autoSq;
        sqInput.classList.toggle('is-auto-squawk', !boardSq && !!autoSq);
        sqInput.title = !boardSq && autoSq ? `Automatic squawk ${autoSq} - edit to override` : 'Discrete squawk - shared';
    }

    const note = container.querySelector('#flight-ops-note');
    if (note) {
        const meta = formatFlightMeta(rec);
        const permission = getFlightAmendmentPermission({
            dep: flInput ? (flInput.dataset.opsDep || '') : '',
            arr: flInput ? (flInput.dataset.opsArr || '') : '',
        });
        const base = meta
            ? meta.replace('\n', ' - ')
            : 'Nothing set yet. FL and squawk typed here are shared with every other controller on this flight.';
        // The reason an amendment is refused is part of the card, not a
        // console message: the controller has to be able to see it.
        note.textContent = permission.held
            ? base
            : `${base} | Flight-plan cells read-only: ${permission.reason}.`;
        note.classList.toggle('flight-ops-note--locked', !permission.held);
        applyAmendmentLocks();
    }
    const status = container.querySelector('#flight-ops-status');
    if (status) {
        const shared = isFlightBoardShared();
        status.textContent = shared ? 'SHARED' : 'LOCAL ONLY';
        status.className = 'flight-ops-status ' + (shared ? 'shared' : 'local');
        status.title = shared
            ? 'Saved on the server: other controllers see these values.'
            : 'The shared board is unreachable, so these values are only in this browser.';
    }
}

export function applyPublishedAtisToGenerator(entry, parsed) {
    parsed = parsed || parsePublishedAtis(entry);
    const icao = String(parsed.airport || '').toUpperCase();
    if (icao && airportInfo[icao] && ctx.airportSelector.value !== icao) {
        ctx.airportSelector.value = icao;
        const dropdown = document.getElementById('airport-dropdown-app');
        if (dropdown) dropdown.value = icao;
        updateAirportSelector();
    }

    if (parsed.letter) {
        // The published letter IS the current information; the generator
        // produces the next one (see generateATIS).
        ctx.currentAtisCode = parsed.letter;
    }

    const matchedDep = applyRunwaySelection(document.getElementById('depRwy'), parsed.dep);
    const matchedArr = applyRunwaySelection(document.getElementById('arrRwy'), parsed.arr);

    const qnhInput = document.getElementById('qnh');
    if (qnhInput && parsed.qnhHpa) qnhInput.value = String(parsed.qnhHpa);

    generateATIS();

    const label = document.getElementById('copied-text');
    if (label) {
        const bits = [];
        if (parsed.letter) bits.push(`ATIS ${parsed.letter} was current`);
        if (matchedDep.length) bits.push(`DEP RWY ${matchedDep.join(' ')}`);
        if (matchedArr.length) bits.push(`ARR RWY ${matchedArr.join(' ')}`);
        if (parsed.qnhSource) bits.push(`QNH ${parsed.qnhSource}`);
        const missing = [];
        if (parsed.dep.length > matchedDep.length) missing.push(`dep runway(s) ${parsed.dep.join('/')} not in this field's runway list`);
        if (parsed.arr.length > matchedArr.length) missing.push(`arr runway(s) ${parsed.arr.join('/')} not in this field's runway list`);
        label.textContent = `Loaded from published ATIS: ${bits.join(' - ')}${missing.length ? `. Note: ${missing.join('; ')}.` : ''}`;
    }
}

export function loadApproachSVG(path, file, requestSeq = ctx.approachListRequestSeq) {
    fetch(assetUrl(`public/assets/maps/${path}/${file}`))
        .then(response => {
            if (!response.ok) throw new Error('Failed to load SVG: ' + response.status);
            return response.text();
        })
        .then(svgText => {
            // A response from a field the controller has already switched away
            // from must not append its chart to the new field's scope.
            if (requestSeq !== ctx.approachListRequestSeq) return;
            const temp = document.createElement('div');
            temp.innerHTML = svgText.trim();

            const importedSVG = temp.querySelector('svg');
            if (!importedSVG) throw new Error('No <svg> found in file');

            const svgId = 'approach-' + file.replace(/[^A-Za-z0-9_-]+/g, '_');
            // loadApproachList() may be called again when the same field is
            // reopened; never stack a second copy of the same published chart.
            if (document.getElementById(svgId)) return;
            // (9.1.0) Original plates keep their published SVG page/viewBox.
            const isTaxiways = /^TAXIWAYS\.svg$/i.test(file);
            importedSVG.id = svgId;
            importedSVG.classList.add('approach-path');
            importedSVG.style.pointerEvents = 'none';

            const svgContainer = document.getElementById('map-svg');
            if (!svgContainer) throw new Error('No map layer to draw the chart on');
            // ATASOFT: a TAXIWAYS overlay belongs to the ground drawing, not to
            // the approach drawing; use its placement kind so a future measured
            // offset cannot move it with the runway charts.
            const shift = chartOffsetTransform(path, isTaxiways ? 'ground' : 'approach');
            if (shift) {
                const wrap = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                wrap.setAttribute('class', 'chart-offset');
                wrap.dataset.icao = path;
                wrap.setAttribute('transform', shift);
                wrap.appendChild(importedSVG);
                svgContainer.appendChild(wrap);
            } else {
                svgContainer.appendChild(importedSVG);
            }

            // ATASOFT v6.1.3: approach and runway charts used to be appended
            // raw. The published artwork is black-on-white, so on this dark map
            // it was a nearly invisible tangle. Apply the same map treatment
            // as GROUND.svg AFTER the chart is connected, so its lettering can
            // be measured against the real scope scale. The taxiway overlay and
            // the 4 NM centreline get their own high-contrast pass.
            applyChartMapStyle(importedSVG);
            if (isTaxiways) applyTaxiwayChartStyle(importedSVG);
            else applyApproachChartStyle(importedSVG);
            setActiveChartSvg(importedSVG, isTaxiways
                ? { minPx: ctx.TAXIWAY_LABEL_MIN_PX, maxPx: ctx.TAXIWAY_LABEL_MAX_PX }
                : {});
        })
        .catch(err => {
            console.error(err);
            const container = document.getElementById('map-svg');
            container.innerHTML = `<p style="color:red;">Error loading SVG</p>`;
        });
}

export function openAirportOverview(icao) {
    const code = String(icao || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return;
    let atis = null;
    try { atis = getPublishedAtisFor(code); } catch (_) { atis = null; }
    if (!atis && code === String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase() && ctx.currentAtisCode) {
        atis = { airport: code, letter: ctx.currentAtisCode, content: '' };
    }
    openAirportPanel(code, {
        atis,
        controllers: ctx.atcData,
        onSelect: (selected) => {
            if (!ctx.airportSelector || !selected) return;
            ctx.airportSelector.value = selected;
            ctx.airportSelector.dispatchEvent(new Event('change'));
            try { window.dispatchEvent(new CustomEvent('atasoft:station', { detail: selected })); } catch (_) {}
        },
    });
}

export function refreshAirportOverview() {
    const code = getAirportPanelCode();
    if (!code) return;
    let atis = null;
    try { atis = getPublishedAtisFor(code) || null; } catch (_) { atis = null; }
    const station = String(ctx.airportSelector ? ctx.airportSelector.value : '').toUpperCase();
    if (!atis && code === station && ctx.currentAtisCode) {
        atis = { airport: code, letter: ctx.currentAtisCode, content: '' };
    }
    refreshAirportPanel({ atis, controllers: ctx.atcData });
}

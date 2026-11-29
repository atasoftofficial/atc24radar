// ATASOFT: runway threshold positions + true inbound headings, one entry
// per runway, keyed "ICAO-RUNWAY".
//
// GENERATED - do not hand-edit; run instead:
//     node tools/build-runway-thresholds.mjs
//
// Source: each airport's own published approach charts in
// public/assets/maps/<ICAO>/ (the ones the Approach Selector loads).
// They are drawn in the same world coordinate space as aircraft
// positions, and every "4NM Centerline" group in them is a real runway
// centreline: this file records where that centreline meets the runway
// (x, y - same units as aircraft position.x / 100, position.y / 100) and
// the course an arrival flies to land (hdg, the inbound course - the
// reciprocal of the direction the centreline runs outward).
//
// Why it matters: without a real threshold the app had to guess one at
// "airport reference + 0.6 NM along the runway heading", so a Centre
// route's approach/final legs (and the extended-centerline tool) did not
// lie on the published centreline. With these values they do - the route
// is built along exactly the line the chart draws.
//
// Airports whose charts carry no centreline keep the estimate and are
// reported as unverified in the UI (runway shown with a trailing "~").
// A runway can also still be calibrated by hand in the app (Approach
// Selector -> Calibration mode -> click the threshold); such a live value
// overrides this file until the page is reloaded.
export default {
    "IBLT-1": { x: -113.4, y: 178.9, hdg: 13.9 },
    "IBLT-19": { x: -111.6, y: 171.3, hdg: 193.9 },
    "IBTH-09": { x: 53.3, y: -45, hdg: 90 },
    "IBTH-27": { x: 61.8, y: -45, hdg: 270 },
    "IDCS-25": { x: -47.1, y: -450.3, hdg: 252.9 },
    "IDCS-7": { x: -51.1, y: -449.1, hdg: 72.9 },
    "IGAR-22": { x: -158.2, y: 231.4, hdg: 222.1 },
    "IGAR-4": { x: -168.6, y: 242.9, hdg: 42.1 },
    "IGRV-24": { x: -425.8, y: -32, hdg: 242 },
    "IGRV-6": { x: -437.3, y: -25.9, hdg: 62 },
    "IHEN-17": { x: 170.7, y: 408.7, hdg: 172 },
    "IHEN-35": { x: 171.6, y: 415.2, hdg: 352 },
    "IIAB-27": { x: 243.8, y: 407.6, hdg: 275 },
    "IIAB-9": { x: 220.3, y: 405.5, hdg: 95 },
    "IJAF-25": { x: 467.4, y: 0.4, hdg: 250.9 },
    "IJAF-7": { x: 455.6, y: 4.5, hdg: 70.9 },
    "ILAR-27": { x: 221.5, y: 319.8, hdg: 243.9 },
    "ILAR-6": { x: 203.6, y: 328.6, hdg: 63.9 },
    "ILKL-09": { x: 222.3, y: -165.1, hdg: 88.9 },
    "ILKL-27": { x: 229.5, y: -165.2, hdg: 268.9 },
    "IMLR-25": { x: -186.7, y: 144.7, hdg: 246 },
    "IMLR-7": { x: -202.3, y: 151.7, hdg: 66 },
    "IPAP-17": { x: 316.2, y: 333.9, hdg: 174.1 },
    "IPAP-35": { x: 318.2, y: 352.3, hdg: 354.1 },
    "IPPH-11": { x: 174.3, y: -207.3, hdg: 110.9 },
    "IPPH-15": { x: 176.4, y: -214.3, hdg: 150.9 },
    "IPPH-29": { x: 196.3, y: -198.8, hdg: 290.9 },
    "IPPH-33": { x: 186.2, y: -196.6, hdg: 330.9 },
    "IRFD-25C": { x: -12.8, y: 193.5, hdg: 247 },
    "IRFD-25L": { x: -20.2, y: 200.8, hdg: 247 },
    "IRFD-25R": { x: -25.4, y: 195.7, hdg: 247 },
    "IRFD-7C": { x: -31.3, y: 201.4, hdg: 67 },
    "IRFD-7L": { x: -43.1, y: 203.2, hdg: 67 },
    "IRFD-7R": { x: -40.1, y: 209.2, hdg: 67 },
    "ISAU-26": { x: -454.3, y: 274.8, hdg: 266.2 },
    "ISAU-8": { x: -467.9, y: 275.7, hdg: 86.2 },
    "ISCM-13": { x: 356.8, y: -53, hdg: 126.2 },
    "ISCM-31": { x: 364.8, y: -47.2, hdg: 306.2 },
    "ISKP-23": { x: 255.8, y: 130.5, hdg: 231.1 },
    "ISKP-5": { x: 253.1, y: 132.7, hdg: 51.1 },
    "ITKO-13": { x: -94.7, y: -337.4, hdg: 128.1 },
    "ITKO-2": { x: -70, y: -307.1, hdg: 20.1 },
    "ITKO-20": { x: -63, y: -326.3, hdg: 200.1 },
    "ITKO-31": { x: -73.9, y: -321, hdg: 308.1 },
    "ITRC-18": { x: -21.3, y: 300, hdg: 180.3 },
    "ITRC-36": { x: -21.4, y: 307.1, hdg: 0.3 },
    "IZOL-10": { x: 435, y: 29.2, hdg: 106 },
    "IZOL-28": { x: 460.2, y: 36.4, hdg: 286 },
};

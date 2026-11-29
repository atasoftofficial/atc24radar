// ATASOFT: manual photo overrides for the aircraft panel's reference-photo
// block - one entry for every aircraft type code this project knows about
// (all 89 values in AcftTypeMap.js, including the ones AircraftWikiMap.js
// has no Wikipedia article for).
//
// How this is used (see loadAircraftReferencePhoto in main.js): for a given
// type, the panel checks THIS file first. A filled-in `src` wins and is used
// directly, no network fetch. An empty `src` falls back to the Wikipedia
// photo in AircraftWikiMap.js, if that type has one there. If neither has
// anything, the photo block just stays hidden for that type - same as any
// other "no data" case in this panel.
//
// To fill one in: paste a direct, already-hosted image URL (ends in
// .jpg/.png/.webp/etc - not a page that merely shows one) as `src`. Use
// `creditText` for whatever the photo's licence actually requires (a
// photographer name, "CC BY-SA", a source site) - leave it "" to show no
// credit line at all. Five codes have no Wikipedia fallback at all and so
// show nothing until filled in here: GRND (ground service vehicles - no
// single real-world equivalent), ZZZZ (this project's own catch-all code,
// bundles unrelated things under one value), PARA, SLEI and ULAC (no one
// confident real-world match - see AircraftWikiMap.js's header for why).
export default {
    A10:  { src: "", creditText: "" },
    A225: { src: "", creditText: "" },
    A320: { src: "", creditText: "" },
    A332: { src: "", creditText: "" },
    A333: { src: "", creditText: "" },
    A343: { src: "", creditText: "" },
    A359: { src: "", creditText: "" },
    A388: { src: "", creditText: "" },
    A3ST: { src: "", creditText: "" },
    AN22: { src: "", creditText: "" },
    AT76: { src: "", creditText: "" },
    B1:   { src: "", creditText: "" },
    B2:   { src: "", creditText: "" },
    B29:  { src: "", creditText: "" },
    B412: { src: "", creditText: "" },
    B703: { src: "", creditText: "" },
    B722: { src: "", creditText: "" },
    B737: { src: "", creditText: "" },
    B738: { src: "", creditText: "" },
    B742: { src: "", creditText: "" },
    B744: { src: "", creditText: "" },
    B752: { src: "", creditText: "" },
    B762: { src: "", creditText: "" },
    B763: { src: "", creditText: "" },
    B77L: { src: "", creditText: "" },
    B77W: { src: "", creditText: "" },
    B789: { src: "", creditText: "" },
    BALL: { src: "", creditText: "" },
    BCS1: { src: "", creditText: "" },
    BE20: { src: "", creditText: "" },
    BLCF: { src: "", creditText: "" },
    C130: { src: "", creditText: "" },
    C135: { src: "", creditText: "" },
    C17:  { src: "", creditText: "" },
    C172: { src: "", creditText: "" },
    C182: { src: "", creditText: "" },
    C208: { src: "", creditText: "" },
    C30J: { src: "", creditText: "" },
    C402: { src: "", creditText: "" },
    CONC: { src: "", creditText: "" },
    CORS: { src: "", creditText: "" },
    CRJ7: { src: "", creditText: "" },
    DA50: { src: "", creditText: "" },
    DH8D: { src: "", creditText: "" },
    DHC6: { src: "", creditText: "" },
    DR1:  { src: "", creditText: "" },
    E190: { src: "", creditText: "" },
    E300: { src: "", creditText: "" },
    E3TF: { src: "", creditText: "" },
    EC35: { src: "", creditText: "" },
    EUFI: { src: "", creditText: "" },
    F14:  { src: "", creditText: "" },
    F15:  { src: "", creditText: "" },
    F16:  { src: "", creditText: "" },
    F18S: { src: "", creditText: "" },
    F22:  { src: "", creditText: "" },
    F35:  { src: "", creditText: "" },
    F4:   { src: "", creditText: "" },
    GRND: { src: "", creditText: "" }, // no Wikipedia fallback - fill in or leave hidden
    H47:  { src: "", creditText: "" },
    H60:  { src: "", creditText: "" },
    HAR:  { src: "", creditText: "" },
    HAWK: { src: "", creditText: "" },
    HURI: { src: "", creditText: "" },
    J3:   { src: "", creditText: "" },
    L101: { src: "", creditText: "" },
    LJ45: { src: "", creditText: "" },
    LTNG: { src: "", creditText: "" },
    MD11: { src: "", creditText: "" },
    MD90: { src: "", creditText: "" },
    MG15: { src: "", creditText: "" },
    P28A: { src: "", creditText: "" },
    P38:  { src: "", creditText: "" },
    P51:  { src: "", creditText: "" },
    P8:   { src: "", creditText: "" },
    PARA: { src: "", creditText: "" }, // no Wikipedia fallback - fill in or leave hidden
    S92:  { src: "", creditText: "" },
    SB39: { src: "", creditText: "" },
    SF50: { src: "", creditText: "" },
    SHIP: { src: "", creditText: "" },
    SLEI: { src: "", creditText: "" }, // no Wikipedia fallback - fill in or leave hidden
    SR71: { src: "", creditText: "" },
    SU27: { src: "", creditText: "" },
    SU57: { src: "", creditText: "" },
    ULAC: { src: "", creditText: "" }, // no Wikipedia fallback - fill in or leave hidden
    VULC: { src: "", creditText: "" },
    WF:   { src: "", creditText: "" },
    ZERO: { src: "", creditText: "" },
    ZZZZ: { src: "", creditText: "" }, // no Wikipedia fallback - fill in or leave hidden
};

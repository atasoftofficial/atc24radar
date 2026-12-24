// Radar entry point. The former monolithic src/main.js is split into feature modules:
// panel, badge, telemetry, hover, toast, drawer, split, radarCore and radarBoot.
// Shared state lives in radarContext.js (ctx); feature modules export their own functions.
import './panel.js?v=1';
import './badge.js?v=1';
import './telemetry.js?v=1';
import './hover.js?v=1';
import './toast.js?v=1';
import './drawer.js?v=1';
import './split.js?v=1';
import './radarCore.js?v=1';
import './radarBoot.js?v=1';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const families = {
    app: ['app.cpp', 'app_helpers.cpp', 'app_state.cpp', 'app_net.cpp', 'app_frame.cpp', 'app_audio.cpp', 'app_alerts.cpp', 'app_notifications.cpp', 'app_actions.cpp', 'app_input.cpp', 'app_panels.cpp'],
    pages: ['pages.cpp', 'pages_helpers.cpp', 'pages_panels.cpp', 'pages_overlays.cpp', 'pages_settings.cpp', 'pages_pane_board.cpp', 'pages_pane_planner.cpp', 'pages_pane_desk.cpp', 'pages_pane_tools.cpp', 'pages_ground.cpp'],
    radar: ['radar.cpp', 'radar_data.cpp', 'radar_geo.cpp', 'radar_scope.cpp', 'radar_traffic.cpp', 'radar_flightplan.cpp', 'radar_panel.cpp']
};

export function cppSource(family) {
    const files = families[family];
    if (!files) throw new Error('unknown cpp family: ' + family);
    return files.map((name) => fs.readFileSync(path.join(root, 'desktop', 'src', name), 'utf8')).join('\n');
}

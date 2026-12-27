import { createDefaultGameSettings } from '../data/catalog';
import type { GameState } from '../types';

function toggleRow(path: string, label: string, desc: string, checked: boolean): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:12px;">
    <div>
      <div style="font-weight:700;font-size:13px;">${label}</div>
      <div class="text-muted" style="font-size:11px;">${desc}</div>
    </div>
    <input type="checkbox" ${checked ? 'checked' : ''} data-setting-toggle="${path}" style="width:18px;height:18px;cursor:pointer;">
  </div>`;
}

function selectRow(path: string, label: string, desc: string, value: string, options: Array<[string, string]>): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:12px;">
    <div>
      <div style="font-weight:700;font-size:13px;">${label}</div>
      <div class="text-muted" style="font-size:11px;">${desc}</div>
    </div>
    <select class="form-control" style="max-width:190px;" data-setting-select="${path}">
      ${options.map(([v, t]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${t}</option>`).join('')}
    </select>
  </div>`;
}

function rangeRow(path: string, label: string, desc: string, value: number, min: number, max: number, step: number, unit = ''): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:12px;">
    <div>
      <div style="font-weight:700;font-size:13px;">${label} <span class="mono" style="color:var(--primary-blue);">(${value}${unit})</span></div>
      <div class="text-muted" style="font-size:11px;">${desc}</div>
    </div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-setting-range="${path}" style="width:150px;cursor:pointer;">
  </div>`;
}

export function renderSettingsTab(s: GameState): string {
  const st = s.settings ?? createDefaultGameSettings();
  return `<div class="workspace-pad">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
      <div>
        <h2 style="margin:0;">⚙️ Game Settings (31 Options)</h2>
        <div class="text-muted" style="font-size:12px;">All preferences persist in your save file across reloads.</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn btn-sm" data-action="gfx-preset" data-preset="low">Low</button>
        <button class="btn btn-sm" data-action="gfx-preset" data-preset="balanced">Balanced</button>
        <button class="btn btn-sm btn-primary" data-action="gfx-preset" data-preset="high">High</button>
        <button class="btn btn-sm btn-danger" data-action="reset-settings">Reset Defaults</button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;">
      <div class="panel-card">
        <h3>🎨 Visuals &amp; Textures</h3>
        ${selectRow('gfx.preset', 'Graphics Quality Preset', 'Master preset that adjusts textures, traffic, and VFX together.', st.gfx.preset, [['low', 'Low (Fast)'], ['balanced', 'Balanced'], ['high', 'High (All VFX)']])}
        ${toggleRow('gfx.buildingTierTextures', 'Building Tier Textures (T1–T6)', 'Render distinct architectural badges and trim per building level tier.', st.gfx.buildingTierTextures)}
        ${toggleRow('gfx.groundTileEvolution', 'Ground Tile Evolution', 'Evolve plot ground tiles from dirt → concrete → high-tech campus.', st.gfx.groundTileEvolution)}
        ${toggleRow('gfx.constructionScaffolding', 'Construction Scaffolding & Crane', 'Show scaffolding overlay and crane on plots under construction.', st.gfx.constructionScaffolding)}
        ${toggleRow('gfx.tierTransitionVfx', 'Tier-Up Flash & Dust VFX', 'Trigger celebratory flash & dust effect when crossing T2–T6.', st.gfx.tierTransitionVfx)}
        ${toggleRow('gfx.abundanceOverlays', 'Abundance Rich / Depleted Overlays', 'Highlight ≥95% rich veins and <40% depleted sites on campus map.', st.gfx.abundanceOverlays)}
        ${toggleRow('gfx.robotSkinOverlay', 'Robot Retrofit Skin Overlay', 'Display gleaming automation badge when robots are installed.', st.gfx.robotSkinOverlay)}
      </div>

      <div class="panel-card">
        <h3>🏙️ Living Campus Map</h3>
        ${selectRow('map.dayNightMode', 'Day / Night Lighting Cycle', 'Tint campus lighting with UTC simulation hour or lock Day/Night.', st.map.dayNightMode, [['auto', 'Auto (UTC Hour)'], ['day', 'Always Day'], ['night', 'Always Night']])}
        ${selectRow('map.trafficDensity', 'Logistics Mini-Traffic', 'Animated delivery trucks/drones moving between plots.', st.map.trafficDensity, [['off', 'Off'], ['low', 'Low'], ['high', 'High']])}
        ${toggleRow('map.weatherAtmosphere', 'Economy-Phase Atmosphere', 'Subtle rain/fog in Recession, warm sun glow in Boom.', st.map.weatherAtmosphere)}
        ${rangeRow('map.weatherIntensity', 'Atmosphere Intensity', 'Strength of economy-phase weather overlay.', st.map.weatherIntensity, 0, 1, 0.05)}
        ${toggleRow('map.allowDragRearrange', 'Drag-to-Rearrange Plots (Cosmetic)', 'Drag buildings to reorder campus plots (zero bonuses).', st.map.allowDragRearrange)}
        ${toggleRow('map.showZoneLabels', 'Campus Row Zone Labels', 'Show cosmetic sector banner labels above each campus row.', st.map.showZoneLabels)}
        ${toggleRow('map.inspectorMicroViews', 'Inspector Interior Micro-Views', 'Show live animated interior cutaway inside plot inspector.', st.map.inspectorMicroViews)}
        ${toggleRow('map.showMilestoneStatues', 'Milestone Statues & Trophies', 'Display unlocked milestone monuments around campus.', st.map.showMilestoneStatues)}
      </div>

      <div class="panel-card">
        <h3>⚡ Gameplay &amp; Economy</h3>
        ${selectRow('gameplay.disruptionFrequency', 'Market Disruption Frequency', 'How often dynamic shocks & windfalls occur.', st.gameplay.disruptionFrequency, [['off', 'Off'], ['normal', 'Normal'], ['high', 'High']])}
        ${toggleRow('gameplay.standingOrdersAutoRenew', 'Standing Orders Auto-Renew', 'Automatically execute enabled daily B2B standing orders.', st.gameplay.standingOrdersAutoRenew)}
        ${selectRow('gameplay.restockSourcePriority', 'Quick Restock Priority', 'Preferred sourcing rule for one-click input restock.', st.gameplay.restockSourcePriority, [['exchange_first', 'Exchange Spot'], ['cheapest', 'Cheapest Bid']])}
        ${selectRow('gameplay.accountingDiffDefaultMode', 'Default Accounting Diff Mode', 'Initial comparison view in HQ Accounting.', st.gameplay.accountingDiffDefaultMode, [['today_vs_yesterday', 'Today vs Yesterday'], ['today_vs_7d', 'Today vs 7d Avg'], ['by_stream', 'By Revenue Stream']])}
      </div>

      <div class="panel-card">
        <h3>📈 Timeline, History &amp; QoL</h3>
        ${toggleRow('timeline.recordingEnabled', 'Record Growth Timeline', 'Capture daily Company Value snapshots for scrub-bar replay.', st.timeline.recordingEnabled)}
        ${rangeRow('timeline.snapshotIntervalHours', 'Snapshot Interval', 'Game hours between timeline recordings.', st.timeline.snapshotIntervalHours, 1, 24, 1, 'h')}
        ${rangeRow('timeline.maxSnapshots', 'Max Stored Snapshots', 'Maximum historical entries kept in save.', st.timeline.maxSnapshots, 30, 365, 10)}
        ${toggleRow('qol.eventPopupsEnabled', 'Disruption Event Popups', 'Show toast alerts when dynamic market disruptions start.', st.qol.eventPopupsEnabled)}
        ${toggleRow('qol.offlineBriefingEnabled', 'Offline Catch-Up Briefing Modal', 'Display executive summary after returning from away.', st.qol.offlineBriefingEnabled)}
        ${selectRow('qol.offlineBriefingMinMinutes', 'Offline Briefing Minimum Away', 'Minimum real-time minutes away to show catch-up modal.', String(st.qol.offlineBriefingMinMinutes), [['5', '5 minutes'], ['30', '30 minutes'], ['120', '2 hours']])}
        ${toggleRow('qol.keyboardShortcutsEnabled', 'Keyboard Shortcuts', '1–9 plot select, Tab cycle, E/C/W/S tabs, Esc close.', st.qol.keyboardShortcutsEnabled)}
        ${toggleRow('qol.priceAlertSoundMuted', 'Mute Price Alert Sound', 'Silence chime when smart price alerts trigger.', st.qol.priceAlertSoundMuted)}
        ${toggleRow('qol.priceAlertsEnabled', 'Smart Price Alerts Active', 'Enable Exchange target price monitoring.', st.qol.priceAlertsEnabled)}
      </div>

      <div class="panel-card">
        <h3>🧮 Simulator Defaults</h3>
        ${selectRow('sim.defaultPriceSource', 'Default Price Source', 'Initial price assumption in SIM-02 Build calculator.', st.sim.defaultPriceSource, [['live', 'Live Exchange'], ['base', 'Base Reference'], ['custom', 'Custom Multiplier']])}
        ${toggleRow('sim.defaultIncludeTransport', 'Include Transport Estimates', 'Factor transport unit notes into simulator outputs.', st.sim.defaultIncludeTransport)}
        ${toggleRow('sim.persistLastScenario', 'Persist Last Scenario', 'Remember last simulated product & target building in save.', st.sim.persistLastScenario)}
      </div>
    </div>
  </div>`;
}

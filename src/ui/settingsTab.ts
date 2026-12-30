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

function rangeRow(path: string, label: string, desc: string, value: number, min: number, max: number, step: number, display?: string): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:12px;">
    <div>
      <div style="font-weight:700;font-size:13px;">${label} <span class="mono" style="color:var(--primary-blue);">(${display ?? value})</span></div>
      <div class="text-muted" style="font-size:11px;">${desc}</div>
    </div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-setting-range="${path}" style="width:150px;cursor:pointer;">
  </div>`;
}

function numberRow(path: string, label: string, desc: string, value: number, min: number, max: number, step: number): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:12px;">
    <div>
      <div style="font-weight:700;font-size:13px;">${label}</div>
      <div class="text-muted" style="font-size:11px;">${desc}</div>
    </div>
    <input type="number" class="form-control mono" min="${min}" max="${max}" step="${step}" value="${value}" data-setting-number="${path}" style="max-width:130px;">
  </div>`;
}

export function renderSettingsTab(s: GameState): string {
  const def = createDefaultGameSettings();
  const st = s.settings ?? def;
  const simcalc = st.simcalc ?? def.simcalc!;
  const qualityPreset = st.gfx.qualityPreset ?? st.gfx.preset ?? 'balanced';
  const disruptionFreq = st.sim.disruptionFrequency ?? st.gameplay.disruptionFrequency ?? 'normal';
  const disruptionSeverity = st.sim.disruptionSeverity ?? 1;
  const restockPriority = st.qol.restockSourcePriority ?? st.gameplay.restockSourcePriority ?? 'cheapest';
  const restockConfirmAbove = st.qol.restockConfirmAboveUsd ?? 10000;
  const smartAlertsEnabled = (st.qol.smartAlertsEnabled ?? st.qol.priceAlertsEnabled) !== false;
  const smartAlertSound = st.qol.smartAlertSound !== undefined ? st.qol.smartAlertSound : st.qol.priceAlertSoundMuted !== true;
  const diffMode = st.qol.accountingDiffDefaultMode ?? st.gameplay.accountingDiffDefaultMode ?? 'today_vs_yesterday';
  const simPriceSource = simcalc.defaultPriceSource ?? st.sim.defaultPriceSource ?? 'live';

  const normalizedDisruptionFreq =
    disruptionFreq === 'high' ? 'frequent' : disruptionFreq === 'off' ? 'rare' : disruptionFreq;
  const normalizedRestockPriority =
    restockPriority === 'exchange_first' ? 'exchange' : restockPriority;
  const normalizedDiffMode =
    diffMode === 'avg_7d' ? 'today_vs_7d' : diffMode;

  return `<div class="workspace-pad">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
      <div>
        <h2 style="margin:0;">Game Settings (31 Spec Options)</h2>
        <div class="text-muted" style="font-size:12px;">All preferences persist in your save file across reloads.</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn btn-sm" data-action="gfx-preset" data-preset="low">Low</button>
        <button class="btn btn-sm" data-action="gfx-preset" data-preset="balanced">Balanced</button>
        <button class="btn btn-sm btn-primary" data-action="gfx-preset" data-preset="high">High</button>
        <button class="btn btn-sm btn-danger" data-action="reset-settings">Reset Defaults</button>
      </div>
    </div>

    <div class="panel-card" style="margin-bottom:12px;border-left:4px solid var(--primary-blue);">
      <h3 style="margin-bottom:4px;">Display Mode</h3>
      ${toggleRow('qol.mobileMode', 'Mobile Mode (Compact Layout)', 'Switch to the portrait mobile interface with bottom navigation, full-screen drawer, floating building inspector, and compact upgrade modal.', Boolean(st.qol.mobileMode))}
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;">
      <div class="panel-card">
        <h3>Visuals &amp; Textures</h3>
        ${selectRow('gfx.qualityPreset', 'Graphics Quality Preset', 'Master preset that adjusts textures, traffic, and VFX together.', qualityPreset, [['low', 'Low (2D Static)'], ['balanced', 'Balanced'], ['high', 'High (All VFX)']])}
        ${toggleRow('gfx.buildingTierTextures', '6-Tier Building Textures (T1–T6)', 'Render distinct architectural badges and trim per building level tier.', st.gfx.buildingTierTextures)}
        ${toggleRow('gfx.groundTileEvolution', 'Ground / Biome Evolution', 'Evolve plot ground tiles from dirt → concrete → high-tech campus.', st.gfx.groundTileEvolution)}
        ${toggleRow('gfx.tierTransitionVfx', 'Scaffolding & Tier-Up VFX', 'Trigger scaffolding and celebratory flash/dust effects when crossing T2–T6.', st.gfx.tierTransitionVfx)}
        ${toggleRow('gfx.abundanceOverlays', 'Abundance Depletion Overlays', 'Highlight ≥95% rich veins and <40% depleted sites on campus map.', st.gfx.abundanceOverlays)}
        ${toggleRow('gfx.robotSkinOverlay', 'Robot Retrofit Skin', 'Display gleaming automation badge when robots are installed.', st.gfx.robotSkinOverlay)}
        ${toggleRow('gfx.constructionScaffolding', 'Construction Scaffolding & Crane', 'Show scaffolding overlay and crane on plots under construction.', st.gfx.constructionScaffolding)}
      </div>

      <div class="panel-card">
        <h3>Living Campus Map</h3>
        ${selectRow('map.dayNightMode', 'Day / Night Cycle', 'Tint campus lighting with UTC simulation hour or lock Day/Night.', st.map.dayNightMode, [['auto', 'Auto (UTC)'], ['day', 'Always Day'], ['night', 'Always Night'], ['off', 'Off']])}
        ${selectRow('map.trafficDensity', 'Mini-Traffic & Logistics', 'Animated delivery trucks/drones moving between plots.', st.map.trafficDensity, [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}
        ${toggleRow('map.weatherAtmosphere', 'Economy-Phase Weather', 'Subtle rain/fog in Recession, warm sun glow in Boom.', st.map.weatherAtmosphere)}
        ${rangeRow('map.weatherIntensity', 'Weather Effect Intensity', 'Opacity/particle density of economy-phase weather overlay.', st.map.weatherIntensity, 0, 1, 0.05, `${Math.round(st.map.weatherIntensity * 100)}%`)}
        ${toggleRow('map.allowDragRearrange', 'Drag-to-Rearrange Plots', 'Drag buildings freely on campus grid (zero adjacency bonus).', st.map.allowDragRearrange)}
        ${toggleRow('map.inspectorMicroViews', 'Interior Micro-View Animations', 'Show live animated interior cutaway inside plot inspector.', st.map.inspectorMicroViews)}
        ${toggleRow('map.showMilestoneStatues', 'Show Milestone Statues', 'Display unlocked milestone monuments around campus perimeter.', st.map.showMilestoneStatues)}
        ${toggleRow('map.showZoneLabels', 'Campus Row Zone Labels', 'Show cosmetic sector banner labels above each campus row.', st.map.showZoneLabels)}
      </div>

      <div class="panel-card">
        <h3>Gameplay &amp; Economy</h3>
        ${toggleRow('sim.disruptionsEnabled', 'Supply-Chain Disruption Events', 'Enable 12–48h global events (Port Strike, Shortage, Holiday Rush).', st.sim.disruptionsEnabled !== false)}
        ${selectRow('sim.disruptionFrequency', 'Event Frequency', 'Cooldown between disruption events (Rare ~14d, Normal ~7d, Frequent ~3d).', normalizedDisruptionFreq, [['rare', 'Rare (~14d)'], ['normal', 'Normal (~7d)'], ['frequent', 'Frequent (~3d)']])}
        ${rangeRow('sim.disruptionSeverity', 'Event Impact Scale', 'Multiplies event modifier deltas (25% – 150%).', disruptionSeverity, 0.25, 1.5, 0.05, `${Math.round(disruptionSeverity * 100)}%`)}
        ${toggleRow('sim.standingOrdersEnabled', 'Contract Standing Orders', 'Allow auto-renewing daily B2B contracts with optional penalties.', st.sim.standingOrdersEnabled !== false)}
        ${toggleRow('sim.standingOrderAutoPayPenalty', 'Auto-Enforce Missed Delivery Penalty', 'Auto-deduct penalty and log transaction when a standing order is missed.', st.sim.standingOrderAutoPayPenalty !== false)}
        ${toggleRow('qol.eventPopupsEnabled', 'Disruption Event Popups', 'Show toast alerts when dynamic market disruptions start.', st.qol.eventPopupsEnabled)}
      </div>

      <div class="panel-card">
        <h3>Timeline &amp; History</h3>
        ${toggleRow('timeline.recordingEnabled', 'Record Empire Growth Timeline', 'Capture Company Value snapshots for replay scrub-bar.', st.timeline.recordingEnabled)}
        ${selectRow('timeline.snapshotIntervalHours', 'Snapshot Interval (Game Hours)', 'Balances replay smoothness against localStorage save size.', String(st.timeline.snapshotIntervalHours), [['6', '6h'], ['12', '12h'], ['24', '24h'], ['72', '72h']])}
        ${numberRow('timeline.maxSnapshots', 'Max Stored Snapshots', 'Prunes oldest snapshots beyond cap (30 – 365).', st.timeline.maxSnapshots, 30, 365, 5)}
      </div>

      <div class="panel-card">
        <h3>QoL &amp; Alerts</h3>
        ${selectRow('qol.restockSourcePriority', 'One-Click Restock Source', 'Preferred sourcing rule for the Restock Missing Inputs button.', normalizedRestockPriority, [['cheapest', 'Cheapest Overall'], ['exchange', 'Exchange Only'], ['contracts', 'Contracts Only']])}
        ${numberRow('qol.restockConfirmAboveUsd', 'Restock Confirmation Threshold ($)', 'Prompt before one-click restock spends above threshold ($0 = always).', restockConfirmAbove, 0, 1000000, 500)}
        ${toggleRow('qol.smartAlertsEnabled', 'Smart Price Alerts', 'Evaluate player ticker rules (price thresholds) on market updates.', smartAlertsEnabled)}
        ${toggleRow('qol.smartAlertSound', 'Alert Notification Sound', 'Play audio chime when a smart alert rule triggers.', smartAlertSound)}
        ${selectRow('qol.accountingDiffDefaultMode', 'Accounting Diff Default View', 'Initial comparison view inside HQ Accounting Diff tab.', normalizedDiffMode, [['today_vs_yesterday', 'Today vs Yesterday'], ['today_vs_7d', 'Last 7d Avg'], ['by_stream', 'By Revenue Stream']])}
        ${selectRow('qol.offlineBriefingMinMinutes', 'Offline Catch-Up Min Away Time', 'Minimum offline duration before showing catch-up card on reload.', String(st.qol.offlineBriefingMinMinutes), [['5', '5 min'], ['15', '15 min'], ['60', '1 hour'], ['0', 'Off']])}
        ${toggleRow('qol.keyboardShortcutsEnabled', 'Keyboard Shortcuts', '1–9 plot select, Tab cycle, E/C/W/S tabs, Esc close.', st.qol.keyboardShortcutsEnabled)}
        ${toggleRow('qol.offlineBriefingEnabled', 'Offline Catch-Up Briefing Modal', 'Display executive summary after returning from away.', st.qol.offlineBriefingEnabled)}
      </div>

      <div class="panel-card">
        <h3>Simulator Defaults</h3>
        ${selectRow('simcalc.defaultPriceSource', 'Default Input Price Source', 'Initial pricing basis for Production Chain & Build Cost Simulator.', simPriceSource, [['live', 'Live Market'], ['base', 'Base Price'], ['warehouse_avg', 'Warehouse Avg Cost'], ['custom', 'Custom']])}
        ${toggleRow('simcalc.includeAoDefault', 'Include Current Company AO', 'Pre-fill simulator AO% and Executive skills from live GameState.', simcalc.includeAoDefault)}
        ${toggleRow('simcalc.autoSaveLastScenario', 'Remember Last Simulator Setup', 'Save last selected building, level range, and recipe tree across reloads.', simcalc.autoSaveLastScenario)}
      </div>

      <div class="panel-card">
        <h3>Classic Parity Rules</h3>
        ${toggleRow('gameplay.classicNoStandardUpkeep', 'No Standard Building Upkeep', 'Classic rule: skip daily upkeep on non-recreation buildings at 00:00 UTC.', st.gameplay.classicNoStandardUpkeep !== false)}
        ${toggleRow('gameplay.restaurantFoodSpoilage', 'Restaurant Food Spoilage (0.25%/hr)', 'Enable hourly spoilage of unconsumed restaurant food stock.', st.gameplay.restaurantFoodSpoilage !== false)}
        ${toggleRow('gameplay.allowProductionQueue', 'Allow Multi-Job Production Queue', 'Off by default in Classic (except Launch Pad rockets).', Boolean(st.gameplay.allowProductionQueue))}
        ${toggleRow('gameplay.allowLegacyQualityResearch', 'Allow Timed Legacy Quality Research', 'Off by default in Classic (use instant patent rolling instead).', Boolean(st.gameplay.allowLegacyQualityResearch))}
        ${toggleRow('gameplay.allowResearchAutoBuy', 'Allow Auto-Buying Missing RP', 'Off by default in Classic (must hold Research Points in warehouse).', Boolean(st.gameplay.allowResearchAutoBuy))}
        ${toggleRow('gameplay.allowBondSecondaryResale', 'Allow Secondary Bond Resale', 'Off by default in Classic (hold bonds until maturity/call).', Boolean(st.gameplay.allowBondSecondaryResale))}
        ${toggleRow('gameplay.allowRobotToggle', 'Allow Free Robot On/Off Toggle', 'Off by default in Classic (remove robots instead of toggling).', Boolean(st.gameplay.allowRobotToggle))}
      </div>
    </div>
  </div>`;
}

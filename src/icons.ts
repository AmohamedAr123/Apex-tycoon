import { BUILDINGS, RESOURCES } from './data/catalog';
import type { BuildingType, ResourceId } from './types';

export function buildingIconSvg(type: BuildingType, size = 22): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  switch (type) {
    case 'reservoir':
      return `<svg ${s} style="color:#38bdf8"><path d="M12 3C12 3 6 10 6 14a6 6 0 0 0 12 0c0-4-6-11-6-11z"/><path d="M9 15.5a3 3 0 0 0 3 2.5"/></svg>`;
    case 'farm':
      return `<svg ${s} style="color:#10b981"><path d="M3 20h18"/><path d="M5 20V11l7-5 7 5v9"/><path d="M9 20v-5h6v5"/><path d="M12 6v4"/></svg>`;
    case 'plantation':
    case 'forest_nursery':
      return `<svg ${s} style="color:#4ade80"><path d="M4 20h16"/><path d="M5 20v-7a7 7 0 0 1 14 0v7"/><path d="M12 6v14"/><path d="M8 14c1.5-1 3-1 4 0 1-1 2.5-1 4 0"/></svg>`;
    case 'mill':
    case 'factory':
    case 'refinery':
    case 'concrete_plant':
    case 'construction_factory':
      return `<svg ${s} style="color:#f59e0b"><path d="M3 20h18"/><path d="M4 20v-9l5 3v-3l5 3V8h6v12"/><path d="M16 4v4"/><path d="M19 5v3"/></svg>`;
    case 'power_plant':
      return `<svg ${s} style="color:#facc15"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
    case 'mine':
    case 'quarry':
    case 'oil_rig':
      return `<svg ${s} style="color:#94a3b8"><path d="M3 20h18"/><path d="M5 20L12 5l7 15"/><path d="M9 14h6"/></svg>`;
    case 'aerospace_electronics':
    case 'aerospace_factory':
    case 'hangar':
    case 'propulsion_factory':
    case 'vertical_integration_facility':
    case 'launch_pad':
      return `<svg ${s} style="color:#818cf8"><path d="M12 2c3 3 4 7 4 11l2 3-4-1-2 4-2-4-4 1 2-3c0-4 1-8 4-11z"/><circle cx="12" cy="10" r="1.5"/></svg>`;
    case 'car_factory':
    case 'car_dealership':
      return `<svg ${s} style="color:#f43f5e"><path d="M5 17h14v-5l-2-4H7l-2 4v5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>`;
    case 'electronics_factory':
    case 'electronics_store':
      return `<svg ${s} style="color:#22d3ee"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>`;
    case 'grocery':
    case 'fashion_store':
    case 'hardware_store':
    case 'gas_station':
    case 'restaurant':
    case 'sales_offices':
      return `<svg ${s} style="color:#f472b6"><path d="M3 9l2-5h14l2 5"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/><path d="M10 20v-5h4v5"/></svg>`;
    case 'rd_lab':
    case 'automotive_rd':
    case 'breeding_laboratory':
    case 'chemistry_laboratory':
    case 'fashion_design':
    case 'kitchen':
    case 'physics_laboratory':
    case 'plant_research_center':
    case 'software_rd':
      return `<svg ${s} style="color:#a78bfa"><path d="M9 3h6"/><path d="M10 3v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M8 15h8"/></svg>`;
    case 'lake':
    case 'park':
    case 'temple':
      return `<svg ${s} style="color:#22c55e"><path d="M12 3l6 8h-3l4 6H5l4-6H6l6-8z"/><path d="M12 17v4"/></svg>`;
    case 'bank':
      return `<svg ${s} style="color:#06b6d4"><path d="M3 10h18L12 4 3 10z"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8M3 18h18"/></svg>`;
    case 'academy':
      return `<svg ${s} style="color:#38bdf8"><path d="M2 10l10-5 10 5-10 5-10-5z"/><path d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5"/></svg>`;
    default: {
      const def = BUILDINGS[type];
      const color = def?.color ?? '#38bdf8';
      if (def?.category === 'Seasonal') {
        return `<svg ${s} style="color:#f59e0b"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.5 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
      }
      return `<svg ${s} style="color:${color}"><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M9 20v-5h6v5"/><path d="M8 10h2M14 10h2"/></svg>`;
    }
  }
}

export function resourceIconSvg(id: ResourceId, size = 18): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  switch (id) {
    case 'water':
      return `<svg ${s} style="color:#38bdf8"><path d="M12 3s6 6.5 6 11a6 6 0 1 1-12 0c0-4.5 6-11 6-11z"/></svg>`;
    case 'power':
      return `<svg ${s} style="color:#facc15"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
    case 'seeds':
      return `<svg ${s} style="color:#a3e635"><path d="M12 20V9"/><path d="M12 13c-4 0-6-3-6-6 3 0 6 2 6 6z"/><path d="M12 11c4 0 6-3 6-6-3 0-6 2-6 6z"/></svg>`;
    case 'grain':
      return `<svg ${s} style="color:#fbbf24"><path d="M12 21V3"/><path d="M12 7l4-2m-4 5l4-2m-4 5l4-2M12 7L8 5m4 5L8 8m4 5l-4-2"/></svg>`;
    case 'apples':
      return `<svg ${s} style="color:#fb7185"><path d="M12 7c2.5-1.5 6 0 6 5 0 4.5-2.5 8-6 8s-6-3.5-6-8c0-5 3.5-6.5 6-5z"/><path d="M12 7V3m0 1c2 0 3-1 3-1"/></svg>`;
    case 'oranges':
      return `<svg ${s} style="color:#fb923c"><circle cx="12" cy="13" r="7"/><path d="M12 6V3m0 2c2 0 3.5-1 3.5-1"/></svg>`;
    case 'grapes':
      return `<svg ${s} style="color:#c084fc"><circle cx="9" cy="11" r="2.2"/><circle cx="15" cy="11" r="2.2"/><circle cx="12" cy="15" r="2.2"/><circle cx="12" cy="19" r="2"/><path d="M12 8V4m0 1h3"/></svg>`;
    case 'coffee_beans':
      return `<svg ${s} style="color:#d97706"><ellipse cx="12" cy="12" rx="5.5" ry="7.5" transform="rotate(-25 12 12)"/><path d="M9 6.5c2 3.5 4 7.5 6 11"/></svg>`;
    case 'sugar_cane':
      return `<svg ${s} style="color:#4ade80"><path d="M8 20L16 4"/><path d="M10 16l4 2m-2-6l4 2m-4-6l4 2"/></svg>`;
    case 'cocoa':
      return `<svg ${s} style="color:#ca8a04"><ellipse cx="12" cy="12" rx="7" ry="5" transform="rotate(-30 12 12)"/><path d="M7 15l10-6"/></svg>`;
    case 'flour':
      return `<svg ${s} style="color:#fde68a"><path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V5h6v3"/><path d="M9 14h6"/></svg>`;
    case 'sugar':
      return `<svg ${s} style="color:#e2e8f0"><rect x="5" y="5" width="6" height="6" rx="1"/><rect x="13" y="5" width="6" height="6" rx="1"/><rect x="9" y="13" width="6" height="6" rx="1"/></svg>`;
    case 'bread':
      return `<svg ${s} style="color:#f59e0b"><path d="M4 13a8 5 0 0 1 16 0v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4z"/><path d="M9 10l-1 3m4-3-1 3m4-3-1 3"/></svg>`;
    case 'apple_juice':
    case 'apple_cider':
    case 'orange_juice':
    case 'ginger_beer':
      return `<svg ${s} style="color:#facc15"><path d="M8 4h8v3l2 4v9H6v-9l2-4V4z"/><path d="M6 14h12"/></svg>`;
    case 'coffee':
      return `<svg ${s} style="color:#f59e0b"><path d="M4 10h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-6z"/><path d="M16 11h2a2 2 0 0 1 0 4h-2"/><path d="M8 6V4m4 2V4"/></svg>`;
    case 'chocolate':
      return `<svg ${s} style="color:#b45309"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M5 10h14M5 15h14M12 4v16"/></svg>`;
    default: {
      const def = RESOURCES[id];
      const color = def?.color ?? '#38bdf8';
      switch (def?.category) {
        case 'research':
          return `<svg ${s} style="color:#a78bfa"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>`;
        case 'aerospace':
          return `<svg ${s} style="color:#818cf8"><path d="M12 3c2.5 2.5 3.5 6 3.5 9.5L18 15l-3.5-1-2.5 4-2.5-4L6 15l2.5-2.5C8.5 9 9.5 5.5 12 3z"/></svg>`;
        case 'automotive':
          return `<svg ${s} style="color:#f43f5e"><path d="M4 16h16v-4l-2-4H6l-2 4v4z"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg>`;
        case 'electronics':
          return `<svg ${s} style="color:#22d3ee"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4"/></svg>`;
        case 'fashion':
          return `<svg ${s} style="color:#f472b6"><path d="M8 4l4 3 4-3 4 4-3 3v9H7v-9L4 8l4-4z"/></svg>`;
        case 'construction':
          return `<svg ${s} style="color:#fb923c"><rect x="3" y="6" width="8" height="5" rx="1"/><rect x="13" y="6" width="8" height="5" rx="1"/><rect x="7" y="13" width="10" height="5" rx="1"/></svg>`;
        case 'materials':
          return `<svg ${s} style="color:#94a3b8"><polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5 12 3"/></svg>`;
        case 'seasonal':
          return `<svg ${s} style="color:#facc15"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.5 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
        case 'food':
          return `<svg ${s} style="color:#f59e0b"><circle cx="12" cy="13" r="7"/><path d="M8 13h8M12 6V4"/></svg>`;
        case 'agriculture':
          return `<svg ${s} style="color:#4ade80"><path d="M12 20V8"/><path d="M12 13c-4 0-6-3-6-6 3 0 6 2 6 6z"/><path d="M12 11c4 0 6-3 6-6-3 0-6 2-6 6z"/></svg>`;
        default:
          return `<svg ${s} style="color:${color}"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/></svg>`;
      }
    }
  }
}

export function sparklineSvg(history: number[], positive: boolean): string {
  if (history.length < 2) return '';
  const w = 140;
  const h = 36;
  const min = Math.min(...history);
  const max = Math.max(...history);
  const span = Math.max(0.001, max - min);
  const pts = history
    .map((v, i) => {
      const x = (i / (history.length - 1)) * (w - 4) + 2;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? '#10b981' : '#f43f5e';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block;overflow:visible">
    <polyline fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
  </svg>`;
}

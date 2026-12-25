import type { AchievementsState } from '../types';

export interface LibraryGuide {
  id: string;
  title: string;
  category: string;
  summary: string;
  sections: Array<{ heading: string; bullets: string[] }>;
}

export const LIBRARY_GUIDES: LibraryGuide[] = [
  {
    id: 'beginner',
    title: 'Beginner Guide',
    category: 'Getting Started',
    summary: 'How to grow from Level 1 to your first profitable supply chain in real time.',
    sections: [
      {
        heading: 'First Steps (Level 1 → 5)',
        bullets: [
          'Your Water Reservoir starts idle on Slot 1 with zero running operations so you stay in full control.',
          'Click any occupied building to start production or retail, or click an empty unlocked slot (8 unlocked at start) to construct.',
          'Sell excess goods on the Exchange (0% buyer fee, 3% seller fee) or straight through Retail storefronts.',
          'Every real second equals 1 in-game second (1:1 real-time UTC clock) with automatic offline catch-up when you return.',
        ],
      },
      {
        heading: 'Feature Unlock Milestones',
        bullets: [
          'Level 5: B2B Contracts unlock — zero market fee and 50% transport cost.',
          'Level 10: Research & Patents + Corporate Bonds unlock.',
          'Level 15: C-Suite Executives (COO, CFO, CMO, CTO) unlock.',
          'Level 25: Exchange Limit Buy Orders unlock.',
        ],
      },
    ],
  },
  {
    id: 'economy',
    title: 'Economy Phases',
    category: 'Macroeconomics',
    summary: 'Recession, Normal, and Boom phases roll every Friday at 15:00 UTC.',
    sections: [
      {
        heading: 'Phase Effects',
        bullets: [
          'Recession: Production speed +8% (cheaper wages/unit), retail demand -12% and lower retail prices.',
          'Normal: Baseline 1.0x production speed and 1.0x retail demand.',
          'Boom: Production speed -7% (higher unit cost), retail demand +14% and higher optimal retail prices.',
        ],
      },
      {
        heading: '21-Day Speed Modifiers',
        bullets: [
          'Every week a rotating wave of 3 resources gets a 21-day speed modifier (-29% to +28%).',
          'Check the HQ Economy tab or any Item Wiki page to see active modifiers and days remaining.',
        ],
      },
    ],
  },
  {
    id: 'overhead',
    title: 'Admin Overhead & Executives',
    category: 'Management',
    summary: 'Balancing building growth, Administration Overhead (AO), and C-suite bonuses.',
    sections: [
      {
        heading: 'Administration Overhead (AO)',
        bullets: [
          'As your total building levels rise, AO increases wage costs across your entire company.',
          'A skilled COO reduces AO by 1% per effective Management point (plus 25% cross-slot skill sharing).',
          'Academy buildings unlock apprentice slots (1 per 5 combined levels) that contribute 50% of their matching skill.',
        ],
      },
      {
        heading: 'C-Suite Roles & Strikes',
        bullets: [
          'COO (Management): Reduces Accounting Overhead.',
          'CFO (Accounting): Raises the daily cash tax threshold (+$500k per point).',
          'CMO (Communication): Boosts retail sales speed (+0.75% per point).',
          'CTO (Science): Boosts patent conversion probability (+0.25% per point).',
          'Executives earn XP at 14:00 UTC, get paid at 04:00 UTC, and may go on strike if unpaid.',
        ],
      },
    ],
  },
  {
    id: 'construction',
    title: 'Construction & Scrapping',
    category: 'Expansion',
    summary: 'Exact building material formulas, real-time upgrades, and scrap returns.',
    sections: [
      {
        heading: 'Material Scaling',
        bullets: [
          'Every building cost unit uses 4× Reinforced Concrete, 55× Bricks, 16× Planks, and 1× Construction Unit.',
          'Upgrading a building to level L costs (L - 1) × Base Cost Units for L ≥ 3 (Level 2 = 1× base).',
          'Buildings cannot be upgraded or demolished while actively producing, retailing, or upgrading.',
        ],
      },
      {
        heading: 'Scrapping Returns',
        bullets: [
          'Scrapping returns Q0 baseline materials scaled by building level so you can reposition your campus cleanly.',
          'Use the Encyclopedia Building Detail calculator to compare L1 reference value vs live market cost.',
        ],
      },
    ],
  },
  {
    id: 'research',
    title: 'Research & Patents',
    category: 'R&D',
    summary: 'Unlocking Q1–Q12 quality tiers via patent conversion RNG.',
    sections: [
      {
        heading: 'Patent Rolls',
        bullets: [
          'Base conversion probability is 6.25% per research unit (avg 16 units per patent), boosted by your CTO Science skill.',
          'Each item requires its category-matched research item (e.g., Plant Research for crops, Aerospace Research for rockets).',
          'Patent thresholds: Q1=12, Q2=50, Q3=500, Q4=2,000, Q5=5,000, Q6–Q10=10,000, Q11–Q12=50,000.',
        ],
      },
    ],
  },
  {
    id: 'quality',
    title: 'Quality & Retail Curves',
    category: 'Commerce',
    summary: 'Input quality caps, Q0–Q12 pricing multipliers, and optimal retail curves.',
    sections: [
      {
        heading: 'Quality Cap Rule',
        bullets: [
          'Output quality is capped at min(input quality) + 1. To craft Q3 goods, supply at least Q2 inputs.',
          'Wages do not increase with quality—higher quality improves margins without extra hourly labor cost.',
        ],
      },
      {
        heading: 'Seasonal Demand Boost',
        bullets: [
          'Seasonal items receive stronger retail demand during their matching season (Halloween, Xmas, Spring, Summer).',
          'Company Profile displays seasonal collectibles earned during active events.',
        ],
      },
    ],
  },
  {
    id: 'bonds',
    title: 'Bonds & Credit Ratings',
    category: 'Finance',
    summary: 'Raising capital with custom corporate bonds and investing in NPC debt.',
    sections: [
      {
        heading: 'Issuing & Investing',
        bullets: [
          'Credit rating (AAA down to D) governs your fair daily interest rate (0.50% to 2.00%) and issuance capacity.',
          'Interest is settled automatically every day at 00:00 UTC.',
          'Issued bonds become callable after their maturity period (7, 14, or 30 days).',
          'Purchased NPC bonds pay daily coupons and can be held for yield or sold early at a small liquidity discount.',
        ],
      },
    ],
  },
  {
    id: 'abundance',
    title: 'Abundance & Prospecting',
    category: 'Resources',
    summary: 'How Mines, Oil Rigs, and Quarries roll, decay, and scale output.',
    sections: [
      {
        heading: 'Mechanics',
        bullets: [
          'Newly built Mines, Oil Rigs, and Quarries roll an abundance percentage (Gaussian curve around 50–70%, rare 90%+).',
          'Daily decay is 0.032% per day. Building Auctions regularly list high-abundance sites (75–98%).',
          'Prospecting grants bonus XP (Mine/Oil Rig: 4h / 146 XP; Quarry: 3h / 110 XP).',
        ],
      },
    ],
  },
  {
    id: 'special',
    title: 'Special Buildings',
    category: 'Reference',
    summary: 'Unique rules for flagship, aerospace, and custom buildings.',
    sections: [
      {
        heading: 'Core Specials',
        bullets: [
          'Forest Nursery: Quality scales with duration rather than standard research (+4% speed/level).',
          'General Contractor: Consumes 0.125× Bulldozer per Construction Unit (multiples of 8 save rounding waste).',
          'Launch Pad: Max Level 10, holds up to 30 rockets queued.',
          'Sales Office: Exclusive channel for non-exchangeable aerospace goods; grants 564 / level XP per order.',
          'Restaurant: 1.18× hourly wage multiplier, custom Salad/Main/Drink menu, dynamic star rating.',
        ],
      },
      {
        heading: 'Custom Facilities',
        bullets: [
          'Bio-Greenhouse (Plantation), Agri-R&D Lab, Executive Academy, and Corporate Bank expand your ecosystem cleanly.',
          'Bank is limited to 1 per campus and reduces upkeep/fees.',
          'Recreation buildings (Park, Lake, Castle) boost production speed and grant 120 XP/hr.',
        ],
      },
    ],
  },
];

export interface AchievementDef {
  key: keyof Omit<AchievementsState, 'unlockedDays'>;
  title: string;
  description: string;
  boostReward: number;
  icon: string;
  target: number;
}

export const ACHIEVEMENT_DEFS: AchievementDef[] = [
  { key: 'scientist', title: 'Scientist', description: 'Unlock your first patent in R&D.', boostReward: 10, icon: '🔬', target: 1 },
  { key: 'knowItAll', title: 'Know-It-All', description: 'Unlock Q1+ on 10 items or accumulate 50 patents.', boostReward: 30, icon: '📚', target: 50 },
  { key: 'millionaire', title: 'Millionaire', description: 'Reach $1,000,000 Company Value.', boostReward: 25, icon: '💰', target: 1_000_000 },
  { key: 'tycoon10m', title: 'Deca-Millionaire', description: 'Reach $10,000,000 Company Value.', boostReward: 50, icon: '🏛️', target: 10_000_000 },
  { key: 'retailer', title: 'Master Retailer', description: 'Sell 1,000 units through retail storefronts.', boostReward: 20, icon: '🏪', target: 1000 },
  { key: 'industrialist', title: 'Industrialist', description: 'Complete 25 B2B or Government contracts.', boostReward: 25, icon: '🏭', target: 25 },
  { key: 'bondHolder', title: 'Bond Holder', description: 'Purchase your first corporate bond.', boostReward: 15, icon: '📜', target: 1 },
  { key: 'bondIssuer', title: 'Capital Raiser', description: 'Issue a corporate bond to fund growth.', boostReward: 15, icon: '🏦', target: 1 },
  { key: 'prospector', title: 'Lucky Prospector', description: 'Obtain a site with 85%+ abundance.', boostReward: 20, icon: '⛏️', target: 85 },
  { key: 'trainer', title: 'Talent Developer', description: 'Send an executive or apprentice to training.', boostReward: 15, icon: '🎓', target: 1 },
  { key: 'rocketLauncher', title: 'Orbital Pioneer', description: 'Launch a rocket from a Launch Pad.', boostReward: 35, icon: '🚀', target: 1 },
  { key: 'perfectionistQ5', title: 'Q5 Craftsman', description: 'Unlock Quality 5 on any resource.', boostReward: 30, icon: '⭐', target: 5 },
  { key: 'perfectionistQ10', title: 'Q10 Grandmaster', description: 'Unlock Quality 10 on any resource.', boostReward: 50, icon: '💎', target: 10 },
  { key: 'fullCampus', title: 'Full Campus', description: 'Occupy all 12 building plots.', boostReward: 25, icon: '🗺️', target: 12 },
];

export const LOGO_ICON_OPTIONS = ['🏢', '⚡', '🌱', '🚀', '⚙️', '💎', '🏦', '🌍', '🏭', '🔬'];
export const LOGO_COLOR_OPTIONS = ['#2f7bb5', '#5ba53e', '#d9534f', '#f0ad4e', '#7c4dff', '#0891b2', '#334155', '#db2777'];
export const PRESET_TRADE_TAGS = [
  'producer',
  'retailer',
  'aerospace',
  'agriculture',
  'electronics',
  'automotive',
  'mining',
  'fashion',
  'q3+',
  'wholesaler',
];

import type { AchievementsState } from '../types';

export interface LibraryGuide {
  id: string;
  articleId: string;
  title: string;
  category: string;
  summary: string;
  sourceUrl?: string;
  sections: Array<{ heading: string; bullets: string[] }>;
}

export const LIBRARY_GUIDES: LibraryGuide[] = [
  {
    id: 'guides_index',
    articleId: 'WIKI-001',
    title: 'Official Guides Index',
    category: 'Library Hub',
    summary: 'Master index of all core industrial, finance, market, management, and economy guides.',
    sourceUrl: 'https://www.simcompanies.com/library/0/guides/',
    sections: [
      {
        heading: 'Master Guide Categories',
        bullets: [
          'Core Basics: Guide for Beginners (WIKI-002), FAQ (WIKI-003).',
          'Progression & Management: Leveling & XP (WIKI-004), Executives Guide (WIKI-006), Construction Guide (WIKI-007).',
          'Production & Quality: Research & Quality (WIKI-008), CTO Research Rate Update Issue #361 (WIKI-009).',
          'Finance & Markets: Bonds Guide (WIKI-005), Building Auctions Guide (WIKI-010), Government Orders Guide (WIKI-011).',
          'Economy, Perishables & Changelog: Economy Phases Issue #93 (WIKI-012), Equilibrium Prices Issue #398 (WIKI-013), Ice Cream Decay Issue #412 (WIKI-014), 2026 Change Log (WIKI-015).',
        ],
      },
      {
        heading: 'Clean-Room Additions Documented',
        bullets: [
          'Agri-R&D Lab is a custom clean-room facility added alongside the 54 core buildings (55 total).',
          'Temple serves as the monument recreation facility (120 XP/hr over 168h, 40 SB weekly upkeep, max level 3).',
        ],
      },
    ],
  },
  {
    id: 'beginner',
    articleId: 'WIKI-002',
    title: 'Guide for Beginners',
    category: 'Core Basics',
    summary: 'How to grow from Level 1 to a profitable supply chain in real time with slots, fees, and Sim Boost caps.',
    sourceUrl: 'https://www.simcompanies.com/pages/guide-for-beginners/',
    sections: [
      {
        heading: 'First Steps & Campus Slots',
        bullets: [
          'Start with Water Reservoir, Farm, and Grocery Store; earn $12,000 upon completing the Tutorial Finished achievement.',
          'Unlock +2 building slots every 5 company levels (up to 20 total), plus 4 paid Sim Boost slots: 50 / 100 / 500 / 500 SB (1,150 SB total).',
          'Every real second equals 1 in-game second (1:1 real-time UTC clock) with automatic offline catch-up when you return.',
          'Classic mode runs 1 active batch per building (except Launch Pad rocket queue); multi-job queues are toggleable in Settings.',
        ],
      },
      {
        heading: 'Feature Unlock Milestones & Sim Boost Exchange',
        bullets: [
          'Level 5: B2B Contracts unlock (0% market fee, 50% transport cost).',
          'Level 10: Research & Patents + Corporate Bonds unlock.',
          'Level 15: C-Suite Executives (COO, CFO, CMO, CTO) unlock.',
          'Level 20: Building Auctions & Government Orders unlock.',
          'Level 25: Exchange Limit Buy Orders unlock (1 SB per buy order).',
          'Sim Boosts → Cash exchange is capped at $10,000 per day.',
          'Company name change costs 15 Sim Boosts.',
        ],
      },
    ],
  },
  {
    id: 'faq',
    articleId: 'WIKI-003',
    title: 'Frequently Asked Questions (FAQ)',
    category: 'Core Basics',
    summary: 'Core rules covering Exchange fees, refunds, 7-day returns, Accounting Overhead, and UTC daily ticks.',
    sourceUrl: 'https://www.simcompanies.com/pages/faq/',
    sections: [
      {
        heading: 'Exchange Rules',
        bullets: [
          'Fixed 4% seller fee and 0% buyer fee on all Exchange trades — NOT reduced by CFO or Bank.',
          'Cancelled sell orders refund the market fee after 48 hours; reserved transport units are returned at exact original cost basis.',
          'Unsold open orders auto-return after 7 days. Open order capacity scales by player level up to 100 orders.',
        ],
      },
      {
        heading: 'UTC Daily Tick Schedule',
        bullets: [
          '00:00 UTC: Daily Accounting Overhead tax, bond interest deductions, abundance decay (0.032%/day), and CV snapshot.',
          '04:00 UTC: Executive salaries paid automatically; executives age +1 year every 2 days.',
          '08:00 UTC: Executive retirements processed.',
          '14:00 UTC: Executive daily talent-based XP roll.',
          'Fri 15:00 UTC: Economy phase shift roll (Recession ↔ Normal ↔ Boom).',
          'Thu 16:00 UTC: Company Times newspaper publishing.',
        ],
      },
    ],
  },
  {
    id: 'leveling',
    articleId: 'WIKI-004',
    title: 'Leveling and Experience Gain',
    category: 'Progression',
    summary: 'Exact XP formulas for running facilities, construction, upgrades, prospecting, recreation, and Sales Offices.',
    sourceUrl: 'https://www.simcompanies.com/pages/leveling/',
    sections: [
      {
        heading: 'XP Sources (Strict Parity)',
        bullets: [
          'Running Production, Retail, and R&D buildings: 12 XP/hour per active building.',
          'New construction: ~36.5 × build duration hours (rounded).',
          'Building upgrades: 36 × upgrade duration hours.',
          'Recreation buildings (Park, Lake, Temple): 120 XP/hr paid after 7-day (168h) cycle = 20,160 XP/week.',
          'Prospecting bonus XP: Mine / Oil Rig = 4h / 146 XP (48 normal); Quarry = 3h / 110 XP (36 normal).',
          'Sales Office deliveries: 564 / level XP per delivered order (0 XP if rejected).',
          'Exchange sales and B2B contracts grant 0 XP.',
        ],
      },
      {
        heading: 'Level XP Table (L1–L24, L24–L60 capped at 400k)',
        bullets: [
          'L1–L8: 5, 10, 20, 30, 50, 80, 130, 210 XP.',
          'L9–L16: 340, 550, 890, 1,430, 2,320, 3,750, 6,000, 10,000 XP.',
          'L17–L24+: 16,000, 26,000, 42,000, 68,000, 110,000, 170,000, 280,000, 400,000 XP.',
        ],
      },
    ],
  },
  {
    id: 'bonds',
    articleId: 'WIKI-005',
    title: 'Bonds Guide',
    category: 'Finance',
    summary: 'Corporate debt issuance, $5k steps, 0.50%–2.00% daily rates, 14-day call lock, and 80% BV scrap collateral.',
    sourceUrl: 'https://www.simcompanies.com/pages/bonds-guide/',
    sections: [
      {
        heading: 'Issuing & Calling Bonds',
        bullets: [
          'Unlocks at Level 10. Principal must be in $5,000 increments.',
          'Daily coupon interest rate ranges from 0.50% to 2.00% per day, settled at 00:00 UTC.',
          'Fixed 14-day maturity call lock — issued bonds cannot be repaid early before day + 14.',
          'Investor concentration limits by company level: 1% (L10–14), 3% (L15–19), 5% (L20+).',
          'Scrap Collateral Lock: You cannot demolish a building if remaining Building Value would drop below 80% of outstanding bond liability.',
        ],
      },
      {
        heading: 'Credit Ratings & Insolvency',
        bullets: [
          '18 tiers from AAA (60% recovery, 0.50% fair rate) down to B+/B/B-/C/D (4% recovery, up to 2.00% fair rate).',
          'Insolvency triggers restructuring rules protecting senior bondholders according to rating recovery %. ',
        ],
      },
    ],
  },
  {
    id: 'overhead',
    articleId: 'WIKI-006',
    title: 'Executives Guide',
    category: 'Management',
    summary: 'Balancing Administration Overhead (AO), Accounting Overhead, Bank multiplier, C-suite roles, training, and poaching.',
    sourceUrl: 'https://www.simcompanies.com/pages/executives-guide/',
    sections: [
      {
        heading: 'C-Suite Roles (Exact Parity)',
        bullets: [
          'COO (Management): Reduces Administration Overhead (AO) by 1% multiplicative per effective point. Does NOT boost production speed.',
          'CFO (Accounting): Raises daily cash tax threshold by +$500,000 per effective point. Bank multiplies CFO lift: L1–40 adds (level × $50K) × CFO Accounting skill; L41–50 adds +$25K/lvl/skill.',
          'CMO (Communication): Boosts retail sales speed by +0.333% (Skill / 3) per effective point (Restaurant uses 0.75% rating impact).',
          'CTO (Science): Boosts patent conversion probability by +0.0625%/pt (post-Issue #361) and research lab speed by +2%/pt.',
          'Cross-slot sharing: Primary slot contributes 100%, other 3 slots contribute 25%. Diminishing returns apply >60 (0.5×) and >80 (0.25×).',
        ],
      },
      {
        heading: 'Training, Academy, Salary Caps & Poaching',
        bullets: [
          '5 training categories: Management, Accounting, Communication, Science, and Wide-range skills ($10,000 / 27h / max 20 trainings).',
          'Executive Academy unlocks 1 apprentice slot per 5 combined levels (max 4), contributing 50% of matching skill + 50% talent XP boost in staff slot.',
          'Maximum executive salary cap scales with trailing gross profit; severance is 3 days salary.',
          'Poaching: An offer ≥33% higher triggers a 26h retention window. Retain at 75% of rival offer; losing an exec reimburses $30,000 per training completed in the past 6 weeks.',
        ],
      },
    ],
  },
  {
    id: 'construction',
    articleId: 'WIKI-007',
    title: 'Construction Guide',
    category: 'Construction',
    summary: 'Exact material formulas, L1–L2 free scrap vs L3+ loss split, Inflation vs Scrap Loss, and new-player speedup.',
    sourceUrl: 'https://www.simcompanies.com/pages/construction-guide/',
    sections: [
      {
        heading: 'Material Scaling & Value Split',
        bullets: [
          'Every construction cost unit uses 4× Reinforced Concrete, 55× Bricks, 16× Planks, and 1× Construction Unit (Q0 ref: $3,450/unit).',
          'Upgrade multiplier: L1 = 1×, L2 = 1×, L≥3 = (L − 1)× base cost units.',
          'Income Statement Split: Market price inflation (marketCost − l1Ref × mult) is tracked separately from upgrade scrap value loss ((mult − 1) × l1Ref).',
          'Scrapping returns level × L1 base materials as Q0 stock (subject to the 80% bond collateral check).',
        ],
      },
      {
        heading: 'New-Player Build Speedup',
        bullets: [
          'Players up to Level 5 receive a 2× construction and upgrade speedup to ease early onboarding (Sept 2026 rule).',
        ],
      },
    ],
  },
  {
    id: 'research',
    articleId: 'WIKI-008',
    title: 'Research & Quality Guide',
    category: 'Production & Quality',
    summary: 'Unlocking Q1–Q12 quality tiers via patent conversion, input quality caps, and category-matched research items.',
    sourceUrl: 'https://simcompanies.fandom.com/wiki/Research',
    sections: [
      {
        heading: 'Patent Rolls & Thresholds',
        bullets: [
          'Base conversion probability is 6.25% per research unit (avg 16 units/patent), boosted by +0.0625%/pt per effective CTO Science point.',
          'Cumulative patent thresholds: Q1=12, Q2=50, Q3=500, Q4=2,000, Q5=5,000, Q6–Q10=10,000, Q11–Q12=50,000.',
          'Output quality is strictly capped at min(input quality) + 1. Wages do not increase with quality.',
        ],
      },
    ],
  },
  {
    id: 'cto_issue_361',
    articleId: 'WIKI-009',
    title: 'CTO Research Rate Update (Issue #361)',
    category: 'Production & Quality',
    summary: 'Official update adjusting base patent conversion to 6.25% and CTO Science bonus to +0.0625% per point.',
    sourceUrl: 'https://www.simcompanies.com/library/0/newspaper/361/',
    sections: [
      {
        heading: 'Key Balance Changes',
        bullets: [
          'Base patent probability moved from 12.5% to 6.25% (expected 16 research units per patent).',
          'CTO Science patent probability bonus scales at 1% of base = +0.0625% per effective Science point.',
          'CTO research lab speed bonus remains +2% per effective Science point.',
        ],
      },
    ],
  },
  {
    id: 'building_auctions',
    articleId: 'WIKI-010',
    title: 'Building Auctions Guide',
    category: 'Markets & Trading',
    summary: '24-hour sealed-bid Vickrey auctions, 20% seller fee, eligibility gates, and Reposition Queue (35 max).',
    sourceUrl: 'https://www.simcompanies.com/pages/building-auctions/',
    sections: [
      {
        heading: 'Vickrey Sealed-Bid Rules',
        bullets: [
          'Requires Level 20 to participate. Listed buildings must be Level 5+ OR 95%+ abundance.',
          'All auctions run for 24 hours as sealed-bid Vickrey auctions: the highest bidder wins and pays the 2nd-highest bid (no Buy Now).',
          'Seller pays a 20% auction fee on final hammer price.',
          'Extra listing slots cost 15 SB / 30 SB; Similar Auctions lookup costs 10 SB.',
          'Won buildings go into the Reposition Queue (max 35 stored) until placed onto an empty campus plot.',
        ],
      },
    ],
  },
  {
    id: 'government_orders',
    articleId: 'WIKI-011',
    title: 'Government Orders Guide',
    category: 'Markets & Trading',
    summary: 'Large-scale agency procurement orders, deposits, deadlines, and Income Statement reporting.',
    sourceUrl: 'https://www.simcompanies.com/pages/government-orders/',
    sections: [
      {
        heading: 'Procurement & Accounting Rules',
        bullets: [
          'Government Orders unlock at Level 20 with minimum quality tiers and strict delivery deadlines.',
          'Bidding teams of 3–7 companies compete; forfeited deposits are posted directly to the Income Statement (not OCI).',
        ],
      },
    ],
  },
  {
    id: 'economy_issue_93',
    articleId: 'WIKI-012',
    title: 'Encyclopedia & Economy Phases (Issue #93)',
    category: 'Economy & Benchmarks',
    summary: 'Using Power L1 output as an exact economy phase benchmark and comparing Retail vs Exchange vs Contract math.',
    sourceUrl: 'https://www.simcompanies.com/library/0/newspaper/93/',
    sections: [
      {
        heading: 'Economy Phase Benchmarks',
        bullets: [
          'Recession: +5.4% production speed (2,705 Power/hr benchmark), slower retail demand (-12%).',
          'Normal: 1.00× baseline speed (2,566 Power/hr benchmark), 1.00× retail demand.',
          'Boom: -4.9% production speed (2,441 Power/hr benchmark), stronger retail demand (+14%) & prices.',
          'Use the built-in 7-module Simulator tab (hotkey: S) to compute exact PPHPL across all three phases.',
        ],
      },
    ],
  },
  {
    id: 'equilibrium_issue_398',
    articleId: 'WIKI-013',
    title: 'Warehouse Equilibrium Prices (Issue #398)',
    category: 'Economy & Benchmarks',
    summary: 'Official equilibrium sourcing cost snapshot used to calibrate Apex Tycoon base prices across all 153 items.',
    sourceUrl: 'https://www.simcompanies.com/library/0/newspaper/398/',
    sections: [
      {
        heading: 'Core Baseline Reference Prices (Q0)',
        bullets: [
          'Power: $0.25 | Water: $0.40 | Transport: $0.37.',
          'Seeds: $0.30 | Grain: $0.74.',
          'Reinforced Concrete: $166.66 | Bricks: $2.16 | Planks: $9.08 | Construction Units: $2,593.32.',
          'Downstream manufactured goods relax bottom-up across 6 topological passes from these calibrated inputs.',
        ],
      },
    ],
  },
  {
    id: 'perishables_issue_412',
    articleId: 'WIKI-014',
    title: 'Perishable Goods — Ice Cream Decay (Issue #412)',
    category: 'Special Mechanics',
    summary: 'Ice cream spoils continuously at 5%/hour in storage; plan fast retail or contract turnaround.',
    sourceUrl: 'https://www.simcompanies.com/library/0/newspaper/412/',
    sections: [
      {
        heading: 'Decay Rules',
        bullets: [
          'Chocolate Ice Cream and Apple Ice Cream decay at 5% per hour everywhere in storage.',
          'Move seasonal ice cream quickly through Pool Markets or direct B2B contracts to minimize spoilage loss.',
          'Note: No Cold Storage warehouse upgrade exists — perishables reward lean just-in-time logistics.',
        ],
      },
    ],
  },
  {
    id: 'changelog_2026',
    articleId: 'WIKI-015',
    title: 'Official Change Log (2026 Rules)',
    category: 'Changelog',
    summary: 'Latest 2026 parity updates covering Restaurant Phase 1, L5 speedup, open order caps, EVA score, and standing orders.',
    sourceUrl: 'https://www.simcompanies.com/articles/change-log/',
    sections: [
      {
        heading: '2026 Rules Implemented',
        bullets: [
          'Restaurant Dec 2026 Phase 1: 50% food always consumed + 50% scaled by occupancy; unused food returns to warehouse after cycle.',
          'Restaurant Phase 2: 1.18× hourly wages, 0.75% CMO rating impact, 15% BV reconstruct cost, 1h/lvl reconstruct duration.',
          'New-player speedup up to Level 5 (2× build & upgrade speed).',
          'Level-scaled open Exchange order limit (up to 100) with 7-day auto-return.',
          'EVA (Economic Value Added) score tracked on HQ Overview and Statements.',
          '15 SB company name change fee; $10,000/day Sim Boost → Cash cap.',
        ],
      },
      {
        heading: 'Living Campus & QoL Features',
        bullets: [
          '6-Tier Building Evolution (T1 Starter → T6 Megacorp Monument) with scaffolding, abundance overlays, robot skins & ground evolution.',
          'Living Campus Map: Day/Night UTC lighting, mini-traffic logistics, economy-phase weather, drag-to-rearrange (cosmetic only), milestone statues.',
          'Dynamic Supply-Chain Disruptions, Recurring Contract Standing Orders, Historical Empire Growth Timeline, One-Click Restock, Smart Price Alerts, Accounting Diff, and 7-Module Simulator.',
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
  { key: 'fullCampus', title: 'Full Campus', description: 'Occupy 12+ building plots on your campus.', boostReward: 25, icon: '🗺️', target: 12 },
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

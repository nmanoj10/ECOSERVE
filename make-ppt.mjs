#!/usr/bin/env node
/**
 * Ecoserve — Project Proposal PPTX generator
 * Generates index.pptx from the section brief + the live codebase.
 *
 * Usage: node make-ppt.mjs
 * Requires: npm i -D pptxgenjs
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import PptxGenJS from 'pptxgenjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(__dirname, 'index.pptx');

// ---------------------------------------------------------------------------
// Brand tokens (Ecoserve palette)
// ---------------------------------------------------------------------------
const GREEN = '0D9488';   // teal-600
const GREEN_DK = '166534'; // emerald-700
const GREEN_LIGHT = 'DCFCE7'; // emerald-100
const GREEN_PANEL = 'ECFEF1'; // emerald-50
const AMBER = 'F59E0B';   // amber-500
const AMBER_LIGHT = 'FEF3C7'; // amber-100
const RUST = 'B91C1C';    // red-700
const RUST_LIGHT = 'FEE2E2'; // red-100
const SLATE = '1E293B';   // slate-800
const SLATE_MD = '475569'; // slate-600
const SLATE_LT = '94A3B8'; // slate-400
const PANEL = 'F8FAFC';   // slate-50
const WHITE = 'FFFFFF';
const INVERSE = '111827'; // slate-900

const FONT = 'Calibri';
const CATALOG = [
  GREEN, GREEN_DK, GREEN_LIGHT, GREEN_PANEL,
  AMBER, AMBER_LIGHT,
  RUST, RUST_LIGHT,
  SLATE, SLATE_MD, SLATE_LT,
  PANEL, WHITE, INVERSE,
];

// ---------------------------------------------------------------------------
// Reusable slide primitives
// ---------------------------------------------------------------------------

/** Standard 4:3, small margin */
const slide = (prs, opts = {}) => prs.addSlide(opts);

const addBg = (s, bg = PANEL, accent = GREEN) => {
  s.addShape('rect', {
    x: 0, y: 0, w: 10, h: 7.5,
    fill: { type: 'solid', color: bg },
  });
  // accent strip on the left
  s.addShape('rect', {
    x: 0, y: 0, w: 0.18, h: 7.5,
    fill: { type: 'solid', color: accent },
  });
};

const addTitleBlock = (s, title, subtitle, index, total) => {
  // top accent line
  s.addShape('rect', {
    x: 0.7, y: 0.45, w: 0.06, h: 0.9,
    fill: { type: 'solid', color: GREEN },
  });
  s.addText(`${index} / ${total}`, {
    x: 0.7, y: 0.35, w: 4.2, h: 0.4, fontSize: 11, color: SLATE_LT, fontFace: FONT,
  });
  s.addText(title, {
    x: 0.7, y: 0.62, w: 8.9, h: 0.7, fontSize: 28, color: SLATE, fontFace: FONT, bold: true,
  });
  if (subtitle) {
    s.addText(subtitle, {
      x: 0.7, y: 1.32, w: 8.9, h: 0.35, fontSize: 13, color: SLATE_LT, fontFace: FONT,
    });
  }
};

const addBulletList = (s, items, x, y, w, h, size = 14, gap = 0.22, marker = '•', color = SLATE) => {
  const done = [];
  for (let i = 0; i < items.length; i += 2) {
    const row = items.slice(i, i + 2);
    const rv = s.addText(row.map((it, j) => ({
      text: `${j === 0 ? marker : '  '}${it}`,
      options: { paraSpaceAfter: (j === 0 ? gap : 0), indent: 0 },
    })), { x, y: y + i * 0.34, w, h, fontSize: size, color, fontFace: FONT, valign: 'top' });
    done.push(rv);
  }
  return done;
};

const addKpi = (s, value, label, accent = GREEN) => {
  s.addShape('rect', {
    x: 0, y: 0, w: 0, h: 0,
    fill: { type: 'solid', color: accent },
  });
};

const addCard = (s, x, y, w, h, title, body, accent = GREEN, fillColor = WHITE) => {
  s.addShape('rect', { x, y, w, h, fill: { type: 'solid', color: fillColor }, line: { color: 'E2E8F0', width: 1 } });
  s.addShape('rect', { x, y, w: 0.06, h, fill: { type: 'solid', color: accent } });
  s.addText(title, { x: x + 0.18, y: y + 0.1, w: w - 0.3, h: 0.45, fontSize: 14, color: SLATE, fontFace: FONT, bold: true });
  s.addText(body, { x: x + 0.18, y: y + 0.55, w: w - 0.3, h: h - 0.65, fontSize: 11, color: SLATE_MD, fontFace: FONT });
};

const makeTable = (s, x, y, w, colW, rows, headerFill = GREEN) => {
  // header row
  s.addShape('rect', { x, y, w, h: 0.4, fill: { type: 'solid', color: headerFill } });
  const headerCells = rows[0];
  let cx = x;
  for (let i = 0; i < headerCells.length; i++) {
    s.addText(headerCells[i], { x: cx, y, w: colW[i], h: 0.4, fontSize: 11, color: WHITE, fontFace: FONT, bold: true, align: 'center' });
    cx += colW[i];
  }
  // body rows
  for (let r = 1; r < rows.length; r++) {
    const fill = r % 2 === 1 ? WHITE : PANEL;
    s.addShape('rect', { x, y: y + r * 0.32, w, h: 0.32, fill: { type: 'solid', color: fill } });
    cx = x;
    for (let c = 0; c < rows[r].length; c++) {
      s.addText(rows[r][c], { x: cx, y: y + r * 0.32, w: colW[c], h: 0.32, fontSize: 10, color: SLATE, fontFace: FONT, align: c === 0 ? 'left' : 'center' });
      cx += colW[c];
    }
  }
  return { x, y, w, h: rows.length * 0.32 };
};

// ---------------------------------------------------------------------------
// Slide builders
// ---------------------------------------------------------------------------

const cover = (prs) => {
  const s = slide(prs);
  addBg(s, WHITE, GREEN);

  // Decorative top band
  s.addShape('rect', { x: 0, y: 0, w: 10, h: 0.12, fill: { type: 'solid', color: GREEN } });

  // Hero text
  s.addText('ECOSERVE', {
    x: 0.9, y: 1.7, w: 8.2, h: 1.1, fontSize: 62, color: GREEN_DK, fontFace: FONT, bold: true,
  });
  s.addText('Food Rescue Platform — Project Proposal', {
    x: 0.9, y: 2.85, w: 8.2, h: 0.6, fontSize: 24, color: SLATE_MD, fontFace: FONT,
  });

  // decorative leaf / tree SVG
  const tree = `
    <svg width="220" height="220" viewBox="0 0 220 220" xmlns="http://www.w3.org/2000/svg">
      <circle cx="110" cy="90" r="46" fill="#0D9488"/>
      <circle cx="110" cy="62" r="30" fill="#16A34A"/>
      <circle cx="110" cy="118" r="28" fill="#15803D"/>
      <rect x="104" y="142" width="12" height="40" rx="3" fill="#111827"/>
      <rect x="74" y="142" width="6" height="22" rx="2" fill="#111827"/>
      <rect x="130" y="142" width="6" height="22" rx="2" fill="#111827"/>
    </svg>
  `;
  s.addImage({
    data: `image/svg+xml;base64,${new Buffer.from(tree).toString('base64')}`,
    x: 8.6, y: 3.4, w: 2.2, h: 2.2
  });

  s.addText('Predict · Match · Deliver', {
    x: 0.9, y: 5.55, w: 8.2, h: 0.4, fontSize: 14, color: GREEN, fontFace: FONT, bold: true, italic: true,
  });

  s.addText('02 • Problem Statement & Objectives  •  03 • Literature Review & Research Gap  •  04 • Proposed Methodology  •  05 • System Flow & Architecture  •  06 • Freshness / Matching Logic', {
    x: 0.9, y: 6.9, w: 8.2, h: 0.4, fontSize: 10, color: SLATE_LT, fontFace: FONT,
  });

  return s;
};

const sectionHeader = (prs, num, title, subtitle) => {
  const s = slide(prs);
  addBg(s, GREEN_LIGHT, GREEN);
  s.addShape('rect', { x: 0, y: 0, w: 10, h: 0.12, fill: { type: 'solid', color: GREEN } });

  s.addText(`0${num}`, {
    x: 0.9, y: 2.0, w: 8.2, h: 0.7, fontSize: 44, color: GREEN_DK, fontFace: FONT, bold: true,
  });
  s.addText(title, {
    x: 0.9, y: 2.6, w: 8.2, h: 0.8, fontSize: 26, color: SLATE, fontFace: FONT, bold: true,
  });
  if (subtitle) {
    s.addText(subtitle, {
      x: 0.9, y: 3.35, w: 8.2, h: 0.5, fontSize: 13, color: SLATE_LT, fontFace: FONT,
    });
  }

  // footer
  s.addText('ECOSERVE  ·  Food Rescue Platform  ·  Project Proposal', {
    x: 0.9, y: 6.85, w: 8.2, h: 0.4, fontSize: 10, color: SLATE_LT, fontFace: FONT,
  });
  return s;
};

const intro = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Introduction & Motivation', 'Why ECOSERVE — the food rescue challenge', 1, 14);

  // Left: problem
  s.addShape('rect', {
    x: 0.7, y: 1.85, w: 4.35, h: 3.45, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 0.7, y: 1.85, w: 0.06, h: 3.45, fill: { type: 'solid', color: RUST } });
  s.addText('The Problem', { x: 0.9, y: 2.0, w: 4.0, h: 0.4, fontSize: 14, color: RUST, fontFace: FONT, bold: true });
  addBulletList(s, [
    '1.3B tonnes of food wasted every year — about one third of all food produced',
    '8–10% of global emissions come from food loss and waste',
    '783M people faced hunger in 2022 — edible food rots in bins, storehouses and loading docks',
    'The problem is never scarcity — it is coordination',
  ], 0.95, 2.5, 3.9, 2.2, 12, 0.16, '•');

  // Right: why intelligent redistribution
  s.addShape('rect', {
    x: 5.15, y: 1.85, w: 4.15, h: 3.45, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 5.15, y: 1.85, w: 0.06, h: 3.45, fill: { type: 'solid', color: GREEN } });
  s.addText('Why Intelligent Redistribution?', { x: 5.35, y: 2.0, w: 3.8, h: 0.4, fontSize: 14, color: GREEN, fontFace: FONT, bold: true });
  addBulletList(s, [
    'Supply is scattered across donors, cafeterias, grocers and food manufacturers',
    'Demand is clustered in verified NGOs with limited receiving capacity',
    'Navigation and logistics are manual — cold calls, paper forms, waiting rooms',
    'Food expires by the hour unless AI reads the shelf-life clock',
    'Intelligent redistribution: predict freshness → match to NGOs → route volunteers',
  ], 5.4, 2.5, 3.7, 2.2, 12, 0.16, '•');

  // Bottom: aim + phases
  s.addShape('rect', {
    x: 0.7, y: 5.5, w: 4.35, h: 1.35, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 0.7, y: 5.5, w: 0.06, h: 1.35, fill: { type: 'solid', color: GREEN } });
  s.addText('Aim of ECOSERVE', { x: 0.9, y: 5.62, w: 4.0, h: 0.35, fontSize: 13, color: GREEN_DK, fontFace: FONT, bold: true });
  s.addText('A single coordination layer between surplus food and the people who need it — one verified delivery at a time.', {
    x: 0.9, y: 6.0, w: 4.0, h: 0.8, fontSize: 11, color: SLATE_MD, fontFace: FONT,
  });

  s.addShape('rect', {
    x: 5.15, y: 5.5, w: 4.15, h: 1.35, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 5.15, y: 5.5, w: 0.06, h: 1.35, fill: { type: 'solid', color: AMBER } });
  s.addText('Predict · Match · Deliver', { x: 5.35, y: 5.62, w: 3.8, h: 0.35, fontSize: 13, color: AMBER, fontFace: FONT, bold: true });
  addBulletList(s, ['Predict Freshness', 'Prioritize Donations', 'Automate Matching', 'Track & Verify'], 5.4, 6.0, 3.75, 0.85, 11, 0.1, '•');
  return s;
};

const problemStatement = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Problem Statement & Objectives', 'What we are solving, and what we will deliver', 2, 14);

  // Problem statement card
  s.addShape('rect', {
    x: 0.7, y: 1.85, w: 5.95, h: 2.35, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 0.7, y: 1.85, w: 0.06, h: 2.35, fill: { type: 'solid', color: RUST } });
  s.addText('Problem Statement', { x: 0.9, y: 2.0, w: 5.6, h: 0.4, fontSize: 15, color: RUST, fontFace: FONT, bold: true });
  s.addText([
    { text: 'Small-scale food donors (restaurants, caterers, grocers) cannot reach the NGOs that need their surplus.', options: { breakLine: true } },
    { text: 'NGOs cannot discover what is available nearby — no geolocation, no shelf-life intelligence.', options: { breakLine: true } },
    { text: 'Volunteers accept the wrong loads: the wrong food, the wrong quantity, the wrong timing.', options: { breakLine: true } },
    { text: 'No systematic way to know the freshness of a donation — or how long it can safely travel.', options: { breakLine: true } },
    { text: 'Deliveries are untracked, unverified and unmeasurable once they leave the building.', options: {} },
  ], { x: 0.95, y: 2.45, w: 5.6, h: 1.6, fontSize: 12, color: SLATE, fontFace: FONT, valign: 'top', paraSpaceAfter: 6 });

  // Four objectives with four cards
  const objs = [
    { icon: '🔍', title: 'Predict Freshness', desc: 'Estimate shelf-life remaining, safe-hours and spoilage risk from category, quantity and expiry' },
    { icon: '🎯', title: 'Prioritize Donations', desc: 'Rank incoming listings by urgency so nothing sits while it is still rescueable' },
    { icon: '🔗', title: 'Automate Matching', desc: 'Match available food to nearby verified NGOs and available volunteers using distance, capacity and dietary fit' },
    { icon: '📍', title: 'Track & Verify', desc: 'Live GPS route tracking, delivery confirmation and an auditable impact record for every run' },
  ];
  const cw = 2.3;
  objs.forEach((o, i) => {
    const x = 0.7 + (i % 2) * (cw + 0.2);
    const y = 4.35 + Math.floor(i / 2) * 1.6;
    addCard(s, x, y, cw, 1.5, o.title, o.desc, GREEN, WHITE);
  });
  return s;
};

const literature = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Literature Review & Research Gap', 'Humanitarian logistics · perishable supply chains · computer vision · rescue routing', 3, 14);

  const themes = [
    { cat: 'Humanitarian Logistics', items: ['Last-mile delivery in resource-constrained environments', 'Demand forecasting for emergency food distribution', 'Stakeholder coordination between donors and charities'], color: GREEN },
    { cat: 'Perishable Supply Chains', items: ['Shelf-life management & cold-chain monitoring', 'Expiry-aware inventory routing', 'Quality-based matching of surplus to receivers'], color: AMBER },
    { cat: 'Computer Vision', items: ['Food-type classification from images', 'Freshness / ripeness estimation from photos', 'Plate-waste and portion estimation'], color: RUST },
    { cat: 'Food Rescue Routing', items: ['Distance- and time-aware volunteer assignment', 'Real-time GPS tracking of delivery runs', 'Capacity-aware NGO demand matching'], color: GREEN_DK },
    { cat: 'Cloud & Live Systems', items: ['Managed microservice backends with realtime sockets', 'Secure role-based authentication (JWT / Supabase)', 'Offline-first mobile dashboards with live sync'], color: SLATE },
  ];

  themes.forEach((t, i) => {
    const y = 1.8 + i * 0.92;
    s.addShape('rect', { x: 0.7, y, w: 2.9, h: 0.78, fill: { type: 'solid', color: t.color, transparency: 12 } });
    s.addText(t.cat, { x: 0.85, y: y + 0.18, w: 2.6, h: 0.45, fontSize: 11, color: t.color, fontFace: FONT, bold: true });
    s.addText(t.items.join('\n'), { x: 3.75, y, w: 5.95, h: 0.78, fontSize: 11, color: SLATE, fontFace: FONT, valign: 'middle', paraSpaceAfter: 2 });
  });

  // Research gap band
  s.addShape('rect', {
    x: 0.7, y: 6.25, w: 8.6, h: 0.62, fill: { type: 'solid', color: AMBER_LIGHT }, line: { color: AMBER, width: 1 },
  });
  s.addText('Research Gap:  no single system closes the loop — freshness prediction + NGO capacity + volunteer routing + verified delivery — for Indian food rescue at scale.', {
    x: 0.9, y: 6.3, w: 8.3, h: 0.52, fontSize: 11, color: SLATE, fontFace: FONT, valign: 'middle',
  });
  return s;
};

const methodology = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Proposed Methodology', 'Data ingestion → AI freshness → NGO + volunteer matching → smart logistics → verified delivery', 4, 14);

  const steps = [
    { num: '1', title: 'Data Ingestion & Preprocessing', body: 'Donors list surplus with quantity, unit, prepared/pickup/expiry timestamps, category, photo and pickup address. Geocoding + validation of every pin.', color: GREEN },
    { num: '2', title: 'AI Freshness Prediction', body: 'Category-aware shelf-life model computes a 0–100 freshness score, safe-hours, spoilage risk (LOW/MEDIUM/HIGH) and 1–5 priority. Rule-based v1 now; Python AI service next.', color: AMBER },
    { num: '3', title: 'NGO + Volunteer Matching', body: 'Scores AVAILABLE volunteers for a claimed donation on distance, availability, vehicle capacity, workload, ETA and rating — ranked 0–100.', color: GREEN_DK },
    { num: '4', title: 'Smart Logistics & Tracking', body: 'OSRM road routing from volunteer to donor to NGO; live GPS positioned on a Leaflet map; status pushed over Socket.IO to both sides.', color: RUST },
    { num: '5', title: 'Verified Delivery & Analytics', body: 'Pickup / transit / delivered confirmation; admin tracking room; dashboards for donors, NGOs and volunteers with meals, kg and CO₂ KPIs.', color: SLATE },
  ];

  steps.forEach((st, i) => {
    const y = 1.8 + i * 1.06;
    s.addShape('rect', { x: 0.7, y, w: 0.62, h: 0.88, fill: { type: 'solid', color: st.color } });
    s.addText(st.num, { x: 0.7, y, w: 0.62, h: 0.88, fontSize: 22, color: WHITE, fontFace: FONT, bold: true, align: 'center', valign: 'middle' });
    s.addShape('rect', { x: 1.42, y, w: 8.08, h: 0.88, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 } });
    s.addText(st.title, { x: 1.6, y: y + 0.1, w: 7.8, h: 0.35, fontSize: 13, color: SLATE, fontFace: FONT, bold: true });
    s.addText(st.body, { x: 1.6, y: y + 0.45, w: 7.8, h: 0.4, fontSize: 10.5, color: SLATE_MD, fontFace: FONT });
  });

  // arrow connectors between steps
  for (let i = 0; i < steps.length - 1; i++) {
    const y = 1.8 + i * 1.06 + 0.44;
    s.addText('›', { x: 1.42 + 0.62 + 0.05, y, w: 0.5, h: 0.3, fontSize: 20, color: GREEN, fontFace: FONT, bold: true, align: 'center' });
  }
  return s;
};

const systemFlow = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'System Flow & Architecture', 'Donation intake → freshness AI → matching engine → route & live tracking → verified delivery', 5, 14);

  // System flow diagram (linear pipeline)
  const cols = 7;
  const cw = 1.22;
  const gap = 0.16;
  const cy = 2.0;
  const ch = 1.7;

  const flow = [
    { label: '1  DONATION\nINTAKE', desc: 'Donor lists surplus', color: GREEN },
    { label: '2  FRESHNESS\nAI', desc: 'Score 0–100 + priority', color: AMBER },
    { label: '3  MATCHING\nENGINE', desc: 'Rank volunteers / NGOs', color: GREEN_DK },
    { label: '4  ROUTE &\nLIVE TRACKING', desc: 'OSRM + GPS + Socket.IO', color: RUST },
    { label: '5  VERIFIED\nDELIVERY', desc: 'Pickup → transit → delivered', color: SLATE },
    { label: '6  FEEDBACK\nLOOP', desc: 'Analytics + retraining', color: GREEN_PANEL },
  ];

  flow.forEach((f, i) => {
    const x = 0.7 + i * (cw + gap);
    s.addShape('rect', { x, y: cy, w: cw, h: ch, fill: { type: 'solid', color: f.color, transparency: 10 }, line: { color: f.color, width: 2 } });
    s.addText(f.label, { x, y: cy + 0.12, w: cw, h: 0.7, fontSize: 10, color: f.color, fontFace: FONT, bold: true, align: 'center', valign: 'middle' });
    s.addText(f.desc, { x, y: cy + 0.85, w: cw, h: 0.55, fontSize: 9, color: SLATE_MD, fontFace: FONT, align: 'center' });
    if (i < flow.length - 1) {
      s.addText('→', { x: x + cw + 0.02, y: cy + 0.3, w: gap - 0.04, h: 0.5, fontSize: 18, color: GREEN, fontFace: FONT, bold: true, align: 'center' });
    }
  });

  // Architecture bands (bottom)
  const bands = [
    { title: 'Donor Portal', items: ['List surplus · photo · pickup window', 'Watch status live', 'Impact dashboard: meals / kg / CO₂'] },
    { title: 'NGO Dashboard', items: ['Nearby donations, urgent first', 'Claim full or partial quantity', 'Surplus map + inventory'] },
    { title: 'Volunteer App', items: ['Route + hand-out spots', 'Live GPS tracking', 'Rescue alerts within radius'] },
    { title: 'Admin View', items: ['Donation monitoring · 6 statuses', 'Delivery monitoring with live map', 'Platform reports & analytics'] },
  ];
  bands.forEach((b, i) => {
    const x = 0.7 + i * 2.25;
    s.addShape('rect', { x, y: 4.5, w: 2.1, h: 1.9, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 } });
    s.addShape('rect', { x, y: 4.5, w: 2.1, h: 0.42, fill: { type: 'solid', color: GREEN } });
    s.addText(b.title, { x, y: 4.54, w: 2.1, h: 0.36, fontSize: 10, color: WHITE, fontFace: FONT, bold: true, align: 'center', valign: 'middle' });
    s.addText(b.items.join('\n'), { x: x + 0.08, y: 4.98, w: 2.0, h: 1.3, fontSize: 8.8, color: SLATE_MD, fontFace: FONT, valign: 'top', paraSpaceAfter: 2 });
  });

  // Cloud + API band
  s.addShape('rect', {
    x: 0.7, y: 6.45, w: 8.6, h: 0.42, fill: { type: 'solid', color: GREEN_PANEL }, line: { color: GREEN, width: 1 },
  });
  s.addText('Cloud API Gateway + Data Services — PostgreSQL / Prisma 7 · Express 5 · Socket.IO · Supabase Auth · OSRM · Leaflet', {
    x: 0.9, y: 6.5, w: 8.2, h: 0.34, fontSize: 9.5, color: SLATE, fontFace: FONT, align: 'center', valign: 'middle',
  });
  return s;
};

const freshnessMatching = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Freshness / Matching Logic', 'Algorithm: Freshness-Aware Matching & Delivery', 6, 14);

  // Algorithm steps
  s.addText('Processing Steps', { x: 0.7, y: 1.75, w: 4.3, h: 0.35, fontSize: 14, color: GREEN_DK, fontFace: FONT, bold: true });
  const steps = ['List surplus · validate inputs · store with geolocation', 'Compute AI freshness prediction (score, safe-hours, risk, priority)', 'Claim / accept: NGO requests, volunteer accepts', 'Match volunteer to pickup using distance + capacity + rating', 'Route: OSRM road geometry, ETA, distance', 'Live GPS + socket push; volunteer completes delivery', 'Admin / analytics: meals, kg, CO₂, delivery-success rate'];
  s.addText(steps.join('\n'), { x: 0.75, y: 2.12, w: 4.4, h: 2.6, fontSize: 10.5, color: SLATE, fontFace: FONT, paraSpaceAfter: 5 });

  // Matching signals — the 6 D-C-A-U-R
  s.addText('Matching Signals', { x: 5.3, y: 1.75, w: 4.3, h: 0.35, fontSize: 14, color: GREEN_DK, fontFace: FONT, bold: true });

  const signals = [
    { letter: 'D', name: 'Donor-to-NGO Distance', desc: 'How far the NGO is from the pickup — closer is cheaper and fresher.' },
    { letter: 'C', name: 'Receiving NGO Capacity', desc: 'Remaining daily capacity vs quantity claimed — partial claims allowed.' },
    { letter: 'A', name: 'Dietary / Suitability', desc: 'Food type, allergens and storage fit against NGO programmes.' },
    { letter: 'U', name: 'Donation Urgency & Feeding Schedule', desc: 'Priority from expiry; align with scheduled meal distribution.' },
    { letter: 'R', name: 'Volunteer Availability & Reliability', desc: 'Availability filter, rating, workload and vehicle capacity.' },
  ];
  signals.forEach((sig, i) => {
    const y = 2.15 + i * 0.95;
    s.addShape('rect', { x: 5.3, y, w: 0.55, h: 0.85, fill: { type: 'solid', color: GREEN } });
    s.addText(sig.letter, { x: 5.3, y, w: 0.55, h: 0.85, fontSize: 20, color: WHITE, fontFace: FONT, bold: true, align: 'center', valign: 'middle' });
    s.addText(sig.name, { x: 5.95, y, w: 3.65, h: 0.32, fontSize: 11, color: SLATE, fontFace: FONT, bold: true });
    s.addText(sig.desc, { x: 5.95, y: y + 0.32, w: 3.65, h: 0.52, fontSize: 9.5, color: SLATE_MD, fontFace: FONT });
  });

  // baseline note
  s.addText('Freshness baseline: rule-based v1 (category shelf-life priors) — the seam where the Python ai-service plugs in later.', {
    x: 0.7, y: 6.85, w: 8.6, h: 0.35, fontSize: 10, color: SLATE_LT, fontFace: FONT, italic: true,
  });
  return s;
};

const innovation = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Key Innovation & Project Outcomes', 'What is innovative — why it matters — freshness baseline — prototype indicators', 7, 14);

  const left = [
    { title: 'Freshness Model Baseline', items: ['Rule-based v1: category shelf-life priors', '0–100 score, safe-hours, LOW/MEDIUM/HIGH risk, priority 1–5', 'Phase 19 rescue sweep speeds up on urgency tiers'] },
    { title: 'AI Service (Python / FastAPI)', items: ['Food classifier (EfficientNet-B0, 20 Indian dishes)', 'Complementary to freshness scoring (Step 96)', 'Written in Python; FastAPI + CPU PyTorch'] },
    { title: 'Smart Matching Engine', items: ['Distance + capacity + dietary + urgency + availability', 'Volunteer ranking 0–100 with breakdown', 'Partial claims with capacity checks'] },
  ];
  left.forEach((b, i) => {
    const y = 1.8 + i * 1.45;
    s.addShape('rect', { x: 0.7, y, w: 4.55, h: 1.35, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 } });
    s.addShape('rect', { x: 0.7, y, w: 0.06, h: 1.35, fill: { type: 'solid', color: GREEN } });
    s.addText(b.title, { x: 0.9, y: y + 0.12, w: 4.2, h: 0.32, fontSize: 12, color: GREEN_DK, fontFace: FONT, bold: true });
    b.items.forEach((it, j) => {
      s.addText(`• ${it}`, { x: 0.92, y: y + 0.46 + j * 0.28, w: 4.15, h: 0.26, fontSize: 9.5, color: SLATE, fontFace: FONT });
    });
  });

  const right = [
    { title: 'Prototype Indicators', items: ['Meals rescued · meals served', 'Food saved (kg) · CO₂ avoided (kg)', 'Delivery success rate · average delivery time'] },
    { title: 'Project Evaluation Metrics', items: ['Rescue latency: time-to-claim vs expiry', 'Matching quality: distance, capacity fit, dietary fit', 'Live tracking: % of active runs with GPS uplink', 'Verification: NGO onboarding completion rate'] },
    { title: 'Why It Matters', items: ['Food is already there — the gap is coordination', 'Meals, kg and CO₂ become public and auditable', 'Every decision is measured; nothing is claimed without evidence'] },
  ];
  right.forEach((b, i) => {
    const y = 1.8 + i * 1.45;
    s.addShape('rect', { x: 5.15, y, w: 4.15, h: 1.35, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 } });
    s.addShape('rect', { x: 5.15, y, w: 0.06, h: 1.35, fill: { type: 'solid', color: AMBER } });
    s.addText(b.title, { x: 5.35, y: y + 0.12, w: 3.8, h: 0.32, fontSize: 12, color: AMBER, fontFace: FONT, bold: true });
    b.items.forEach((it, j) => {
      s.addText(`• ${it}`, { x: 5.37, y: y + 0.46 + j * 0.28, w: 3.75, h: 0.26, fontSize: 9.5, color: SLATE, fontFace: FONT });
    });
  });
  return s;
};

const prototypeInterfaces = (prs) => {
  const s = slide(prs);
  addBg(s, PANEL, GREEN);
  addTitleBlock(s, 'Prototype Interfaces', 'Donor Dashboard · NGO Dashboard · Add Donation · Volunteer Dashboard', 8, 14);

  const apps = [
    {
      title: 'Donor Dashboard',
      desc: 'Overview KPIs (donations listed, food saved, people served, CO₂), upcoming pickup with NGO + volunteer hand-off, recent listings with live status, AI insights from freshness scores.',
      color: GREEN,
    },
    {
      title: 'NGO Dashboard',
      desc: 'Nearby donations ordered by urgency, accepting charities with live status, accepting inventory, delivery-success and monthly growth analytics.',
      color: AMBER,
    },
    {
      title: 'Add Donation',
      desc: 'Form-driven intake: name, category, quantity, unit, prepared / pickup / expiry times, address, optional photo, plus estimated meals and impact preview.',
      color: GREEN_DK,
    },
    {
      title: 'Volunteer Dashboard',
      desc: 'Availability switcher, current assignment with route map, live GPS tracking, rescue & hand-out spots (railway stations, bus stands, shelters), delivery history and impact chart.',
      color: RUST,
    },
  ];

  apps.forEach((a, i) => {
    const x = 0.7 + (i % 2) * (4.55);
    const y = 1.82 + Math.floor(i / 2) * 2.6;
    s.addShape('rect', { x, y, w: 4.35, h: 2.45, fill: { type: 'solid', color: a.color, transparency: 9 }, line: { color: a.color, width: 2 } });
    s.addShape('rect', { x, y, w: 4.35, h: 0.5, fill: { type: 'solid', color: a.color } });
    s.addText(a.title, { x: 0.9, y: y + 0.1, w: 4.0, h: 0.35, fontSize: 14, color: WHITE, fontFace: FONT, bold: true, align: 'center', valign: 'middle' });
    s.addText(a.desc, { x: 0.85, y: y + 0.6, w: 4.1, h: 1.75, fontSize: 10.5, color: SLATE, fontFace: FONT, valign: 'top' });
  });
  return s;
};

const conclusion = (prs) => {
  const s = slide(prs);
  addBg(s, GREEN_LIGHT, GREEN);
  addTitleBlock(s, 'Conclusion, Future Scope & References', 'From waste to worth — one verified delivery at a time', 9, 14);

  s.addShape('rect', {
    x: 0.7, y: 1.9, w: 4.35, h: 2.9, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 0.7, y: 1.9, w: 0.06, h: 2.9, fill: { type: 'solid', color: GREEN } });
  s.addText('Conclusion', { x: 0.9, y: 2.05, w: 4.0, h: 0.4, fontSize: 16, color: GREEN_DK, fontFace: FONT, bold: true });
  addBulletList(s, [
    'Food surplus is a coordination failure, not a scarcity problem',
    'ECOSERVE closes the loop: list → predict freshness → match → route → track → verify',
    'AI reads the clock; the matching engine reads the map; the phone tracks the run',
    'Donors, NGOs and volunteers each get a purpose-built dashboard over one source of truth',
  ], 0.95, 2.5, 4.0, 2.2, 11, 0.16, '•');

  s.addShape('rect', {
    x: 5.15, y: 1.9, w: 4.15, h: 2.9, fill: { type: 'solid', color: WHITE }, line: { color: 'E2E8F0', width: 1 },
  });
  s.addShape('rect', { x: 5.15, y: 1.9, w: 0.06, h: 2.9, fill: { type: 'solid', color: AMBER } });
  s.addText('Future Scope', { x: 5.35, y: 2.05, w: 3.8, h: 0.4, fontSize: 16, color: AMBER, fontFace: FONT, bold: true });
  addBulletList(s, [
    'Replace rule-based freshness with the Python ai-service model',
    'Smart routing: live traffic-aware OSRM re-routing for volunteers',
    'Voice / chat assistant for donors and volunteers in Indian languages',
    'Cold-chain & sensor data for temperature-sensitive surplus',
    'Predictive demand: NGO plates before the expiry window closes',
  ], 5.4, 2.5, 3.7, 2.2, 11, 0.16, '•');

  s.addShape('rect', {
    x: 0.7, y: 5.0, w: 8.6, h: 1.8, fill: { type: 'solid', color: GREEN_LIGHT }, line: { color: GREEN, width: 1 },
  });
  s.addText('References', { x: 0.9, y: 5.15, w: 8.2, h: 0.35, fontSize: 14, color: GREEN_DK, fontFace: FONT, bold: true });
  s.addText([
    { text: 'Ecoserve repository — architecture, API design, docs (ecoserve/docs)', options: { breakLine: true } },
    { text: 'Backend: Express 5 + TypeScript + Prisma 7 + Socket.IO + PostgreSQL (Supabase-hosted)', options: { breakLine: true } },
    { text: 'Frontend: React 19 + Vite + TypeScript + Tailwind v4 · maps via Leaflet · charts via Recharts', options: { breakLine: true } },
    { text: 'AI service: Python / FastAPI (food classifier, EfficientNet-B0)', options: { breakLine: true } },
    { text: 'Deployments: frontend on Vercel, backend + AI service on Render', options: {} },
  ], { x: 0.95, y: 5.55, w: 8.2, h: 1.15, fontSize: 11, color: SLATE, fontFace: FONT, valign: 'top', paraSpaceAfter: 4 });
  return s;
};

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
const prs = new PptxGenJS({
  size: [10, 7.5],
  useShortFileName: false,
});

cover(prs);
sectionHeader(prs, '2', 'Problem Statement & Objectives', 'Donor · NGO · Volunteer · Admin — four roles, one data model');
intro(prs);
problemStatement(prs);
literature(prs);
methodology(prs);
systemFlow(prs);
freshnessMatching(prs);
innovation(prs);
prototypeInterfaces(prs);
conclusion(prs);

mkdirSync(join(__dirname, 'artifacts'), { recursive: true });
const buffer = await prs.write({ outputType: 'nodebuffer' });
writeFileSync(join(__dirname, 'index.pptx'), buffer);
console.log(`\u2705 Generated ${OUT}  (${Math.round(buffer.length / 1024)} KB)`);

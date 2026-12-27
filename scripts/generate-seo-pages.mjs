import fs from 'node:fs';
import path from 'node:path';

const SITE_ORIGIN = 'https://www.somplay.online';
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const BASE_HTML_PATH = path.join(DIST_DIR, 'index.html');

const ROUTES = [
  {
    dir: 'coins',
    path: '/coins',
    crumb: 'eFootball Coins',
    title: 'Buy eFootball Coins Somalia — Top Up Online | SOMPLAY',
    description:
      'Recharge eFootball Coins online in Somalia with Hormuud EVC Plus, Golis SAHAL & ZAAD Dollar. Sida eFootball Coins loogu shubto si fudud oo ammaan ah.',
    h1: 'Buy eFootball Coins Somalia — Top Up & Recharge Online',
    body: 'Purchase eFootball Coins on Android using Somali mobile wallets: Hormuud EVC Plus, Golis SAHAL, and ZAAD Dollar. Track payment verification and delivery live inside My Orders on SOMPLAY (Som Play / Somali Play).',
    extraHeading: 'Sida eFootball Coins loogu shubto',
    extraBody:
      'Dooro xirmada Coins ee aad rabto, ku bixi mobile wallet (EVC Plus, SAHAL, ama ZAAD Dollar), kadibna si toos ah ula soco dalabkaaga ilaa laguugu shubo.',
  },
  {
    dir: 'discounts',
    path: '/discounts',
    crumb: 'Discount Offers',
    title: 'eFootball Coins & Pack Discounts Somalia | SOMPLAY Offers',
    description:
      'Browse active eFootball Coin discount offers in Somalia on SOMPLAY. Pay easily via mobile wallet (EVC Plus, SAHAL, ZAAD) and track your order live.',
    h1: 'eFootball Coins & Pack Discounts — SOMPLAY Somalia',
    body: 'Check current eFootball Coins discount offers and promotional packages for Somali Android gamers. Checkout safely via Hormuud EVC Plus, Golis SAHAL, or ZAAD Dollar.',
    extraHeading: 'Qiimo-dhimista Coins & Packs',
    extraBody:
      'Marka dalabyada qiimo-dhimista ay diyaar yihiin, halkan ayaad ka heli kartaa qiimaha ugu fiican ee eFootball Coins iyo xirmooyinka la soo bandhigay.',
  },
  {
    dir: 'players',
    path: '/players',
    crumb: 'Players & Offers',
    title: 'eFootball Players for Sale (Players iib ah / Shax Beec ah) | SOMPLAY',
    description:
      'Discover eFootball player offers in Somalia (Players iib ah & Shax beec ah). Safe local checkout via EVC Plus, Golis SAHAL & ZAAD Dollar on SOMPLAY.',
    h1: 'eFootball Players for Sale — Players iib ah / Shax Beec ah',
    body: 'Browse available eFootball player offers (Players iib ah, Ciyaartoy iib ah, and Shax beec ah) on SOMPLAY Somalia. Pay locally with EVC Plus, SAHAL, or ZAAD Dollar.',
    extraHeading: 'Ku saabsan Shax beec ah',
    extraBody:
      'Bulshada eFootball ee Soomaaliya dhexdeeda, Shax beec ah waxay la macno tahay ciyaartoy ama koox iib ah oo diyaar ku ah dukaanka Players marka ay soo baxaan.',
  },
  {
    dir: 'player-training',
    path: '/player-training',
    crumb: 'Player Training',
    title: 'eFootball Player Training Builds (Shax Free ah) | SOMPLAY',
    description:
      'Explore free eFootball player training builds, progression stats & attribute guides for Somali gamers on SOMPLAY. Level up kooxdaada eFootball.',
    h1: 'eFootball Player Training Builds — Free Guides (Shax Free ah)',
    body: 'Free eFootball player training progression guides and attribute distributions to help Somali gamers build stronger squads (Kooxdaada eFootball) on SOMPLAY.',
    extraHeading: 'Tababarka Ciyaartoyda (Bilaash)',
    extraBody:
      'Qaybtani waa bilaash (Shax free ah) waxayna ku tusaysaa sida saxda ah ee loo tababaro ciyaartoyda eFootball.',
  },
  {
    dir: 'community',
    path: '/community',
    crumb: 'Community',
    title: 'Somali eFootball Gaming Community | Bulshada SOMPLAY',
    description:
      'Join Bulshada Gaming-ka Soomaaliyeed on SOMPLAY. Share posts, vote in polls, connect with Somali eFootball players, and discuss online gaming.',
    h1: 'SOMPLAY — Somali eFootball & Online Gaming Community',
    body: 'Connect with Bulshada Gaming-ka Soomaaliyeed. Share posts, images, and polls, follow fellow players, and discuss eFootball Coins, Packs, and strategies.',
    extraHeading: 'Ciyaaraha Online-ka ee Soomaaliya',
    extraBody:
      'La sheekayso ciyaartoyda Soomaaliyeed, ka qaybgal cod-bixinta (polls), oo la wadaag kooxdaada eFootball bulshada SOMPLAY.',
  },
  {
    dir: 'tournaments',
    path: '/tournaments',
    crumb: 'Tournaments',
    title: 'Somali eFootball Tournaments (Coming Soon) | SOMPLAY',
    description:
      'SOMPLAY Somali eFootball tournaments are coming soon. Join the Somali gaming community to stay updated on upcoming brackets, rules & registrations.',
    h1: 'SOMPLAY Somali eFootball Tournaments — Coming Soon',
    body: 'Organized Somali eFootball tournaments are currently in preparation on SOMPLAY. Check back soon or join the community feed for announcements.',
    extraHeading: 'Tartamada eFootball (Dhawaan)',
    extraBody:
      'Tartamada eFootball ee SOMPLAY hadda waa diyaargarow — wali lama furin diiwaangelinta.',
  },
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildRouteHtml(baseHtml, route) {
  const canonicalUrl = `${SITE_ORIGIN}${route.path}`;
  const safeTitle = escapeHtml(route.title);
  const safeDesc = escapeHtml(route.description);

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'SOMPLAY',
        item: `${SITE_ORIGIN}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: route.crumb,
        item: canonicalUrl,
      },
    ],
  });

  let html = baseHtml;

  // Replace <title>
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);

  // Replace meta description
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${safeDesc}" />`
  );

  // Replace canonical & hreflang URLs
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${canonicalUrl}" />`
  );
  html = html.replace(
    /<link\s+rel="alternate"\s+hreflang="en"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="alternate" hreflang="en" href="${canonicalUrl}" />`
  );
  html = html.replace(
    /<link\s+rel="alternate"\s+hreflang="so"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="alternate" hreflang="so" href="${canonicalUrl}" />`
  );
  html = html.replace(
    /<link\s+rel="alternate"\s+hreflang="x-default"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="alternate" hreflang="x-default" href="${canonicalUrl}" />`
  );

  // Replace Open Graph URL / title / description
  html = html.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${canonicalUrl}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${safeDesc}" />`
  );

  // Replace Twitter title / description
  html = html.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:description" content="${safeDesc}" />`
  );

  // Inject BreadcrumbList JSON-LD right before </head>
  html = html.replace(
    /<\/head>/i,
    `    <script type="application/ld+json">${breadcrumbJsonLd}</script>\n  </head>`
  );

  // Replace <noscript> content with route-specific semantic Somali/English copy
  const noscriptBlock = `<noscript>
      <main style="max-width:760px;margin:0 auto;padding:24px 16px;font-family:sans-serif;line-height:1.6;color:#111827;">
        <header>
          <h1>${escapeHtml(route.h1)}</h1>
          <p>${escapeHtml(route.body)}</p>
        </header>
        <section>
          <h2>${escapeHtml(route.extraHeading)}</h2>
          <p>${escapeHtml(route.extraBody)}</p>
        </section>
        <nav aria-label="SOMPLAY Sections">
          <h2>Explore SOMPLAY</h2>
          <ul>
            <li><a href="${SITE_ORIGIN}/">Home &amp; Somali eFootball Community</a></li>
            <li><a href="${SITE_ORIGIN}/coins">eFootball Coins Somalia</a></li>
            <li><a href="${SITE_ORIGIN}/discounts">Discount Offers</a></li>
            <li><a href="${SITE_ORIGIN}/players">Players &amp; Offers (Players iib ah / Shax beec ah)</a></li>
            <li><a href="${SITE_ORIGIN}/player-training">Player Training (Shax free ah)</a></li>
            <li><a href="${SITE_ORIGIN}/community">Community &amp; Polls</a></li>
            <li><a href="${SITE_ORIGIN}/tournaments">Tournaments (Coming Soon)</a></li>
          </ul>
        </nav>
      </main>
    </noscript>`;

  html = html.replace(/<noscript>[\s\S]*?<\/noscript>/i, noscriptBlock);
  return html;
}

if (!fs.existsSync(BASE_HTML_PATH)) {
  console.error('Missing dist/index.html — run vite build first.');
  process.exit(1);
}

const baseHtml = fs.readFileSync(BASE_HTML_PATH, 'utf8');
for (const route of ROUTES) {
  const outDir = path.join(DIST_DIR, route.dir);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'index.html');
  fs.writeFileSync(outPath, buildRouteHtml(baseHtml, route), 'utf8');
  console.log(`Generated SEO snapshot: dist/${route.dir}/index.html -> ${SITE_ORIGIN}${route.path}`);
}

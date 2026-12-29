import type { AppRoute, HomeFeedTab, StoreProduct } from '../types/database';

export const SITE_ORIGIN = 'https://www.somplay.online';
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/og-image.jpg`;

export interface PageSeoMeta {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
}

export const HOME_TAB_PATHS: Record<HomeFeedTab, string> = {
  community: '/',
  coins_packs: '/coins',
  player_training: '/player-training',
  tournament: '/tournaments',
};

export const PUBLIC_ROUTE_PATHS: Partial<Record<AppRoute, string>> = {
  coins_packs_coins: '/coins',
  coins_packs_discount: '/discounts',
  coins_packs_player: '/players',
  friends: '/friends',
};

export function parseInitialPathRoute(): {
  route: AppRoute;
  homeTab: HomeFeedTab;
} | null {
  if (typeof window === 'undefined') return null;
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';
  switch (rawPath.toLowerCase()) {
    case '/':
      return null;
    case '/community':
      return { route: 'home', homeTab: 'community' };
    case '/coins':
    case '/store':
    case '/coins-packs':
      return { route: 'coins_packs_coins', homeTab: 'coins_packs' };
    case '/discounts':
    case '/discount':
      return { route: 'coins_packs_discount', homeTab: 'coins_packs' };
    case '/players':
    case '/player':
      return { route: 'coins_packs_player', homeTab: 'coins_packs' };
    case '/player-training':
    case '/training':
      return { route: 'home', homeTab: 'player_training' };
    case '/tournaments':
    case '/tournament':
      return { route: 'home', homeTab: 'tournament' };
    case '/friends':
      return { route: 'friends', homeTab: 'community' };
    default:
      return null;
  }
}

export function getCanonicalPathForState(
  route: AppRoute,
  homeTab: HomeFeedTab
): string {
  if (route === 'home') {
    return HOME_TAB_PATHS[homeTab] ?? '/';
  }
  return PUBLIC_ROUTE_PATHS[route] ?? '/';
}

export function getPageSeoMeta(
  route: AppRoute,
  homeTab: HomeFeedTab
): PageSeoMeta {
  if (route === 'home') {
    switch (homeTab) {
      case 'coins_packs':
        return {
          title: 'Buy eFootball Coins Somalia | SOMPLAY Store (EVC, SAHAL, ZAAD)',
          description:
            'Buy & top up eFootball Coins, discount offers & player offers in Somalia. Fast Android mobile wallet payment via EVC Plus, Golis SAHAL & ZAAD Dollar.',
          path: '/coins',
        };
      case 'player_training':
        return {
          title: 'eFootball Player Training Builds (Shax Free ah) | SOMPLAY',
          description:
            'Explore free eFootball player training builds, progression stats & attribute guides for Somali gamers on SOMPLAY. Level up your squad the smart way.',
          path: '/player-training',
        };
      case 'tournament':
        return {
          title: 'Somali eFootball Tournaments (Coming Soon) | SOMPLAY',
          description:
            'SOMPLAY Somali eFootball tournaments are coming soon. Join the Somali gaming community to stay updated on upcoming brackets, rules & registrations.',
          path: '/tournaments',
        };
      case 'community':
      default:
        return {
          title: 'SOMPLAY — eFootball Coins Somalia, Players & Gaming Community',
          description:
            'Buy eFootball Coins, discounts, and player offers in Somalia with EVC Plus, SAHAL & ZAAD. Free player training guides and Somali eFootball community.',
          path: '/',
        };
    }
  }

  switch (route) {
    case 'coins_packs_coins':
      return {
        title: 'Buy eFootball Coins Somalia — Top Up Online | SOMPLAY',
        description:
          'Recharge eFootball Coins online in Somalia with Hormuud EVC Plus, Golis SAHAL & ZAAD Dollar. Sida eFootball Coins loogu shubto si fudud oo ammaan ah.',
        path: '/coins',
      };
    case 'coins_packs_discount':
      return {
        title: 'eFootball Coins & Pack Discounts Somalia | SOMPLAY Offers',
        description:
          'Browse active eFootball Coin discount offers in Somalia on SOMPLAY. Pay easily via mobile wallet (EVC Plus, SAHAL, ZAAD) and track your order live.',
        path: '/discounts',
      };
    case 'coins_packs_player':
      return {
        title: 'eFootball Players for Sale (Players iib ah / Shax Beec ah) | SOMPLAY',
        description:
          'Discover eFootball player offers in Somalia (Players iib ah & Shax beec ah). Safe local checkout via EVC Plus, Golis SAHAL & ZAAD Dollar on SOMPLAY.',
        path: '/players',
      };
    case 'friends':
      return {
        title: 'Somali eFootball Players & Friends | SOMPLAY Community',
        description:
          'Connect with fellow Somali eFootball players, find friends, and grow inside Bulshada Gaming-ka Soomaaliyeed on SOMPLAY.',
        path: '/friends',
      };
    case 'player_detail':
      return {
        title: 'eFootball Player Training Guide | SOMPLAY',
        description:
          'Detailed eFootball player training attributes and progression build guide on SOMPLAY.',
        path: '/player-training',
      };
    case 'admin_dashboard':
    case 'employee_dashboard':
    case 'influencer_dashboard':
    case 'coins_packs_admin':
    case 'player_training_admin':
    case 'messages':
    case 'create':
    case 'profile':
      return {
        title: 'SOMPLAY — Account & Management',
        description: 'SOMPLAY Somali eFootball platform.',
        path: '/',
        noindex: true,
      };
    default:
      return {
        title: 'SOMPLAY — eFootball Coins Somalia, Players & Gaming Community',
        description:
          'Buy eFootball Coins, discounts, and player offers in Somalia with EVC Plus, SAHAL & ZAAD. Free player training guides and Somali eFootball community.',
        path: '/',
      };
  }
}

function upsertMetaTag(
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>(
    `meta[${attrName}="${attrValue}"]`
  );
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string) {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]'
  );
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function setDynamicJsonLd(payload: Record<string, unknown> | null) {
  if (typeof document === 'undefined') return;
  const id = 'somplay-dynamic-jsonld';
  let script = document.getElementById(id) as HTMLScriptElement | null;
  if (!payload) {
    if (script) script.remove();
    return;
  }
  if (!script) {
    script = document.createElement('script');
    script.id = id;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(payload);
}

export function applyPageSeo(meta: PageSeoMeta) {
  if (typeof document === 'undefined') return;
  const canonicalUrl = `${SITE_ORIGIN}${meta.path === '/' ? '/' : meta.path}`;
  document.title = meta.title;
  upsertMetaTag('name', 'description', meta.description);
  upsertMetaTag(
    'name',
    'robots',
    meta.noindex
      ? 'noindex, nofollow'
      : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
  );
  upsertCanonicalLink(canonicalUrl);
  upsertMetaTag('property', 'og:title', meta.title);
  upsertMetaTag('property', 'og:description', meta.description);
  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('property', 'og:image', DEFAULT_OG_IMAGE);
  upsertMetaTag('name', 'twitter:title', meta.title);
  upsertMetaTag('name', 'twitter:description', meta.description);
  upsertMetaTag('name', 'twitter:image', DEFAULT_OG_IMAGE);
}

export function buildStoreProductListJsonLd(
  category: 'discount' | 'coins' | 'player',
  products: StoreProduct[],
  path: string
): Record<string, unknown> | null {
  if (products.length === 0) return null;
  const categoryName =
    category === 'coins'
      ? 'eFootball Coins'
      : category === 'discount'
        ? 'eFootball Discount Offers'
        : 'eFootball Players & Offers';

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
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
            name: categoryName,
            item: `${SITE_ORIGIN}${path}`,
          },
        ],
      },
      {
        '@type': 'ItemList',
        name: `${categoryName} — SOMPLAY Somalia`,
        url: `${SITE_ORIGIN}${path}`,
        numberOfItems: products.length,
        itemListElement: products.slice(0, 20).map((product, index) => {
          const itemName =
            product.name?.trim() ||
            (product.coin_amount
              ? `${product.coin_amount.toLocaleString()} eFootball Coins`
              : categoryName);
          return {
            '@type': 'ListItem',
            position: index + 1,
            item: {
              '@type': 'Product',
              name: itemName,
              image: product.image_url || DEFAULT_OG_IMAGE,
              category: categoryName,
              offers: {
                '@type': 'Offer',
                price: Number(product.current_price).toFixed(2),
                priceCurrency: 'USD',
                availability: 'https://schema.org/InStock',
                url: `${SITE_ORIGIN}${path}`,
              },
            },
          };
        }),
      },
    ],
  };
}

export function syncBrowserUrlPath(
  nextPath: string,
  options?: { replace?: boolean }
) {
  if (typeof window === 'undefined') return;
  const normalizedCurrent = window.location.pathname.replace(/\/+$/, '') || '/';
  const normalizedNext = nextPath.replace(/\/+$/, '') || '/';
  if (normalizedCurrent === normalizedNext) return;
  // Preserve query parameters only if navigating to player detail or staff dashboards
  const search = window.location.search;
  const params = new URLSearchParams(search);
  const keepSearch =
    params.has('ref') ||
    params.has('player') ||
    params.has('route') ||
    params.has('view') ||
    params.has('panel');
  const targetUrl = `${normalizedNext}${keepSearch ? search : ''}${window.location.hash}`;
  if (options?.replace) {
    window.history.replaceState({}, '', targetUrl);
  } else {
    window.history.pushState({}, '', targetUrl);
  }
}

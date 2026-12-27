import { memo, type MouseEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AppRoute, HomeFeedTab } from '../types/database';

interface SeoInfoSectionProps {
  onNavigateTab: (tab: HomeFeedTab) => void;
  onNavigateCategory: (category: 'discount' | 'coins' | 'player') => void;
  onNavigateRoute?: (route: AppRoute) => void;
}

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'Sidee eFootball Coins loogu shubtaa ama loo iibsadaa SOMPLAY?',
    a: 'Gal qaybta Coins, dooro xirmada Coins ee Android, kadibna ku bixi lacagta adigoo isticmaalaya Hormuud EVC Plus, Golis SAHAL, ama ZAAD Dollar. Dalabkaaga waxaad si toos ah uga la socon kartaa qaybta My Orders.',
  },
  {
    q: 'Coins ma lagu shuban karaa mobile gudaha Soomaaliya?',
    a: 'Haa. SOMPLAY waxaa loogu dhisay ciyaartoyda mobile-ka ee Soomaaliya si ay si fudud ugaga iibsadaan eFootball Coins mobile-kooda iyagoo isticmaalaya mobile wallets-ka gudaha.',
  },
  {
    q: 'Maxay ka dhigan tahay Shax beec ah iyo Shax free ah?',
    a: "Bulshada eFootball ee Soomaaliya, 'Shax beec ah' waxay tilmaamaysaa ciyaartoy ama account/koox iib ah (Players iib ah) oo ku jira qaybta Players marka ay diyaar yihiin. 'Shax free ah' waxay tilmaamaysaa builds-ka tababarka bilaashka ah (Player Training), talooyinka, iyo qoraallada ay bulshadu wadaagto.",
  },
  {
    q: 'SOMPLAY ma bixisaa Coins free ah?',
    a: 'Maya. eFootball Coins waa lacag rasmi ah oo gudaha ciyaarta ah oo lagu iibsado qiimo macquul ah iyo qiimo-dhimis (Discounts). Adeegyada bilaashka ah ee SOMPLAY waxaa ka mid ah Player Training builds, wada-sheekaysiga bulshada, polls, iyo talooyinka kooxdaada eFootball.',
  },
  {
    q: 'Are SOMPLAY, Som Play, Somali Play & Soomaali Play the same site?',
    a: 'Yes. Our official brand name is SOMPLAY (www.somplay.online). Common search spellings like Som Play, Somali Play, Soomaali Play, Somblay, SoomaPlay, Soomaali Baleey, or SoomaBleey all refer to this platform.',
  },
];

export const SeoInfoSection = memo(function SeoInfoSection({
  onNavigateTab,
  onNavigateCategory,
}: SeoInfoSectionProps) {
  const handleLinkClick = (
    e: MouseEvent<HTMLAnchorElement>,
    action: () => void
  ) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    action();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer
      aria-label="About SOMPLAY and Frequently Asked Questions"
      className="mt-4 px-2.5 md:px-0 pb-4"
    >
      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 sm:p-5 space-y-4 text-[#374151]">
        <div className="space-y-1.5">
          <h2 className="font-display text-sm sm:text-[15px] font-bold text-[#111827]">
            SOMPLAY — Somali eFootball Community, Coins &amp; Players
          </h2>
          <p className="text-xs leading-relaxed text-[#4B5563]">
            Welcome to <strong>SOMPLAY</strong> (SOMPLAY Somalia) — Bulshada
            Gaming-ka Soomaaliyeed ee ciyaaraha online-ka iyo eFootball. Buy
            eFootball Coins online, check active Discounts, browse{' '}
            <strong>Players iib ah / Shax beec ah</strong> when available, and
            explore free <strong>Player Training</strong> builds (
            <em>Shax free ah</em>) to level up kooxdaada eFootball. Pay locally
            with <strong>Hormuud EVC Plus</strong>,{' '}
            <strong>Golis SAHAL</strong>, or <strong>ZAAD Dollar</strong>.
          </p>
        </div>

        <nav
          aria-label="Quick SOMPLAY links"
          className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-semibold"
        >
          <a
            href="/coins"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateCategory('coins'))
            }
            className="text-[#D90429] hover:underline"
          >
            eFootball Coins
          </a>
          <a
            href="/discounts"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateCategory('discount'))
            }
            className="text-[#D90429] hover:underline"
          >
            Discount Offers
          </a>
          <a
            href="/players"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateCategory('player'))
            }
            className="text-[#D90429] hover:underline"
          >
            Players &amp; Offers
          </a>
          <a
            href="/player-training"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateTab('player_training'))
            }
            className="text-[#111827] hover:text-[#D90429] hover:underline"
          >
            Player Training
          </a>
          <a
            href="/community"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateTab('community'))
            }
            className="text-[#111827] hover:text-[#D90429] hover:underline"
          >
            Community
          </a>
          <a
            href="/tournaments"
            onClick={(e) =>
              handleLinkClick(e, () => onNavigateTab('tournament'))
            }
            className="text-[#6B7280] hover:text-[#111827] hover:underline"
          >
            Tournaments (Coming Soon)
          </a>
        </nav>

        <div className="pt-2 border-t border-black/[0.06] space-y-1.5">
          <h3 className="font-display text-xs font-bold uppercase tracking-wide text-[#6B7280]">
            Su&apos;aalaha Badanaa La Isweydiiyo &amp; FAQ
          </h3>
          <div className="divide-y divide-black/[0.06]">
            {FAQ_ITEMS.map((item) => (
              <details key={item.q} className="group py-2">
                <summary className="list-none cursor-pointer flex items-center justify-between gap-2 text-xs font-semibold text-[#111827] hover:text-[#D90429] transition-colors">
                  <span>{item.q}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
                  {item.a}
                </p>
              </details>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-[#6B7280] pt-1 border-t border-black/[0.05]">
          © {new Date().getFullYear()} SOMPLAY (www.somplay.online) — eFootball Top
          Up Somalia &amp; Somali Gaming Community.
        </p>
      </div>
    </footer>
  );
});

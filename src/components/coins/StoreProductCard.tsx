import { memo, useCallback, useEffect, useState } from 'react';
import { Coins, Percent, User } from 'lucide-react';
import { formatUsdPrice } from '../../services/storeProducts';
import type { StoreProduct } from '../../types/database';

interface StoreProductCardProps {
  product: StoreProduct;
  onSelect?: (product: StoreProduct) => void;
}

export const StoreProductCard = memo(function StoreProductCard({
  product,
  onSelect,
}: StoreProductCardProps) {
  const isDiscount = product.product_type === 'discount';
  const isCoins = product.product_type === 'coins';
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [product.image_url]);

  const handleClick = useCallback(() => {
    onSelect?.(product);
  }, [onSelect, product]);

  const displayTitle =
    isCoins && product.coin_amount && !product.name
      ? `${product.coin_amount.toLocaleString()} Coins`
      : product.name;

  const hasOriginalPrice =
    product.original_price !== null &&
    product.original_price > product.current_price;

  return (
    <button
      type="button"
      onClick={onSelect ? handleClick : undefined}
      className={`group w-full h-full bg-white hover:bg-[#FCFCFD] rounded-xl border border-black/[0.07] hover:border-black/[0.13] shadow-[0_1px_5px_rgba(0,0,0,0.03)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.06)] overflow-hidden flex flex-col items-stretch text-center transition-all ${
        onSelect ? 'cursor-pointer active:scale-[0.99]' : 'cursor-default'
      }`}
    >
      {/* Edge-to-Edge Compact 1:1 Product Image Area */}
      <div className="w-full aspect-square bg-[#F8F9FA] overflow-hidden shrink-0">
        {product.image_url && !imgError ? (
          <img
            src={product.image_url}
            alt={`${displayTitle} — eFootball ${
              isDiscount ? 'Discount Offer' : isCoins ? 'Coins Top Up' : 'Player Offer'
            } | SOMPLAY`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className={`w-full h-full object-cover block transition-transform duration-200 group-hover:scale-[1.03] ${
              product.product_type === 'player' ? 'object-top' : 'object-center'
            }`}
          />
        ) : (
          <div className="w-full h-full bg-[#F8F9FA] flex items-center justify-center text-[#D90429]/85">
            {isDiscount ? (
              <Percent className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={2} />
            ) : isCoins ? (
              <Coins className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.8} />
            ) : (
              <User className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.8} />
            )}
          </div>
        )}
      </div>

      {/* Compact Product Name & Red Price Pill */}
      <div className="w-full flex-1 p-1.5 sm:p-2 flex flex-col items-center">
        <h3 className="w-full font-display text-[11px] sm:text-[12px] font-bold text-[#111827] leading-snug line-clamp-1 px-0.5 mb-1">
          {displayTitle}
        </h3>

        <div className="w-full mt-auto">
          <div className="w-full h-[26px] sm:h-[28px] px-1.5 sm:px-2 rounded-full bg-[#D90429] group-hover:bg-[#B80322] text-white font-display font-bold text-[11px] sm:text-[12px] flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden shadow-[0_1px_4px_rgba(217,4,41,0.22)] transition-colors">
            <span className="tabular-nums">{formatUsdPrice(product.current_price)}</span>
            {hasOriginalPrice && (
              <span className="text-[9.5px] sm:text-[10px] font-medium text-white/75 line-through tabular-nums">
                {formatUsdPrice(product.original_price!)}
              </span>
            )}
          </div>
        </div>
      </div>
    </button>
  );
});

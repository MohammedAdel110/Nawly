export interface CategoryVisual {
  icon: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  bannerGradient: string;
  coverImage: string;
  accentPillClass: string;
}

export function getCategoryVisual(
  categoryNameOrId: string | null | undefined,
  iconRef?: string | null,
): CategoryVisual {
  const key = `${iconRef ?? ''} ${categoryNameOrId ?? ''}`.toLowerCase();

  if (
    key.includes('bakery') ||
    key.includes('sweet') ||
    key.includes('مخابز') ||
    key.includes('أفران') ||
    key.includes('حلويات')
  ) {
    return {
      icon: 'bakery_dining',
      bgClass: 'bg-amber-50',
      textClass: 'text-amber-700',
      borderClass: 'border-amber-200/80',
      bannerGradient: 'from-[#2A1808] via-[#5C320E] to-[#9A4E12]',
      coverImage: 'images/cat-bakery.jpg',
      accentPillClass: 'bg-amber-500/20 text-amber-200 border-amber-400/30',
    };
  }

  if (
    key.includes('grocery') ||
    key.includes('supermarket') ||
    key.includes('بقالة') ||
    key.includes('سوبر')
  ) {
    return {
      icon: 'shopping_basket',
      bgClass: 'bg-emerald-50',
      textClass: 'text-emerald-700',
      borderClass: 'border-emerald-200/80',
      bannerGradient: 'from-[#0B261C] via-[#114232] to-[#0F1D33]',
      coverImage: 'images/cat-grocery.jpg',
      accentPillClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
    };
  }

  if (
    key.includes('pharmacy') ||
    key.includes('wellness') ||
    key.includes('صيدل') ||
    key.includes('طبية')
  ) {
    return {
      icon: 'local_pharmacy',
      bgClass: 'bg-sky-50',
      textClass: 'text-sky-700',
      borderClass: 'border-sky-200/80',
      bannerGradient: 'from-[#0B2239] via-[#123A5E] to-[#0F1D33]',
      coverImage: 'images/cat-pharmacy.jpg',
      accentPillClass: 'bg-sky-500/20 text-sky-200 border-sky-400/30',
    };
  }

  if (
    key.includes('produce') ||
    key.includes('butcher') ||
    key.includes('خضار') ||
    key.includes('فاكهة') ||
    key.includes('جزارة')
  ) {
    return {
      icon: 'eco',
      bgClass: 'bg-lime-50',
      textClass: 'text-lime-700',
      borderClass: 'border-lime-200/80',
      bannerGradient: 'from-[#162912] via-[#284B1E] to-[#0F1D33]',
      coverImage: 'images/cat-produce.jpg',
      accentPillClass: 'bg-lime-500/20 text-lime-200 border-lime-400/30',
    };
  }

  // Default: Restaurants, Grills & Prepared Food
  return {
    icon: 'restaurant',
    bgClass: 'bg-orange-50',
    textClass: 'text-orange-700',
    borderClass: 'border-orange-200/80',
    bannerGradient: 'from-[#2A1006] via-[#59200B] to-[#0F1D33]',
    coverImage: 'images/cat-restaurants.jpg',
    accentPillClass: 'bg-orange-500/20 text-orange-200 border-orange-400/30',
  };
}

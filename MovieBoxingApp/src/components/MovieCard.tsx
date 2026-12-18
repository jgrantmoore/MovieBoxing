import React from 'react';
import { View, Text, Image } from 'react-native';
import { text as color, fontScale } from '../theme/tokens';
import { formatCurrency, describeCurrency } from '../utils/formatCurrency';

// 1. Define the Props Interface
interface MovieCardProps {
  movieId?: number;
  isBench?: boolean;
  title?: string;
  posterUrl?: string | null;
  boxOffice?: number;
  releaseDate?: string | null;
  compact?: boolean ; // Optional prop to control compact styling
  isSelected?: boolean; // Optional prop to indicate if the card is selected
}

export const MovieCard: React.FC<MovieCardProps> = ({
  movieId = 0,
  isBench = false,
  title = "Open Slot",
  posterUrl = null,
  boxOffice = 0,
  releaseDate = null ,
  compact = false,
  isSelected = false
}) => {
  const isEmpty = movieId === 0;

  // 2. Date Logic with Type Safety
  const dateStr = (releaseDate && !isEmpty)
    ? (releaseDate.endsWith('Z') ? releaseDate : `${releaseDate}T00:00:00Z`)
    : null;

  const relDateUTC = dateStr ? new Date(dateStr) : null;

  // 4. Dynamic Border Styling
  //
  // These three states are the card's whole status layer, and until now they
  // were encoded in border colour alone - invisible to a screen reader and
  // unguessable to anyone else. `releaseStatus` names the same three states so
  // the accessibility label below can say them out loud. (The legend that makes
  // them visible to sighted users is critique finding F3, still open.)
  let borderClass = "border-neutral-800 bg-neutral-900/40";
  let releaseStatus: 'released' | 'opening soon' | 'upcoming' | null = null;
  if (relDateUTC && !isNaN(relDateUTC.getTime())) {
    const now = new Date();
    const oneMonthFromNow = new Date();
    oneMonthFromNow.setMonth(now.getMonth() + 1);

    if (relDateUTC <= now) {
      releaseStatus = 'released';
      if (!isSelected) borderClass = "border-green-500/40 bg-green-500/10";
    } else if (relDateUTC <= oneMonthFromNow) {
      releaseStatus = 'opening soon';
      if (!isSelected) borderClass = "border-orange-500/40 bg-orange-500/10";
    } else {
      releaseStatus = 'upcoming';
    }
    borderClass = isSelected ? "border-[2.5px] border-red-600 bg-red-600/10" : borderClass;
  }

  // 3. Box Office
  //
  // `null` means "no figure yet" rather than zero, which is the distinction
  // the old formatter could not make (UI-002): an unreleased film has not
  // earned nothing, it has not opened. A released film that genuinely took
  // nothing still shows $0.
  const revenueValue =
    !isEmpty && (boxOffice > 0 || releaseStatus === 'released') ? boxOffice : null;

  const dateLabel = relDateUTC
    ? relDateUTC.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' })
    : 'Date TBD';

  // One spoken sentence per card, instead of four unlabeled text nodes. Reads
  // as: "The Devil Wears Prada 2, starter, released, May 1 26, $608.0M".
  const accessibilityLabel = isEmpty
    ? `Open roster spot, ${isBench ? 'bench' : 'starter'}`
    : [
        title,
        isBench ? 'bench' : 'starter',
        releaseStatus,
        dateLabel,
        describeCurrency(revenueValue),
      ].filter(Boolean).join(', ');

  return (
    <View
      className={`p-3 rounded-3xl border ${borderClass} mr-1 `}
      style={compact ? { width: 110 } : { width: 120 }}
      accessible
      accessibilityRole="text"
      accessibilityLabel={accessibilityLabel}
    >
      <View className="w-full aspect-[2/3] bg-black rounded-2xl overflow-hidden items-center justify-center relative border border-neutral-800">
        {posterUrl ? (
          <Image
            source={{ uri: `https://image.tmdb.org/t/p/w400${posterUrl}` }}
            className="w-full h-full"
            resizeMode="cover"
            fadeDuration={300} // Smooths out the "pop" on Android
          />
        ) : (
          <View className="px-4">
            <Text
              className="text-[11px] uppercase font-black text-center tracking-widest leading-tight"
              style={{ color: color.muted }}
              maxFontSizeMultiplier={fontScale.card}
            >
              {isEmpty ? "Open Roster Spot" : "Poster Pending"}
            </Text>
          </View>
        )}

        <View className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/80 border border-white/10">
          <Text
            className="text-[11px] font-black uppercase text-white tracking-widest"
            maxFontSizeMultiplier={fontScale.card}
          >
            {isBench ? 'Bench' : 'Starter'}
          </Text>
        </View>
      </View>

      {/* Was a fixed `h-12`, which clipped the moment anyone raised their text
          size. `min-h-12` keeps the row even at default size - siblings in a
          flex row stretch to the tallest - and lets it grow instead of cut. */}
      <View className="mt-3 min-h-12 flex-col justify-between">
        <Text
          numberOfLines={2}
          className={`font-black text-xs uppercase italic leading-tight ${isEmpty ? '' : 'text-white'}`}
          style={isEmpty ? { color: color.disabled } : undefined}
          maxFontSizeMultiplier={fontScale.card}
        >
          {title}
        </Text>
        <Text
          className="text-[11px] font-black uppercase mt-1"
          style={{ color: isEmpty ? color.disabled : color.muted }}
          maxFontSizeMultiplier={fontScale.card}
        >
          {dateLabel}
        </Text>
      </View>

      <View className="mt-0 pt-1 border-t border-neutral-800/50 flex-row justify-between items-center">
        <Text
          className={`font-mono font-black text-sm ${isEmpty ? '' : 'text-white'}`}
          style={isEmpty ? { color: color.disabled } : undefined}
          maxFontSizeMultiplier={fontScale.card}
        >
          {formatCurrency(revenueValue)}
        </Text>
      </View>
    </View>
  );
};

import React, { useState, useEffect, useContext, useRef, useMemo, useCallback } from 'react';
import {
    ScrollView,
    View,
    Text,
    TouchableOpacity,
    ActivityIndicator,
    RefreshControl,
    useWindowDimensions
} from 'react-native';
import Animated, {
    LinearTransition,
    FadeInLeft,
    FadeOutRight,
    FadeIn,
    FadeOut,
    useReducedMotion
} from 'react-native-reanimated';
import { Link, router } from 'expo-router';
import { MovieCard } from '../../../src/components/MovieCard';
import { apiRequest } from '../../../src/api/client';
import { Team } from '../../../src/types/league';
import { Plus, Search, ChevronDown } from 'lucide-react-native';
import { RefreshContext } from '@/src/context/RefreshContext';
import { TourGuideZone, useTourGuideController } from "rn-tourguide";
import { tutorialScrollBridge } from '@/src/utils/tutorialScrollBridge';
import { useFocusEffect } from '@react-navigation/native';
import '../../../global.css';
import { formatCurrency } from '@/src/utils/formatCurrency';
import { text as color, fontScale } from '@/src/theme/tokens';

type SortOption =
    | 'START_ASC' | 'START_DESC'
    | 'END_ASC' | 'END_DESC'
    | 'BOX_ASC' | 'BOX_DESC';

/**
 * iPad and Split View.
 *
 * `app.json` sets `ios.supportsTablet: true`, so this ships to iPad as a
 * first-class target, and until now the layout had no idea: a 24pt gutter and
 * one narrow column down the middle of a 1024pt screen. 768 is the iOS regular
 * width-class boundary, and it is read from `useWindowDimensions` rather than
 * `Dimensions.get` so that Split View - which is permitted, because
 * `requireFullScreen` is unset - resizes correctly instead of keeping whatever
 * width the app launched at.
 *
 * This is the bounded version of the fix: a wider gutter and a centred,
 * max-width column, which reads as deliberate on a tablet. A genuine
 * multi-column league grid is a larger change and is not attempted here.
 */
/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 22 -> "22nd". */
const ordinal = (n: number) => {
    const suffixes = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return `${n}${suffixes[(v - 20) % 10] ?? suffixes[v] ?? suffixes[0]}`;
};

const REGULAR_WIDTH_BREAKPOINT = 768;
const CONTENT_MAX_WIDTH = 760;

const DUMMY_TEAMS: Team[] = [
    {
        "BenchNumber": 3,
        "EndDate": "2026-12-31T00:00:00.000Z",
        "IsActive": true,
        "LeagueId": 8,
        "LeagueName": "Bois Movie League 2026",
        "Picks": [
            {
                "IsStarting": true,
                "MovieId": 5,
                "OrderDrafted": 1,
                "PosterUrl": "/yyB2VJEW3an2xCdcYCPQhn9QERR.jpg",
                "ReleaseDate": "2026-07-31T00:00:00.000Z",
                "InternationalReleaseDate": "2026-07-31T00:00:00.000Z",
                "Title": "Spider-Man: Brand New Day"
            },
            {
                "IsStarting": true,
                "MovieId": 6,
                "OrderDrafted": 2,
                "PosterUrl": "/cjTddWunz5IG6r1ZrhqtGKsVPxq.jpg",
                "ReleaseDate": "2026-12-25T00:00:00.000Z",
                "InternationalReleaseDate": "2026-12-25T00:00:00.000Z",
                "Title": "Jumanji: Open World"
            },
            {
                "BoxOffice": 608025726,
                "IsStarting": true,
                "MovieId": 7,
                "OrderDrafted": 3,
                "PosterUrl": "/xTI42pmsP5EDnvsNJPEDubwWBQO.jpg",
                "ReleaseDate": "2026-05-01T00:00:00.000Z",
                "InternationalReleaseDate": "2026-05-01T00:00:00.000Z",
                "Title": "The Devil Wears Prada 2"
            },
            {
                "BoxOffice": 128433064,
                "IsStarting": true,
                "MovieId": 8,
                "OrderDrafted": 4,
                "PosterUrl": "/89Dw1ujPlIPRLddhzNuJM4F401D.jpg",
                "ReleaseDate": "2026-04-03T00:00:00.000Z",
                "InternationalReleaseDate": "2026-04-03T00:00:00.000Z",
                "Title": "The Drama"
            },
            {
                "IsStarting": true,
                "MovieId": 10,
                "OrderDrafted": 5,
                "PosterUrl": "/u9jha7bkttIrc5RO1TWeSn7QVyI.jpg",
                "ReleaseDate": "2026-08-14T00:00:00.000Z",
                "InternationalReleaseDate": "2026-08-14T00:00:00.000Z",
                "Title": "The End of Oak Street"
            },
            {
                "IsStarting": false,
                "MovieId": 9,
                "OrderDrafted": 6,
                "PosterUrl": "/sr1sLOPAdlG5XLvZ8oGW9IBre.jpg",
                "ReleaseDate": "2026-10-09T00:00:00.000Z",
                "InternationalReleaseDate": "2026-10-09T00:00:00.000Z",
                "Title": "The Social Reckoning"
            },
            {
                "BoxOffice": 210000000,
                "IsStarting": false,
                "MovieId": 11,
                "OrderDrafted": 7,
                "PosterUrl": "/ov8vrRLZGoXHpYjSY9Vpv1tHJX7.jpg",
                "ReleaseDate": "2026-03-18T00:00:00.000Z",
                "InternationalReleaseDate": "2026-03-18T00:00:00.000Z",
                "Title": "Dhurandhar: The Revenge"
            },
            {
                "IsStarting": false,
                "MovieId": 12,
                "OrderDrafted": 8,
                "PosterUrl": "/4tTrW9dXCByS5wt2pXVWb58zNjz.jpg",
                "ReleaseDate": "2026-08-21T00:00:00.000Z",
                "InternationalReleaseDate": "2026-08-21T00:00:00.000Z",
                "Title": "Insidious: Out of the Further"
            }
        ],
        "StartDate": "2026-01-25T00:00:00.000Z",
        "StartingNumber": 5,
        "TeamId": 5,
        "TeamName": "Movie-Boxing: Brand New App"
    },
    {
        "BenchNumber": 1,
        "EndDate": "2026-04-28T00:00:00.000Z",
        "IsActive": false,
        "LeagueId": 10,
        "LeagueName": "This league is over",
        "Picks": [
            {
                "BoxOffice": 227000000,
                "IsStarting": true,
                "MovieId": 29,
                "OrderDrafted": 1,
                "PosterUrl": "/3Qud19bBUrrJAzy0Ilm8gRJlJXP.jpg",
                "ReleaseDate": "2026-04-24T00:00:00.000Z",
                "InternationalReleaseDate": "2026-04-24T00:00:00.000Z",
                "Title": "Michael"
            },
            {
                "IsStarting": true,
                "MovieId": 50,
                "OrderDrafted": 2,
                "PosterUrl": "/lIsMeDbwntNXSUVHmWMMRXEZOVc.jpg",
                "ReleaseDate": "2026-05-08T00:00:00.000Z",
                "InternationalReleaseDate": "2026-05-08T00:00:00.000Z",
                "Title": "Mortal Kombat II"
            },
            {
                "IsStarting": false,
                "MovieId": 33,
                "OrderDrafted": 3,
                "PosterUrl": "/6QtL9rl3Zb4d8qW6EJ4qO5hSSfU.jpg",
                "ReleaseDate": "2026-05-08T00:00:00.000Z",
                "InternationalReleaseDate": "2026-05-08T00:00:00.000Z",
                "Title": "The Sheep Detectives"
            }
        ],
        "StartDate": "2026-04-22T00:00:00.000Z",
        "StartingNumber": 2,
        "TeamId": 19,
        "TeamName": "Finished Team"
    }
];

export default function Leagues() {
    const [teams, setTeams] = useState<Team[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [openBench, setOpenBench] = useState<Set<number>>(new Set());
    const [currentSort, setCurrentSort] = useState<SortOption>('START_DESC');
    const [showSortDropdown, setShowSortDropdown] = useState(false);
    const { refreshSignal } = useContext(RefreshContext);
    const [displayTeams, setDisplayTeams] = useState<Team[]>([]);

    // Refs for scrolling logic
    const scrollRefs = useRef<{ [key: number]: ScrollView | null }>({});
    const scrollOffsets = useRef<{ [key: number]: number }>({});

    const { getCurrentStep } = useTourGuideController();
    const tourAdvanced = useRef(false); // prevent double-firing

    /**
     * Reduce Motion.
     *
     * Every roster card entered on a 50ms stagger - an eight-slot roster is a
     * 400ms cascade of lateral movement, repeated per league and again on every
     * bench toggle. That is the motion class Reduce Motion exists to suppress,
     * and nothing in this app checked for it. Horizontal slides become
     * crossfades; the layout transition is dropped entirely.
     */
    const reduceMotion = useReducedMotion();

    // iPad / Split View. See REGULAR_WIDTH_BREAKPOINT above.
    const { width: windowWidth } = useWindowDimensions();
    const isRegularWidth = windowWidth >= REGULAR_WIDTH_BREAKPOINT;
    const gutter = isRegularWidth ? 40 : 24;

    useEffect(() => {
        if (tutorialScrollBridge.isTourRunning) {
            setDisplayTeams(DUMMY_TEAMS);
        } else {
            setDisplayTeams(teams)
        }

    }, [tutorialScrollBridge.isTourRunning, teams]);

    //Auto advance the tutorial tooltip when active.
    useFocusEffect(
        useCallback(() => {
            // Only run once loading is done and zones are painted
            if (loading) return;
            if (tourAdvanced.current) return;
            if (getCurrentStep()?.order !== 5) return;
            if (!tutorialScrollBridge.goToNext) return;

            tourAdvanced.current = true;
            const advance = tutorialScrollBridge.goToNext;
            tutorialScrollBridge.goToNext = null;

            // requestAnimationFrame ensures zones are measured before advancing
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    advance();
                });
            });
            tourAdvanced.current = false;
        }, [loading, tourAdvanced.current, getCurrentStep()?.order, !tutorialScrollBridge.goToNext])
    ); // only loading as dependency — fires exactly when data is ready

    const fetchLeagues = async (showLoadingIndicator = true) => {
        if (showLoadingIndicator) setLoading(true);
        try {
            const data = await apiRequest<Team[]>('/teams/my-teams');
            setTeams(data || []);
        } catch (err) {
            console.error("Leagues fetch error:", err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    useEffect(() => {
        fetchLeagues();
    }, [refreshSignal]);

    const onRefresh = () => {
        setRefreshing(true);
        fetchLeagues(false);
    };

    /**
     * The team's score, as the server computed it.
     *
     * This used to be summed here, from `OrderDrafted <= STARTING_SLOTS` with
     * STARTING_SLOTS hard-coded to 5. Two things were wrong with that. Leagues
     * carry their own `StartingNumber` - every seeded one is 3 - so the 5 was
     * simply a guess. And draft order is not the same question as whether a
     * pick starts: with 3 starters and 1 bench, the bench pick is drafted
     * 4th, 4 <= 5, so THE BENCH COUNTED TOWARD THE TOTAL. MB-011 exists
     * because exactly that disagreement once let the crowned winner differ
     * from the leader shown all season; it had been fixed on the server and
     * was still live here.
     */
    const getTeamTotalBoxOffice = (team: Team) => team.TotalRevenue ?? 0;

    /**
     * Where this team stands, or null when there is nothing to say yet.
     *
     * Returns null while the league's leader is on nothing, because before any
     * film has opened every team is tied on zero and a position would be
     * noise - or worse, three teams ranked 1st, 2nd and 3rd in a season that
     * has not started.
     */
    const describeStanding = (team: Team) => {
        const { Rank, TiedCount, TeamCount, TotalRevenue, LeaderRevenue } = team;
        if (!Rank || !TeamCount || !LeaderRevenue) return null;

        const isTied = (TiedCount ?? 1) > 1;
        const place = `${isTied ? 'Tied ' : ''}${ordinal(Rank)} of ${TeamCount}`;

        if (Rank === 1) {
            return { label: isTied ? place : `${place} \u00b7 Leading`, leading: !isTied };
        }
        const gap = Math.max(0, LeaderRevenue - (TotalRevenue ?? 0));
        return { label: `${place} \u00b7 ${formatCurrency(gap)} behind`, leading: false };
    };

    // Client-side sorting logic computed dynamically
    const sortedTeams = useMemo(() => {
        return [...teams].sort((a: any, b: any) => {
            const startDateA = Number(new Date(a.StartDate));
            const startDateB = Number(new Date(b.StartDate));
            const endA = Number(new Date(a.EndDate || a.enddate || 0));
            const endB = Number(new Date(b.EndDate || b.enddate || 0));

            switch (currentSort) {
                case 'START_ASC': return startDateA - startDateB;
                case 'START_DESC': return startDateB - startDateA;
                case 'END_ASC': return endA - endB;
                case 'END_DESC': return endB - endA;
                case 'BOX_ASC': return (a.TotalRevenue ?? 0) - (b.TotalRevenue ?? 0);
                case 'BOX_DESC': return (b.TotalRevenue ?? 0) - (a.TotalRevenue ?? 0);
                default: return 0;
            }
        });
    }, [teams, currentSort]);

    const getSortLabel = (opt: SortOption) => {
        switch (opt) {
            case 'START_ASC': return 'Start Date (Oldest)';
            case 'START_DESC': return 'Start Date (Newest)';
            case 'END_ASC': return 'End Date (Soonest)';
            case 'END_DESC': return 'End Date (Furthest)';
            case 'BOX_ASC': return 'Total Box Office (Lowest)';
            case 'BOX_DESC': return 'Total Box Office (Highest)';
        }
    };

    // Async toggle to handle scroll-back before filtering
    const toggleBench = async (teamId: number) => {
        const currentX = scrollOffsets.current[teamId] || 0;
        const isClosing = openBench.has(teamId);

        scrollRefs.current[teamId]?.scrollTo({ x: currentX, animated: false });

        if (isClosing) {
            scrollRefs.current[teamId]?.scrollTo({ x: 0, animated: true });
            await new Promise(resolve => setTimeout(resolve, 300));
        }

        setOpenBench((prev) => {
            const next = new Set(prev);
            next.has(teamId) ? next.delete(teamId) : next.add(teamId);
            return next;
        });
    };

    if (loading) {
        return (
            <View className="flex-1 bg-slate-950 items-center justify-center">
                <ActivityIndicator
                    color={color.accent}
                    size="large"
                    accessibilityLabel="Loading your leagues"
                />
            </View>
        );
    }

    return (
        // A14, settled by measurement rather than assumption.
        //
        // The audit flagged this screen for having no safe-area wrapper, unlike
        // contact.tsx and PrivacyView.tsx. Running it showed the tab navigator's
        // header DOES render here and already provides the top inset, so there
        // is no live defect. Wrapping this in `SafeAreaView edges={['top']}`
        // was tried and reverted: react-navigation does not mark that inset as
        // consumed for this nested screen, so the wrapper added a second one
        // and pushed the title ~80pt down the page.
        //
        // What remains is a dependency, not a bug: this screen is safe because
        // of a header it does not own. If `headerShown` is ever turned off for
        // the leagues tab, add the inset here in the same commit.
        <ScrollView
            className="flex-1 bg-slate-950"
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={color.accent}
                />
            }
        >
            <View
                className="py-8 w-full self-center"
                style={{ paddingHorizontal: gutter, maxWidth: CONTENT_MAX_WIDTH }}
            >

                {/* Header Section */}
                <TourGuideZone zone={6} text="This is your leagues page!" shape="rectangle">
                    <View className="flex-row justify-between items-end mb-8">
                        <View>
                            {/* The one element with its own cap, for a measured
                                reason: at 1.6 this broke mid-word into
                                "YOUR / LEAG / UES". See fontScale.display. */}
                            <Text
                                className="text-5xl font-black uppercase italic tracking-tighter text-white"
                                maxFontSizeMultiplier={fontScale.display}
                                accessibilityRole="header"
                            >
                                YOUR <Text className="text-red-600">LEAGUES</Text>
                            </Text>
                            <Text
                                className="font-mono uppercase tracking-widest text-[11px] mt-2"
                                style={{ color: color.muted }}
                                maxFontSizeMultiplier={fontScale.content}
                            >
                                Manage your rosters
                            </Text>
                        </View>
                    </View>
                </TourGuideZone>

                {/* Dynamic Sorting Menu Dropdown */}
                <TourGuideZone zone={7} text="Here you can sort through all of your leagues, as well as create and search for new ones!" shape="rectangle">
                    <View className="mb-6 z-50">
                        <TouchableOpacity
                            onPress={() => setShowSortDropdown(!showSortDropdown)}
                            activeOpacity={0.8}
                            className="bg-neutral-900 border border-neutral-800 rounded-xl p-4 flex-row justify-between items-center"
                            accessibilityRole="button"
                            accessibilityLabel={`Sort leagues by ${getSortLabel(currentSort)}`}
                            accessibilityHint="Opens the list of sort options"
                            accessibilityState={{ expanded: showSortDropdown }}
                        >
                            <View className="flex-1 mr-2">
                                <Text
                                    className="font-mono uppercase text-[11px] tracking-widest mb-0.5"
                                    style={{ color: color.muted }}
                                    maxFontSizeMultiplier={fontScale.content}
                                >
                                    Sort Leagues By
                                </Text>
                                <Text
                                    className="text-white font-bold text-xs uppercase italic"
                                    maxFontSizeMultiplier={fontScale.content}
                                >
                                    {getSortLabel(currentSort)}
                                </Text>
                            </View>
                            <ChevronDown size={16} color={color.muted} />
                        </TouchableOpacity>

                        {showSortDropdown && (
                            <View className="bg-neutral-900 border-x border-b border-neutral-800 rounded-b-xl mt-[-4px] overflow-hidden shadow-2xl">
                                {(['START_DESC', 'START_ASC', 'END_DESC', 'END_ASC', 'BOX_DESC', 'BOX_ASC'] as SortOption[]).map((opt) => (
                                    <TouchableOpacity
                                        key={opt}
                                        onPress={() => {
                                            setCurrentSort(opt);
                                            setShowSortDropdown(false);
                                        }}
                                        className={`p-4 border-t border-neutral-800/50 ${currentSort === opt ? 'bg-neutral-800/40' : ''}`}
                                        accessibilityRole="button"
                                        accessibilityLabel={getSortLabel(opt)}
                                        accessibilityState={{ selected: currentSort === opt }}
                                    >
                                        <Text
                                            className="text-xs font-black uppercase italic"
                                            style={{ color: currentSort === opt ? color.accentReadable : color.secondary }}
                                            maxFontSizeMultiplier={fontScale.content}
                                        >
                                            {getSortLabel(opt)}
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        )}
                    </View>


                    {/* Quick Actions */}
                    <View className="flex-row gap-3 mb-12">
                        <Link href="/leagues/search" asChild>
                            <TouchableOpacity
                                className="flex-1 bg-neutral-900 border border-neutral-800 p-4 rounded-2xl flex-row items-center justify-center"
                                accessibilityRole="button"
                                accessibilityLabel="Search for a league to join"
                            >
                                <Search size={18} color={color.accent} />
                                <Text
                                    className="text-white font-black uppercase italic ml-2 text-xs"
                                    maxFontSizeMultiplier={fontScale.content}
                                >
                                    Search
                                </Text>
                            </TouchableOpacity>
                        </Link>
                        <Link href="/leagues/create" asChild>
                            <TouchableOpacity
                                className="flex-1 bg-red-600 p-4 rounded-2xl flex-row items-center justify-center"
                                accessibilityRole="button"
                                accessibilityLabel="Create a new league"
                            >
                                <Plus size={18} color="white" />
                                <Text
                                    className="text-white font-black uppercase italic ml-2 text-xs"
                                    maxFontSizeMultiplier={fontScale.content}
                                >
                                    Create
                                </Text>
                            </TouchableOpacity>
                        </Link>
                    </View>
                </TourGuideZone>

                {/* Leagues List */}
                <View className="space-y-12 pb-20">
                    {sortedTeams.length > 0 ? (
                        sortedTeams.map((team) => {
                            const totalBoxOffice = getTeamTotalBoxOffice(team);
                            const standing = describeStanding(team);

                            const isBenchOpen = openBench.has(team.TeamId);
                            const displaySlots = isBenchOpen
                                ? (team.StartingNumber + team.BenchNumber)
                                : team.StartingNumber;

                            return (
                                <View key={team.TeamId} className="mb-8">
                                    <TouchableOpacity
                                        onPress={() => router.push({
                                            pathname: "/(tabs)/leagues/[id]",
                                            params: { id: team.LeagueId }
                                        })}
                                        accessibilityRole="button"
                                        accessibilityLabel={[
                                            team.LeagueName,
                                            `your team ${team.TeamName}`,
                                            `team total ${formatCurrency(totalBoxOffice)}`,
                                            standing?.label.replace('\u00b7', ','),
                                        ].filter(Boolean).join(', ')}
                                        accessibilityHint="Opens this league"
                                    >
                                        <View className="mb-4">
                                            {/* Identity left, figure right, aligned at the TOP so
                                                the league name and the total share one edge.
                                                `items-center` put two lines against three and
                                                guaranteed no shared edge at all. */}
                                            <View className="flex-row justify-between items-start">
                                                <Text
                                                    className="flex-1 pr-3 text-2xl font-black uppercase italic text-white"
                                                    maxFontSizeMultiplier={fontScale.content}
                                                >
                                                    {team.LeagueName}
                                                </Text>

                                                {/* The figure and its label, and nothing else.
                                                    The standing line used to sit here too, and
                                                    being the widest line in the column it set the
                                                    column's width and squeezed the league name
                                                    into two lines - a caption pushing the title
                                                    around. Keep this column short. */}
                                                <View className="items-end">
                                                    {/* text-xl font-black is >=18.66px bold, so the
                                                        brand red clears AA here as large text. */}
                                                    <Text
                                                        className="text-xl font-mono font-black text-red-600"
                                                        maxFontSizeMultiplier={fontScale.content}
                                                    >
                                                        {formatCurrency(totalBoxOffice)}
                                                    </Text>
                                                    <Text
                                                        className="text-[11px] uppercase font-bold tracking-widest"
                                                        style={{ color: color.muted }}
                                                        maxFontSizeMultiplier={fontScale.content}
                                                    >
                                                        Team Total
                                                    </Text>
                                                </View>
                                            </View>

                                            {/* The sub-line: who you are on the left, where you
                                                stand on the right. Both are the same 11px label
                                                type, so they read as one line spanning the card
                                                and give the header a bottom edge. On its own row
                                                beneath the figure it just floated in whatever gap
                                                the taller left column left behind.

                                                UI-001. The total was the most prominent figure on
                                                the page with nothing to compare it against, so the
                                                only way to learn whether you were winning was to
                                                open each league. */}
                                            <View className="flex-row justify-between items-center mt-1">
                                                <Text
                                                    className="text-white font-bold text-[11px] uppercase italic tracking-widest"
                                                    maxFontSizeMultiplier={fontScale.content}
                                                >
                                                    {team.TeamName}
                                                </Text>
                                                {standing && (
                                                    <Text
                                                        className="flex-1 ml-3 text-right text-[11px] uppercase font-bold tracking-widest"
                                                        style={{ color: standing.leading ? color.accentReadable : color.secondary }}
                                                        maxFontSizeMultiplier={fontScale.content}
                                                    >
                                                        {standing.label}
                                                    </Text>
                                                )}
                                            </View>
                                        </View>
                                    </TouchableOpacity>

                                    {/* Horizontal Swipeable Roster. The negative margin
                                        bleeds the row to the screen edge and must track
                                        the responsive gutter, so both come from `gutter`. */}
                                    <View style={{ marginHorizontal: -gutter }}>
                                        <ScrollView
                                            horizontal
                                            showsHorizontalScrollIndicator={false}
                                            ref={(el) => { scrollRefs.current[team.TeamId] = el; }}
                                            onScroll={(event) => {
                                                scrollOffsets.current[team.TeamId] = event.nativeEvent.contentOffset.x;
                                            }}
                                            scrollEventThrottle={16}
                                        >
                                            <View className="flex-row" style={{ paddingHorizontal: gutter }}>
                                                {Array.from({ length: displaySlots }).map((_, idx) => {
                                                    const slotNumber = idx + 1;
                                                    const pick = team.Picks.find(p => p.OrderDrafted === slotNumber);

                                                    return (
                                                        <Animated.View
                                                            key={`${team.TeamId}-slot-${slotNumber}`}
                                                            layout={reduceMotion ? undefined : LinearTransition.damping(15)}
                                                            entering={reduceMotion
                                                                ? FadeIn.duration(150)
                                                                : FadeInLeft.damping(15).delay(idx * 50)}
                                                            exiting={reduceMotion
                                                                ? FadeOut.duration(150)
                                                                : FadeOutRight.duration(200)}
                                                            style={{ marginRight: 12 }}
                                                        >
                                                            <MovieCard
                                                                movieId={pick?.MovieId || 0}
                                                                title={pick?.Title || "Open Slot"}
                                                                posterUrl={pick?.PosterUrl || null}
                                                                boxOffice={pick?.BoxOffice || 0}
                                                                releaseDate={pick?.ReleaseDate || null}
                                                                isBench={slotNumber > team.StartingNumber}
                                                            />
                                                        </Animated.View>
                                                    );
                                                })}
                                            </View>
                                        </ScrollView>
                                    </View>

                                    {/* Persistent Navigation & Toggle Actions */}
                                    <View className="flex-row gap-3 mt-6">
                                        <TouchableOpacity
                                            onPress={() => router.push({
                                                pathname: "/(tabs)/leagues/[id]",
                                                params: { id: team.LeagueId }
                                            })}
                                            activeOpacity={0.7}
                                            className="flex-1 py-4 bg-neutral-800/50 border border-neutral-800 rounded-2xl items-center justify-center"
                                            accessibilityRole="button"
                                            accessibilityLabel={`View ${team.LeagueName}`}
                                        >
                                            <Text
                                                className="text-[11px] font-black uppercase tracking-widest"
                                                style={{ color: color.secondary }}
                                                maxFontSizeMultiplier={fontScale.content}
                                            >
                                                View League
                                            </Text>
                                        </TouchableOpacity>

                                        <TouchableOpacity
                                            onPress={() => toggleBench(team.TeamId)}
                                            activeOpacity={0.7}
                                            className="flex-1 py-4 bg-neutral-800/50 border border-neutral-700/50 rounded-2xl items-center justify-center"
                                            accessibilityRole="button"
                                            accessibilityLabel={isBenchOpen
                                                ? `Hide the bench for ${team.TeamName}`
                                                : `Show the bench for ${team.TeamName}`}
                                            accessibilityState={{ expanded: isBenchOpen }}
                                        >
                                            <Text
                                                className="text-[11px] font-black uppercase tracking-widest"
                                                style={{ color: color.secondary }}
                                                maxFontSizeMultiplier={fontScale.content}
                                            >
                                                {isBenchOpen ? '← Hide Bench' : '→ View Bench'}
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            );
                        })
                    ) : (
                        <View className="bg-neutral-900/50 rounded-3xl border-2 border-dashed border-neutral-800 p-12 items-center">
                            <Text
                                className="italic mb-4"
                                style={{ color: color.muted }}
                                maxFontSizeMultiplier={fontScale.content}
                            >
                                No leagues found.
                            </Text>
                            <Link href="/leagues/search" asChild>
                                <TouchableOpacity
                                    accessibilityRole="button"
                                    accessibilityLabel="Find a league to join"
                                >
                                    <Text
                                        className="font-black uppercase italic"
                                        style={{ color: color.accentReadable }}
                                        maxFontSizeMultiplier={fontScale.content}
                                    >
                                        Find a league →
                                    </Text>
                                </TouchableOpacity>
                            </Link>
                        </View>
                    )}
                </View>
            </View>
        </ScrollView>
    );
}

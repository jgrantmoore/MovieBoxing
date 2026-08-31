import React, { useState, useEffect, useContext, useRef, useMemo, useCallback } from 'react';
import {
    ScrollView,
    View,
    Text,
    TouchableOpacity,
    ActivityIndicator,
    RefreshControl
} from 'react-native';
import Animated, {
    LinearTransition,
    FadeInLeft,
    FadeOutRight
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
import { isReanimatedV2 } from 'react-native-draggable-flatlist/lib/typescript/constants';
import { formatCurrency } from '@/src/utils/formatCurrency';

type SortOption =
    | 'START_ASC' | 'START_DESC'
    | 'END_ASC' | 'END_DESC'
    | 'BOX_ASC' | 'BOX_DESC';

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

    const STARTING_SLOTS = 5;

    const { getCurrentStep } = useTourGuideController();
    const tourAdvanced = useRef(false); // prevent double-firing

    useEffect(() => {
        console.log("tsb val changed: " + tutorialScrollBridge.isTourRunning)
        if (tutorialScrollBridge.isTourRunning) {
            setDisplayTeams(DUMMY_TEAMS);
        } else {
            setDisplayTeams(teams)
        }

    }, [tutorialScrollBridge.isTourRunning]);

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
            console.log(data[1].Picks)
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

    // Helper to calculate total box office for a specific team row
    const getTeamTotalBoxOffice = (team: Team) => {
        return team.Picks.reduce((sum, p) =>
            p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum, 0
        );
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
                case 'BOX_ASC': return getTeamTotalBoxOffice(a) - getTeamTotalBoxOffice(b);
                case 'BOX_DESC': return getTeamTotalBoxOffice(b) - getTeamTotalBoxOffice(a);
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
                <ActivityIndicator color="#dc2626" size="large" />
            </View>
        );
    }

    return (
        <ScrollView
            className="flex-1 bg-slate-950"
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor="#dc2626"
                />
            }
        >
            <View className="px-6 py-8">

                {/* Header Section */}
                <TourGuideZone zone={6} text="This is your leagues page!" shape="rectangle">
                    <View className="flex-row justify-between items-end mb-8">
                        <View>
                            <Text className="text-5xl font-black uppercase italic tracking-tighter text-white">
                                YOUR <Text className="text-red-600">LEAGUES</Text>
                            </Text>
                            <Text className="text-neutral-500 font-mono uppercase tracking-widest text-[10px] mt-2">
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
                        >
                            <View>
                                <Text className="text-neutral-500 font-mono uppercase text-[9px] tracking-widest mb-0.5">Sort Leagues By</Text>
                                <Text className="text-white font-bold text-xs uppercase italic">{getSortLabel(currentSort)}</Text>
                            </View>
                            <ChevronDown size={16} color="#525252" />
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
                                    >
                                        <Text className={`text-xs font-black uppercase italic ${currentSort === opt ? 'text-red-600' : 'text-neutral-400'}`}>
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
                            <TouchableOpacity className="flex-1 bg-neutral-900 border border-neutral-800 p-4 rounded-2xl flex-row items-center justify-center">
                                <Search size={18} color="#dc2626" />
                                <Text className="text-white font-black uppercase italic ml-2 text-xs">Search</Text>
                            </TouchableOpacity>
                        </Link>
                        <Link href="/leagues/create" asChild>
                            <TouchableOpacity className="flex-1 bg-red-600 p-4 rounded-2xl flex-row items-center justify-center">
                                <Plus size={18} color="white" />
                                <Text className="text-white font-black uppercase italic ml-2 text-xs">Create</Text>
                            </TouchableOpacity>
                        </Link>
                    </View>
                </TourGuideZone>

                {/* Leagues List */}
                <View className="space-y-12 pb-20">
                    {sortedTeams.length > 0 ? (
                        sortedTeams.map((team) => {
                            const totalBoxOffice = getTeamTotalBoxOffice(team);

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
                                    >
                                        <View className="flex-row justify-between items-center mb-4">
                                            <View className="flex-1">
                                                <Text className="text-2xl font-black uppercase italic text-white">
                                                    {team.LeagueName}
                                                </Text>
                                                <Text className="text-white font-bold text-[10px] mt-1 uppercase italic tracking-widest">
                                                    {team.TeamName}
                                                </Text>
                                            </View>

                                            <View className="items-end">
                                                <Text className="text-xl font-mono font-black text-red-600">
                                                    {formatCurrency(totalBoxOffice)}
                                                </Text>
                                                <Text className="text-[8px] text-neutral-600 uppercase font-bold tracking-widest">Team Total</Text>
                                            </View>
                                        </View>
                                    </TouchableOpacity>

                                    {/* Horizontal Swipeable Roster */}
                                    <View className="mx-[-24px]">
                                        <ScrollView
                                            horizontal
                                            showsHorizontalScrollIndicator={false}
                                            ref={(el) => { scrollRefs.current[team.TeamId] = el; }}
                                            onScroll={(event) => {
                                                scrollOffsets.current[team.TeamId] = event.nativeEvent.contentOffset.x;
                                            }}
                                            scrollEventThrottle={16}
                                        >
                                            <View className="flex-row px-6">
                                                {Array.from({ length: displaySlots }).map((_, idx) => {
                                                    const slotNumber = idx + 1;
                                                    const pick = team.Picks.find(p => p.OrderDrafted === slotNumber);

                                                    return (
                                                        <Animated.View
                                                            key={`${team.TeamId}-slot-${slotNumber}`}
                                                            layout={LinearTransition.damping(15)}
                                                            entering={FadeInLeft.damping(15).delay(idx * 50)}
                                                            exiting={FadeOutRight.duration(200)}
                                                            style={{ marginRight: 12 }}
                                                        >
                                                            <MovieCard
                                                                movieId={pick?.MovieId || 0}
                                                                title={pick?.Title || "Open Slot"}
                                                                posterUrl={pick?.PosterUrl || null}
                                                                boxOffice={pick?.BoxOffice || 0}
                                                                releaseDate={pick?.ReleaseDate || null}
                                                                isBench={slotNumber > STARTING_SLOTS}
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
                                        >
                                            <Text className="text-neutral-400 text-[10px] font-black uppercase tracking-widest">
                                                View League
                                            </Text>
                                        </TouchableOpacity>

                                        <TouchableOpacity
                                            onPress={() => toggleBench(team.TeamId)}
                                            activeOpacity={0.7}
                                            className="flex-1 py-4 bg-neutral-800/50 border border-neutral-700/50 rounded-2xl items-center justify-center"
                                        >
                                            <Text className="text-neutral-400 text-[10px] font-black uppercase tracking-widest">
                                                {isBenchOpen ? '← Hide Bench' : '→ View Bench'}
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            );
                        })
                    ) : (
                        <View className="bg-neutral-900/50 rounded-3xl border-2 border-dashed border-neutral-800 p-12 items-center">
                            <Text className="text-neutral-500 italic mb-4">No leagues found.</Text>
                            <Link href="/leagues/search" asChild>
                                <TouchableOpacity>
                                    <Text className="text-red-600 font-black uppercase italic">Find a league →</Text>
                                </TouchableOpacity>
                            </Link>
                        </View>
                    )}
                </View>
            </View>
        </ScrollView>
    );
}
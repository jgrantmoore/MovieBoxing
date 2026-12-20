import React, { useState, useEffect, useCallback, useRef } from 'react';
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
import { useRouter } from 'expo-router';
import { MovieCard } from '../../src/components/MovieCard';
import { apiRequest } from '../../src/api/client';
import { Team, TopPerformer } from '../../src/types/league';
import { useAuth } from '../../src/context/AuthContext';
import '../../global.css';
import Link from 'expo-router/link';
import { TourGuideZone, useTourGuideController } from "rn-tourguide";
import { tutorialScrollBridge } from '@/src/utils/tutorialScrollBridge';
import { Button } from '@react-navigation/elements';
import { useFirstLaunch } from '@/src/context/FirstLaunchContext';
import InlineAd from '@/src/components/InlineAd';
import { useContentWidth } from '@/src/hooks/useContentWidth';

export default function Dashboard() {
    // UI-008: centred, width-capped column on iPad and in Split View. The phone gutter stays 12pt (was px-3).
    const { columnStyle } = useContentWidth(12);
    const { session, loading: authLoading } = useAuth();
    const { isFirstLaunch } = useFirstLaunch();
    const [teams, setTeams] = useState<Team[]>([]);
    const [topMovies, setTopMovies] = useState<TopPerformer[]>([]);
    const [dataLoading, setDataLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [openBench, setOpenBench] = useState<Set<string>>(new Set());

    const scrollRefs = useRef<{ [key: number]: ScrollView | null }>({});
    const scrollOffsets = useRef<{ [key: number]: number }>({});
    const router = useRouter();
    const { start } = useTourGuideController();
    const dashboardScrollRef = useRef<ScrollView>(null);

    // Register scroll function into the bridge
    useEffect(() => {
        tutorialScrollBridge.scrollTo = (y: number) => {
            dashboardScrollRef.current?.scrollTo({ y, animated: true });
        };
        return () => {
            tutorialScrollBridge.scrollTo = null;
        };
    }, []);

    const fetchData = useCallback(async (showLoadingIndicator = true) => {
        const currentUserId = session?.user?.userId;
        if (!currentUserId) return;
        if (showLoadingIndicator) setDataLoading(true);

        try {
            const [teamData, topData] = await Promise.all([
                apiRequest<Team[]>('/teams/my-teams'),
                apiRequest<TopPerformer[]>(`/user/top-performing-movies?id=${currentUserId}`)
            ]);
            setTopMovies(topData || []);
            setTeams(teamData || []);
        } catch (err) {
            console.error("Dashboard fetch error:", err);
        } finally {
            setDataLoading(false);
            setRefreshing(false);
        }
    }, [session?.user?.userId]);

    useEffect(() => {
        if (!authLoading && session) {
            fetchData(true);
        }
    }, [authLoading, session, fetchData]);

    const onRefresh = useCallback(() => {
        setRefreshing(true);
        fetchData(false);
    }, [fetchData]);

    const toggleBench = async (leagueId: number, leagueName: string) => {
        const currentX = scrollOffsets.current[leagueId] || 0;
        const isClosing = openBench.has(leagueName);

        scrollRefs.current[leagueId]?.scrollTo({ x: currentX, animated: false });

        if (isClosing) {
            scrollRefs.current[leagueId]?.scrollTo({ x: 0, animated: true });
            await new Promise(resolve => setTimeout(resolve, 300));
        }

        setOpenBench((prev) => {
            const next = new Set(prev);
            next.has(leagueName) ? next.delete(leagueName) : next.add(leagueName);
            return next;
        });
    };

    const handleLeaguePress = (leagueId: number) => {
        router.navigate('/(tabs)/leagues');
        setTimeout(() => {
            router.push(`/(tabs)/leagues/${leagueId}`);
        }, 100);
    };

    if (authLoading || !session) {
        return (
            <View className="flex-1 bg-slate-950 items-center justify-center">
                <ActivityIndicator color="#dc2626" size="large" />
            </View>
        );
    }

    return (
        <ScrollView
            className="flex-1 bg-slate-950"
            contentContainerStyle={columnStyle}
            refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#dc2626" colors={["#dc2626"]} />
            }
            ref={dashboardScrollRef}
        >

            {/* Header */}
            <View
                className="pt-6 mb-8"
                onLayout={(e) => { tutorialScrollBridge.sectionPositions[1] = e.nativeEvent.layout.y; }}
            >
                <Text className="text-5xl font-black uppercase italic tracking-tighter text-white">
                    YOUR <Text className="text-red-600">DASHBOARD</Text>
                </Text>
                <Text className="text-neutral-500 font-mono uppercase tracking-widest text-xs mt-2">
                    Welcome back, {session.user.displayName}
                </Text>
            </View>

            <TourGuideZone zone={1} text="Welcome to MovieBoxing! Let's take a look around!" shape="rectangle"></TourGuideZone>

            {isFirstLaunch && false && (
                <View className="mb-6 w-full">
                    <TouchableOpacity onPress={() => {
                        tutorialScrollBridge.tourRunId += 1;
                        tutorialScrollBridge.isTourRunning = true;
                        tutorialScrollBridge.setIsTourRunning?.(true);
                        start();
                    }}
                        className='flex flex-row w-full justify-center items-center'
                    >
                        <View className='flex-row items-center justifiy-center gap-2 text-white font-bold italic w-fit text-xs uppercase tracking-wider bg-neutral-900 border border-neutral-800 px-4 py-3 rounded-xl '>
                            <Text className='-scale-x-100 text-xs inline-block'>🥊 </Text>
                            <Text className='text-white font-bold italic w-fit text-xs uppercase tracking-wider'>New Here? Start your Tour 🥊</Text>
                        </View>Ï
                    </TouchableOpacity>
                </View>
            )}


            {/* Section 1: Top Performers */}
            <View
                className="mb-6"
                collapsable={false}
                onLayout={(e) => { tutorialScrollBridge.sectionPositions[2] = e.nativeEvent.layout.y; }}
            >
                <TourGuideZone zone={2} text="These are your top performers! Your highest grossing movies from active leagues will appear here!" shape="rectangle">
                    <View>
                        <Text className="text-xl font-black uppercase italic text-white mb-6 border-l-4 border-red-600 pl-3">
                            Your Top Performers
                        </Text>

                        {dataLoading ? (
                            <View className="py-4 items-center justify-center">
                                <ActivityIndicator color="#dc2626" />
                            </View>
                        ) : (topMovies.length > 0) ? (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                                <View className="flex-row">
                                    {topMovies.map((movie, index) => (
                                        <Animated.View
                                            key={`top-${movie.MovieId}`}
                                            entering={FadeInLeft.damping(15).delay(index * 100)}
                                            layout={LinearTransition.damping(15)}
                                            style={{ marginRight: 12 }}
                                        >
                                            <MovieCard
                                                movieId={movie.MovieId}
                                                title={movie.Title}
                                                posterUrl={movie.PosterUrl}
                                                boxOffice={movie.BoxOffice}
                                                releaseDate={movie.InternationalReleaseDate}
                                                isBench={false}
                                            />
                                        </Animated.View>
                                    ))}
                                </View>
                            </ScrollView>
                        ) : (
                            <View className="bg-neutral-900/50 rounded-3xl border-2 border-dashed border-neutral-800 p-12 items-center">
                                <Text className="text-neutral-500 italic mb-4 text-center">No top performers found. Waiting for an active league.</Text>
                                <Link href="/leagues/search" asChild>
                                    <TouchableOpacity>
                                        <Text className="text-red-600 font-black uppercase italic">Find a league →</Text>
                                    </TouchableOpacity>
                                </Link>
                            </View>
                        )}
                    </View>
                </TourGuideZone>
            </View>

            <View collapsable={false} className="w-full items-center my-2">
                <InlineAd />
            </View>

            {/* Section 2: Active Leagues */}
            <View
                className="mt-2 mb-12"
                collapsable={false}
                onLayout={(e) => { tutorialScrollBridge.sectionPositions[3] = e.nativeEvent.layout.y + 80; }}
            >
                <TourGuideZone zone={3} text="These are your active leagues! All leagues that are not finished appear here!" shape="rectangle">
                    <View className="">
                        <Text className="text-xl font-black uppercase italic text-white mb-6 border-l-4 border-red-600 pl-3">
                            Active Teams
                        </Text>

                        {dataLoading ? (
                            <View className="py-8 items-center justify-center">
                                <ActivityIndicator color="#dc2626" />
                            </View>
                        ) : teams.length > 0 ? (
                            teams.filter(team => team.IsActive).map((team) => {
                                const isBenchOpen = openBench.has(team.LeagueName);
                                const visiblePicks = team.Picks.filter(p => p.IsStarting || isBenchOpen);

                                return (
                                    <View key={team.LeagueId} className="bg-neutral-900/30 rounded-3xl border border-neutral-800 p-5 mb-6">
                                        <View className="flex-row justify-between items-start mb-4">
                                            <View className="flex-1 mr-4">
                                                <TouchableOpacity onPress={() => handleLeaguePress(team.LeagueId)}>
                                                    <Text className="text-2xl font-black uppercase italic text-white leading-none">
                                                        {team.LeagueName}
                                                    </Text>
                                                    <Text className="text-l font-black uppercase italic text-red-600 leading-none">
                                                        {team.TeamName}
                                                    </Text>
                                                </TouchableOpacity>
                                            </View>
                                        </View>

                                        <View className="mx-[-20px]">
                                            <ScrollView
                                                horizontal
                                                showsHorizontalScrollIndicator={false}
                                                ref={(el) => { scrollRefs.current[team.LeagueId] = el; }}
                                                onScroll={(event) => {
                                                    scrollOffsets.current[team.LeagueId] = event.nativeEvent.contentOffset.x;
                                                }}
                                                scrollEventThrottle={16}
                                            >
                                                <View className="flex-row px-5">
                                                    {visiblePicks.map((pick, index) => (
                                                        <Animated.View
                                                            key={`${team.LeagueId}-${pick.MovieId}`}
                                                            layout={LinearTransition.springify().damping(15).stiffness(100)}
                                                            entering={!pick.IsStarting && isBenchOpen ? FadeInLeft.duration(200) : FadeInLeft.damping(15).delay(index * 50)}
                                                            exiting={FadeOutRight.duration(200)}
                                                            style={{ marginRight: 12 }}
                                                        >
                                                            <MovieCard
                                                                movieId={pick.MovieId}
                                                                title={pick.Title}
                                                                posterUrl={pick.PosterUrl}
                                                                boxOffice={pick.BoxOffice}
                                                                releaseDate={pick.ReleaseDate}
                                                                isBench={!pick.IsStarting}
                                                            />
                                                        </Animated.View>
                                                    ))}
                                                </View>
                                            </ScrollView>
                                        </View>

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
                                                onPress={() => toggleBench(team.LeagueId, team.LeagueName)}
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
                                <Text className="text-neutral-500 italic mb-4">No active leagues found.</Text>
                                <Link href="/leagues/search" asChild>
                                    <TouchableOpacity>
                                        <Text className="text-red-600 font-black uppercase italic">Find a league →</Text>
                                    </TouchableOpacity>
                                </Link>
                            </View>
                        )}
                    </View>
                </TourGuideZone>
            </View>

            {/* Section 3: Ended Leagues */}
            <View
                className="pb-20"
                collapsable={false}
                onLayout={(e) => { tutorialScrollBridge.sectionPositions[4] = e.nativeEvent.layout.y; }}
            >
                <TourGuideZone zone={4} text="These are your ended leagues. All completed leagues appear here!" shape="rectangle">
                    <View className="">
                        <Text className="text-xl font-black uppercase italic text-white mb-6 border-l-4 border-red-600 pl-3">
                            Ended Leagues
                        </Text>

                        {dataLoading ? (
                            <View className="py-8 items-center justify-center">
                                <ActivityIndicator color="#dc2626" />
                            </View>
                        ) : teams.length > 0 ? (
                            teams.filter(team => !team.IsActive).map((team) => {
                                const isBenchOpen = openBench.has(team.LeagueName);
                                const visiblePicks = team.Picks.filter(p => p.IsStarting || isBenchOpen);

                                return (
                                    <View key={team.LeagueId} className="bg-neutral-900/30 rounded-3xl border border-neutral-800 p-5 mb-6">
                                        <View className="flex-row justify-between items-start mb-4">
                                            <View className="flex-1 mr-4">
                                                <TouchableOpacity onPress={() => handleLeaguePress(team.LeagueId)}>
                                                    <Text className="text-2xl font-black uppercase italic text-white leading-none">
                                                        {team.LeagueName}
                                                    </Text>
                                                    <Text className="text-l font-black uppercase italic text-red-600 leading-none">
                                                        {team.TeamName}
                                                    </Text>
                                                </TouchableOpacity>
                                            </View>
                                        </View>

                                        <View className="mx-[-20px]">
                                            <ScrollView
                                                horizontal
                                                showsHorizontalScrollIndicator={false}
                                                ref={(el) => { scrollRefs.current[team.LeagueId] = el; }}
                                                onScroll={(event) => {
                                                    scrollOffsets.current[team.LeagueId] = event.nativeEvent.contentOffset.x;
                                                }}
                                                scrollEventThrottle={16}
                                            >
                                                <View className="flex-row px-5">
                                                    {visiblePicks.map((pick, index) => (
                                                        <Animated.View
                                                            key={`${team.LeagueId}-${pick.MovieId}`}
                                                            layout={LinearTransition.springify().damping(15).stiffness(100)}
                                                            entering={!pick.IsStarting && isBenchOpen ? FadeInLeft.duration(200) : FadeInLeft.damping(15).delay(index * 50)}
                                                            exiting={FadeOutRight.duration(200)}
                                                            style={{ marginRight: 12 }}
                                                        >
                                                            <MovieCard
                                                                movieId={pick.MovieId}
                                                                title={pick.Title}
                                                                posterUrl={pick.PosterUrl}
                                                                boxOffice={pick.BoxOffice}
                                                                releaseDate={pick.ReleaseDate}
                                                                isBench={!pick.IsStarting}
                                                            />
                                                        </Animated.View>
                                                    ))}
                                                </View>
                                            </ScrollView>
                                        </View>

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
                                                onPress={() => toggleBench(team.LeagueId, team.LeagueName)}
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
                                <Text className="text-neutral-500 italic mb-4">No ended leagues found.</Text>
                                <Link href="/leagues/search" asChild>
                                    <TouchableOpacity>
                                        <Text className="text-red-600 font-black uppercase italic">Find a league →</Text>
                                    </TouchableOpacity>
                                </Link>
                            </View>
                        )}
                    </View>
                </TourGuideZone>
            </View>

        </ScrollView>
    );
}
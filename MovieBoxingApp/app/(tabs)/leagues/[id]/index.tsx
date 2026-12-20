import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Image,
  FlatList,
  RefreshControl,
  Modal,
  Share,
} from "react-native";
import { useLocalSearchParams, Stack, useRouter, router, useFocusEffect } from "expo-router";
import Animated, { LinearTransition, FadeInLeft, FadeOutRight } from "react-native-reanimated";
import {
  ArrowLeft,
  Trophy,
  Armchair,
  Users,
  LayoutGrid,
  ListOrdered,
  Medal,
  Settings,
  Pencil,
  Trash2,
  Calendar,
  ChevronDown,
  ArrowRightLeft,
  Share as ShareIcon,
  Play,
} from "lucide-react-native";
import { apiRequest } from "../../../../src/api/client";
import { MovieCard } from "../../../../src/components/MovieCard";
import { FrontOfficeModal } from "../../../../src/components/FrontOfficeModal";
import { LeagueData, LeagueTeam, MoviePick } from "../../../../src/types/league";
import "../../../../global.css";
import { JoinLeagueModal } from "@/src/components/JoinLeagueModal";
import { useAuth } from "@/src/context/AuthContext";
import { LeagueSettingsModal } from "@/src/components/LeagueSettingsModal";
import { TradeModal } from "@/src/components/TradeModal";
import LeagueRules from "@/src/components/leagueRules";
import { formatCurrency } from "@/src/utils/formatCurrency";
import { updateTeamPickNotifications } from "@/src/utils/teamNotificationScheduler";
import InlineAd from "@/src/components/InlineAd";
import { useContentWidth } from '@/src/hooks/useContentWidth';

const formatCommaCurrency = (rev: number) => {
  return `$${rev.toLocaleString()}`;
};

export default function LeagueDetails() {
    // UI-008: centred, width-capped column on iPad and in Split View.
    const { columnBounds } = useContentWidth();
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const { session, loading: authLoading } = useAuth();

  // Data States
  const [leagueInfo, setLeagueInfo] = useState<LeagueData | null>(null);
  const [teams, setTeams] = useState<LeagueTeam[]>([]);
  const [myTeam, setMyTeam] = useState<LeagueTeam | null>(null);
  const [releaseSchedule, setReleaseSchedule] = useState<any[]>([]);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [tradeHistory, setTradeHistory] = useState<any[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // MB-021: why the league could not be loaded, shown with a retry.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"teams" | "release" | "leaderboard" | "trades">("teams");

  const [otherTeam, setOtherTeam] = useState<LeagueTeam | null>(null);

  // UI States
  const [openBench, setOpenBench] = useState<Set<number>>(new Set());
  const [isFrontOfficeOpen, setIsFrontOfficeOpen] = useState(false);
  const [isTradeModalOpen, setIsTradeModalOpen] = useState(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showWinnerPopup, setShowWinnerPopup] = useState(false);
  const [showSortDropdown, setShowSortDropdown] = useState(false);

  type SortOption =
    | "TEAM_ALPHA_ASC"
    | "TEAM_ALPHA_DESC"
    | "OWNER_ALPHA_ASC"
    | "OWNER_ALPHA_DESC"
    | "BOX_ASC"
    | "BOX_DESC";
  const [currentSort, setCurrentSort] = useState<SortOption>("BOX_DESC");

  const getSortLabel = (opt: SortOption) => {
    switch (opt) {
      case "TEAM_ALPHA_ASC":
        return "Team Name (A-Z)";
      case "TEAM_ALPHA_DESC":
        return "Team Name (Z-A)";
      case "OWNER_ALPHA_ASC":
        return "Owner Name (A-Z)";
      case "OWNER_ALPHA_DESC":
        return "Owner Name (Z-A)";
      case "BOX_ASC":
        return "Total Box Office (Lowest -> Highest)";
      case "BOX_DESC":
        return "Total Box Office (Highest -> Lowest)";
    }
  };

  // Refs for scrolling logic
  const parentFlatListRef = useRef<FlatList>(null);
  const scrollRefs = useRef<{ [key: number]: ScrollView | null }>({});
  const scrollOffsets = useRef<{ [key: number]: number }>({});

  useEffect(() => {
    if (leagueInfo?.WinnerId) {
      setShowWinnerPopup(true);
    }
  }, [leagueInfo]);

  useEffect(() => {
    fetchLeagueData();
  }, [id]);

  const fetchLeagueData = async (showIndicator = true) => {
    if (showIndicator) setLoading(true);
    try {
      // MB-021. This was Promise.all over four endpoints, so ONE of them
      // failing - trade history, say - left leagueInfo null and the screen
      // spinning for ever, with no retry. allSettled lets the league render
      // from whatever arrived; only the league request itself is essential.
      const [info, schedule, rankings, trades] = await Promise.allSettled([
        apiRequest<LeagueData>(`/leagues?id=${id}`),
        apiRequest<any[]>(`/leagues/release-order?id=${id}`),
        apiRequest<any[]>(`/leagues/leaderboard?id=${id}`),
        apiRequest<any[]>(`/trades/history?id=${id}`),
      ]);

      if (info.status === "fulfilled" && info.value) {
        setLeagueInfo(info.value);
        setTeams(info.value.Teams || []);
        setLoadError(null);
      } else {
        const reason = info.status === "rejected" ? info.reason : null;
        console.error("League fetch failed:", reason);
        // Keep any data already on screen; only a first load with nothing to
        // show falls through to the error state below.
        setLoadError(reason?.message || "Could not load this league.");
      }

      // The rest are optional: an empty tab beats a dead screen.
      setReleaseSchedule(schedule.status === "fulfilled" ? schedule.value || [] : []);
      setLeaderboard(rankings.status === "fulfilled" ? rankings.value || [] : []);
      setTradeHistory(trades.status === "fulfilled" ? trades.value || [] : []);

      const missing = [
        schedule.status === "rejected" && "release order",
        rankings.status === "rejected" && "leaderboard",
        trades.status === "rejected" && "trade history",
      ].filter(Boolean);
      if (missing.length > 0) {
        // Deliberately not an Alert: pull-to-refresh would pop one every time.
        console.warn(`League ${id} loaded without: ${missing.join(", ")}`);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    fetchLeagueData(false);
    // MB-020: only reschedule when there IS a team here. This used to pass
    // `{}`, which reached a blanket cancel and wiped every other league's
    // reminders on a pull-to-refresh.
    if (myTeam) await updateTeamPickNotifications(myTeam);
  };

  const handleBack = () => router.back();

  // Mock current user check (Replace '1' with your auth logic if needed)
  const userTeam = useMemo(() => teams.find((t) => t.OwnerUserId === Number(session?.user?.userId)), [teams]);

  const handleSwapAction = async (slot1: number, slot2: number) => {
    if (!userTeam) return;
    setIsSubmitting(true);
    try {
      await apiRequest(`/teams/swap`, {
        method: "POST",
        body: JSON.stringify({ TeamId: userTeam.TeamId, Slot1: slot1, Slot2: slot2 }),
      });
      await fetchLeagueData(false);
      setIsFrontOfficeOpen(false);
      Alert.alert("Success", "Roster reshuffled!");
    } catch (err: any) {
      Alert.alert("Ref Stopped the Fight", err.message || "An unexpected error occurred.");
    } finally {
      setIsSubmitting(false);
      onRefresh();
    }
  };

  const handleTradeProposal = async (
    ProposingTeamId: number,
    TargetTeamId: number,
    OfferedMovieId: number,
    RequestedMovieId: number,
    Incentive: number,
  ) => {
    if (!userTeam) return;
    setIsSubmitting(true);
    try {
      await apiRequest(`/trades/create`, {
        method: "POST",
        body: JSON.stringify({ ProposingTeamId, TargetTeamId, OfferedMovieId, RequestedMovieId, Incentive }),
      });
      await fetchLeagueData(false);
      setIsFrontOfficeOpen(false);
      Alert.alert("Trade Proposed!", "Other team must now accept or deny the trade request.");
    } catch (err: any) {
      Alert.alert("Ref Stopped the Fight", err.message || "An unexpected error occurred.");
    } finally {
      setIsSubmitting(false);
      onRefresh();
    }
  };

  const toggleBench = async (teamId: number) => {
    const currentX = scrollOffsets.current[teamId] || 0;
    const isClosing = openBench.has(teamId);

    // Emergency Brake
    scrollRefs.current[teamId]?.scrollTo({ x: currentX, animated: false });

    if (isClosing) {
      scrollRefs.current[teamId]?.scrollTo({ x: 0, animated: true });
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    setOpenBench((prev) => {
      const next = new Set(prev);
      next.has(teamId) ? next.delete(teamId) : next.add(teamId);
      return next;
    });
  };

  const handleSearchMovies = async (query: string) => {
    try {
      // MB-022: encode the query - an unencoded "&" or "+" silently truncated
      // or corrupted the search. The window and release preference come from
      // the league server-side now, so they are no longer sent.
      const results = await apiRequest<any[]>(`/movies/search?q=${encodeURIComponent(query)}`, {
        method: "POST",
        body: JSON.stringify({
          LeagueId: id, // also what populates OwnedBy
        }),
      });
      return results;
    } catch (err) {
      console.error("Search Error:", err);
      return [];
    }
  };

  const onShare = async () => {
    try {
      const result = await Share.share({
        message: "https://movieboxing.com/leagues/" + id,
      });
      if (result.action === Share.sharedAction) {
        if (result.activityType) {
          // shared with activity type of result.activityType
        } else {
          // shared
        }
      } else if (result.action === Share.dismissedAction) {
        // dismissed
      }
    } catch (error: any) {
      Alert.alert(error.message);
    }
  };

  const STARTING_SLOTS = leagueInfo?.Rules?.Starting || 5;
  const BENCH_SLOTS = leagueInfo?.Rules?.Bench || 3;
  const TOTAL_SLOTS = STARTING_SLOTS + BENCH_SLOTS;

  const sortedTeams = useMemo(() => {
    return [...teams].sort((a: any, b: any) => {
      const totalBoxOfficeA = (a.Picks || []).reduce(
        (sum: number, p: MoviePick) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum),
        0,
      );
      const totalBoxOfficeB = (b.Picks || []).reduce(
        (sum: number, p: MoviePick) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum),
        0,
      );

      switch (currentSort) {
        case "TEAM_ALPHA_ASC":
          return a.TeamName.localeCompare(b.TeamName);
        case "TEAM_ALPHA_DESC":
          return b.TeamName.localeCompare(a.TeamName);
        case "OWNER_ALPHA_ASC":
          return a.Owner.localeCompare(b.Owner);
        case "OWNER_ALPHA_DESC":
          return b.Owner.localeCompare(a.Owner);
        case "BOX_ASC":
          return totalBoxOfficeA - totalBoxOfficeB;
        case "BOX_DESC":
          return totalBoxOfficeB - totalBoxOfficeA;
        default:
          return 0;
      }
    });
  }, [teams, currentSort]);

  const jumpToMyTeam = () => {
    const myTeamIndex = sortedTeams.findIndex((t) => t.OwnerUserId === Number(session?.user?.userId));

    if (myTeamIndex !== -1) {
      parentFlatListRef.current?.scrollToIndex({
        index: myTeamIndex,
        animated: true,
      });
    }
  };

  useFocusEffect(
    useCallback(() => {
      const myTeam = sortedTeams.find((t) => t.OwnerUserId === Number(session?.user?.userId));
      setMyTeam(myTeam || null);
      if (myTeam) {
        updateTeamPickNotifications(myTeam);
      }
    }, [sortedTeams, session?.user?.userId])
  );

  if (loading) {
    return (
      <View className="flex-1 bg-slate-950 items-center justify-center">
        <ActivityIndicator color="#dc2626" size="large" />
      </View>
    );
  }

  // MB-021. Nothing to show and the league request failed. This used to be the
  // same branch as `loading`, so it span for ever instead of saying so.
  if (!leagueInfo) {
    return (
      <View className="flex-1 bg-slate-950 items-center justify-center px-8">
        <Text className="text-white font-black uppercase italic text-xl text-center">
          Couldn&apos;t load this league
        </Text>
        <Text className="text-neutral-500 text-xs text-center mt-3 font-bold">
          {loadError || "Something went wrong."}
        </Text>
        <TouchableOpacity
          onPress={() => fetchLeagueData()}
          className="bg-red-600 px-8 py-4 rounded-2xl mt-8"
        >
          <Text className="text-white font-black uppercase italic tracking-widest">Try Again</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleBack} className="mt-5">
          <Text className="text-neutral-500 font-bold text-xs uppercase tracking-widest">Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-slate-950">
      <Stack.Screen options={{ headerShown: false }} />

      {/*
        removeClippedSubviews is deliberately NOT set on this list. It used to
        be true. Three reasons to leave it off, in decreasing order of how sure
        I am of them:

        1. React Native documents it as an Android optimisation and warns it is
           bug-prone on iOS. This app is iOS-only.
        2. There is no benefit to weigh against that here. The list is one row
           per team, and dropping the flag does not disable virtualisation -
           FlatList still windows rows via windowSize/maxToRenderPerBatch. The
           flag only detaches already-rendered offscreen rows.
        3. UNPROVEN, but the reason this was looked at: these rows carry
           <InlineAd />. A native ad registers its headline, body, media and
           call-to-action views with the SDK by pointer, once on mount, and
           NativeAsset never un-registers them - it has no effect cleanup. So a
           detached row would leave the SDK holding asset views that are no
           longer inside the GADNativeAdView, which is the shape of the
           "assets outside the native ad view" complaint AdMob's native ad
           validator sometimes raised.

        Be clear about (3): it was NOT reproduced. With the flag on and three
        teams, the validator still reported "No implementation issues found",
        most likely because a list that short never clips anything. So this is
        a plausible mechanism removed on the strength of (1) and (2), not a
        diagnosis confirmed. If the complaint comes back, it is still open.

        Worth knowing either way: react-native-google-mobile-ads sets
        removeClippedSubviews={false} on NativeAdView itself, so the library
        does treat this as a real hazard - but that only guards the ad view's
        own children, not an ancestor list detaching the whole row.
      */}
      <FlatList
        ref={parentFlatListRef}
        data={activeTab === "teams" ? sortedTeams : []}
        keyExtractor={(item) => item.TeamId.toString()}
        showsVerticalScrollIndicator={true}
        contentContainerStyle={[{ paddingBottom: 100 }, columnBounds]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#dc2626" />}
        ListHeaderComponent={
          <View className="px-6 pt-8">
            <View className={`flex-row justify-between items-start ${leagueInfo.WinnerId ? "mb-0" : "mb-3"}`}>
              <View className="flex-1">
                <View className="flex-row justify-start items-end mb-2 gap-3">
                  <TouchableOpacity
                    onPress={handleBack}
                    className="w-10 h-10 bg-neutral-900 border border-neutral-800 rounded-full items-center justify-center">
                    <ArrowLeft size={20} color="white" />
                  </TouchableOpacity>
                  <View className="flex-row items-center gap-3">
                    <View
                      className={`px-2 py-1 rounded-md ${leagueInfo.isPrivate ? "bg-amber-600/20 border border-amber-600/50" : "bg-green-600/20 border border-green-600/50"} border`}>
                      <Text className="text-[10px] font-black text-white uppercase italic">
                        {leagueInfo.isPrivate ? "Private" : "Public"}
                      </Text>
                    </View>
                    <Text className="text-neutral-500 font-mono text-xs">{teams.length} Teams</Text>
                  </View>
                </View>
                <Text className="text-4xl mt-2 w-80 font-black text-white uppercase italic tracking-tighter">
                  {leagueInfo.LeagueName}
                </Text>
                {!leagueInfo.Joined && !leagueInfo.HasDrafted && (
                  <TouchableOpacity
                    onPress={() => setIsJoinModalOpen(true)}
                    className="w-[8rem] bg-red-600 px-3 py-1 rounded-full mt-3">
                    <Text className="text-white font-black w-full text-center">Join League</Text>
                  </TouchableOpacity>
                )}

              </View>

              <View className="flex-col gap-3">
                <TouchableOpacity onPress={onShare} className="bg-neutral-800 p-3 rounded-xl border border-neutral-700">
                  <ShareIcon size={20} color="white" />
                </TouchableOpacity>
                {leagueInfo.isAdmin && (
                  <TouchableOpacity
                    onPress={() => setIsSettingsModalOpen(true)}
                    className="bg-neutral-800 p-3 rounded-xl border border-neutral-700">
                    <Settings size={20} color="white" />
                  </TouchableOpacity>
                )}
              </View>
            </View>
            <LeagueRules
              startingSlots={STARTING_SLOTS}
              benchSlots={BENCH_SLOTS}
              adminName={leagueInfo.AdminName}
              startDate={new Date(leagueInfo.StartDate).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                timeZone: "UTC",
              })}
              endDate={new Date(leagueInfo.EndDate).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                timeZone: "UTC",
              })}
            />

            {leagueInfo.WinnerId && (
              <View className="flex-row items-center mb-4">
                <Text className="text-white text-lg font-black uppercase italic">Winner: </Text>
                <Text className="text-red-600 text-lg font-black uppercase italic">{leagueInfo.WinnerName}</Text>
              </View>
            )}



            <View className="flex-row sticky top-20vw bg-neutral-900 rounded-2xl p-1 mb-6">
              <TabBtn
                active={activeTab === "teams"}
                label="Teams"
                icon={<LayoutGrid size={16} color={activeTab === "teams" ? "white" : "#737373"} />}
                onPress={() => setActiveTab("teams")}
              />
              <TabBtn
                active={activeTab === "release"}
                label="Schedule"
                icon={<ListOrdered size={16} color={activeTab === "release" ? "white" : "#737373"} />}
                onPress={() => setActiveTab("release")}
              />
              <TabBtn
                active={activeTab === "leaderboard"}
                label="Stats"
                icon={<Medal size={16} color={activeTab === "leaderboard" ? "white" : "#737373"} />}
                onPress={() => setActiveTab("leaderboard")}
              />
              <TabBtn
                active={activeTab === "trades"}
                label="Trades"
                icon={<ArrowRightLeft size={16} color={activeTab === "trades" ? "white" : "#737373"} />}
                onPress={() => setActiveTab("trades")}
              />
            </View>

            {activeTab === "release" && (
              <ReleaseOrderView
                releaseSchedule={releaseSchedule}
                leagueInfo={leagueInfo}
                parentRef={parentFlatListRef}
              />
            )}
            {activeTab === "leaderboard" && <LeaderboardView leaderboard={leaderboard} />}
            {activeTab === "trades" && <TradesHistoryView history={tradeHistory} />}
            {activeTab === "teams" && leagueInfo.IsDrafting && (
              <TouchableOpacity
                onPress={() => router.push(`/leagues/${id}/draft`)}
                className="bg-red-600 rounded-2xl py-5 flex-row items-center justify-center shadow-lg border-b-4 border-red-800 mb-4">
                <Trophy size={20} stroke="white" className="mr-3 animate-pulse" />
                <Text className="text-white font-black uppercase italic text-lg ml-3 animate-pulse">
                  Enter Draft Arena
                </Text>
              </TouchableOpacity>
            )}
            {activeTab === "teams" &&
              !leagueInfo.HasDrafted &&
              !leagueInfo.IsDrafting &&
              leagueInfo.isAdmin &&
              teams.length > 1 && (
                <TouchableOpacity
                  onPress={() => router.push(`/leagues/${id}/draft/start`)}
                  className="bg-red-600 rounded-2xl py-5 flex-row items-center justify-center shadow-lg border-b-4 border-red-800 mb-4">
                  <Play size={20} stroke="white" className="mr-3 animate-pulse" />
                  <Text className="text-white font-black uppercase italic text-lg ml-3 animate-pulse">Begin Draft</Text>
                </TouchableOpacity>
              )}
            {activeTab === "teams" && teams.length === 1 && (
              <View className="bg-neutral-900/30 border border-neutral-800 rounded-3xl p-6 items-center justify-center mb-4">
                <Text className="text-neutral-500 text-center font-black italic uppecase tracking-widest text-lg">
                  UNABLE TO BEGIN DRAFT
                </Text>
                <Text className="text-neutral-500 text-center font-black italic uppercase tracking-widest text-xs text-wrap">
                  Waiting for more teams to join...
                </Text>
              </View>
            )}
            {activeTab === "teams" && !leagueInfo.HasDrafted && !leagueInfo.IsDrafting && teams.length > 1 && (
              <View className="bg-neutral-900/30 border border-neutral-800 rounded-3xl p-6 items-center justify-center my-4">
                <Text className="text-neutral-500 text-center font-black italic uppecase tracking-widest text-lg">
                  WAITING FOR ADMIN
                </Text>
                <Text className="text-neutral-500 text-center font-black italic uppercase tracking-widest text-xs text-wrap">
                  Draft will begin once the admin is ready...
                </Text>
              </View>
            )}
            {activeTab === "teams" && teams.length > 1 && leagueInfo.HasDrafted && (
              <View className="flex-row gap-3 mb-5 z-30">
                <View className="flex-[1] items-stretch">
                  <TouchableOpacity
                    onPress={jumpToMyTeam}
                    activeOpacity={0.8}
                    className="bg-neutral-900 border border-neutral-800 rounded-xl p-4 flex-row items-center justify-center gap-4 h-[52px] wrap">
                    <Text className="text-neutral-500 text-center font-black italic uppercase tracking-widest text-xs">
                      My Team
                    </Text>
                  </TouchableOpacity>
                </View>
                <View className="flex-[2] z-30">
                  <TouchableOpacity
                    onPress={() => setShowSortDropdown(!showSortDropdown)}
                    activeOpacity={0.8}
                    className="bg-neutral-900 border border-neutral-800 rounded-xl px-3 flex-row items-center justify-between gap-2 h-[52px]">
                    <Text
                      className="text-white font-bold text-xs uppercase italic text-center flex-1 shrink"
                      numberOfLines={2}
                      adjustsFontSizeToFit={true}
                      minimumFontScale={0.8}>
                      {getSortLabel(currentSort)}
                    </Text>
                    <ChevronDown size={16} color="#525252" />
                  </TouchableOpacity>
                </View>

                <Modal
                  visible={showSortDropdown}
                  transparent={true}
                  animationType="fade"
                  onRequestClose={() => setShowSortDropdown(false)}
                  className="flex-0"
                >

                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 24 }}
                    activeOpacity={1}
                    onPress={() => setShowSortDropdown(false)}>
                    <View className="bg-neutral-900 border border-neutral-800 rounded-2xl overflow-hidden">
                      <Text className='text-2xl font-black text-white uppercase italic leading-none pt-5 p-3'>Sort teams by:</Text>
                      {(["TEAM_ALPHA_ASC", "TEAM_ALPHA_DESC", "OWNER_ALPHA_ASC", "OWNER_ALPHA_DESC", "BOX_DESC", "BOX_ASC"] as SortOption[]).map((opt) => (
                        <TouchableOpacity
                          key={opt}
                          onPress={() => {
                            setCurrentSort(opt);
                            setShowSortDropdown(false);
                          }}
                          className={`p-4 border-b border-neutral-800 ${currentSort === opt ? "bg-neutral-800" : ""}`}>
                          <Text className={`text-sm font-black uppercase italic ${currentSort === opt ? "text-red-600" : "text-white"}`}>
                            {getSortLabel(opt)}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </TouchableOpacity>
                </Modal>

              </View>
            )}
          </View>
        }
        renderItem={({ item: team, index }) => {
          const isUser = team.OwnerUserId === Number(session?.user?.userId);
          const isBenchOpen = openBench.has(team.TeamId);
          const totalBoxOffice = (team.Picks || []).reduce(
            (sum: number, p: MoviePick) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum),
            0,
          );
          const displaySlots = isBenchOpen ? TOTAL_SLOTS : STARTING_SLOTS;

          // Total items in list
          // MB-030: this used to read `array` off the render info, which
          // FlatList does not provide — it was always undefined, so this
          // always was teams.length.
          const totalTeams = teams.length;

          // Show ad after item 1 if single team, or after every 2nd team (index 1, 3, 5...)
          const shouldShowAd = totalTeams === 1 || (index + 1) % 2 === 0;

          // Item has an ad directly above it if index > 0 and index is even (index 2, 4, 6...)
          const isAdDirectlyAbove = index > 0 && index % 2 === 0;

          return (
            <View className="px-6">
              <View
                className={`bg-neutral-900/30 border rounded-[2.5rem] p-6 mb-8 ${isAdDirectlyAbove ? "mt-8" : "mt-0"
                  } ${isUser ? "border-red-600/50 bg-red-950/5" : "border-neutral-800"}`}
              >
                <View className="flex-row justify-between items-start mb-6 gap-2">
                  <View className="flex-1 ">
                    <View className="flex-col gap-1 justify-center items-start">
                      {isUser && (
                        <View className="bg-red-600 rounded-full px-2 py-0.5">
                          <Text className="text-[8px] text-white font-bold uppercase">You</Text>
                        </View>
                      )}
                      <Text className="text-2xl font-black text-red-600 uppercase italic leading-none">
                        {team.TeamName}
                      </Text>
                    </View>
                    <TouchableOpacity
                      className="text-neutral-500 font-mono text-[10px] mt-1 uppercase tracking-widest"
                      onPress={() => router.navigate(`/profile/${team.OwnerUserId}`)}
                    >
                      <Text className="text-white font-bold text-[10px] mt-1 uppercase italic tracking-widest">
                        Manager: {team.Owner}
                      </Text>
                    </TouchableOpacity>

                    {isUser && (
                      <View className="flex-row gap-2 mt-4">
                        <TouchableOpacity
                          onPress={() => setIsFrontOfficeOpen(true)}
                          disabled={!leagueInfo.HasDrafted}
                          className={`px-4 py-2 rounded-xl flex-row items-center ${leagueInfo.HasDrafted ? "bg-red-600" : "bg-neutral-800 opacity-50"
                            }`}
                        >
                          <Pencil size={14} color={leagueInfo.HasDrafted ? "white" : "#737373"} />
                          <Text
                            className={`text-[10px] font-black uppercase italic ml-2 ${leagueInfo.HasDrafted ? "text-white" : "text-neutral-500"
                              }`}
                          >
                            Front Office
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {!isUser && leagueInfo.Joined && (
                      <View className="flex-row gap-2 mt-4">
                        <TouchableOpacity
                          onPress={() => {
                            setOtherTeam(team);
                            setIsTradeModalOpen(true);
                          }}
                          disabled={!leagueInfo.HasDrafted}
                          className={`px-4 py-2 rounded-xl flex-row items-center ${leagueInfo.HasDrafted ? "bg-red-600" : "bg-neutral-800 opacity-50"
                            }`}
                        >
                          <ArrowRightLeft size={14} color={leagueInfo.HasDrafted ? "white" : "#737373"} />
                          <Text
                            className={`text-[10px] font-black uppercase italic ml-2 ${leagueInfo.HasDrafted ? "text-white" : "text-neutral-500"
                              }`}
                          >
                            Propose Trade
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                  <View className="items-end">
                    <Text className="text-xl font-mono font-black text-white">
                      {formatCurrency(totalBoxOffice)}
                    </Text>
                    <Text className="text-[8px] text-neutral-600 uppercase font-bold tracking-widest">
                      Team Total
                    </Text>
                  </View>
                </View>

                <View className="mx-[-24px]">
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    ref={(el) => {
                      scrollRefs.current[team.TeamId] = el;
                    }}
                    onScroll={(event) => {
                      scrollOffsets.current[team.TeamId] = event.nativeEvent.contentOffset.x;
                    }}
                    scrollEventThrottle={16}
                  >
                    <View className="flex-row px-4">
                      {Array.from({ length: displaySlots }).map((_, idx) => {
                        const slot = idx + 1;
                        const pick = team.Picks?.find((p: MoviePick) => p.OrderDrafted === slot);
                        return (
                          <Animated.View
                            key={`${team.TeamId}-slot-${slot}`}
                            layout={LinearTransition.damping(15)}
                            entering={FadeInLeft.damping(15).delay(idx * 50)}
                            exiting={FadeOutRight.duration(200)}
                            style={{ marginRight: 12 }}
                          >
                            <MovieCard
                              movieId={pick?.MovieId || 0}
                              title={pick?.Title || "Open Slot"}
                              posterUrl={pick?.PosterUrl}
                              boxOffice={pick?.BoxOffice}
                              isBench={slot > STARTING_SLOTS}
                              releaseDate={pick?.ReleaseDate || null}
                            />
                          </Animated.View>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>

                <TouchableOpacity
                  onPress={() => toggleBench(team.TeamId)}
                  activeOpacity={0.7}
                  className="mt-6 py-4 bg-neutral-800/50 border border-neutral-700/50 rounded-2xl items-center"
                >
                  <Text className="text-neutral-400 text-[10px] font-black uppercase tracking-widest">
                    {isBenchOpen ? "← Hide Benched Movies" : "→ View Full Roster"}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Conditionally Render Ad */}
              {shouldShowAd && <InlineAd key={`ad-${team.TeamId}-${index}`} />}
              
            </View>
          );
        }}
      />

      {userTeam && (
        <FrontOfficeModal
          visible={isFrontOfficeOpen}
          onClose={() => setIsFrontOfficeOpen(false)}
          onUpdatedClose={() => {
            setIsFrontOfficeOpen(false);
            fetchLeagueData(true);
          }}
          team={userTeam}
          startingSlots={STARTING_SLOTS}
          totalSlots={TOTAL_SLOTS}
          onSwap={handleSwapAction}
          searchMovies={handleSearchMovies}
          // MB-010: the API only allows leaving before the draft starts. A
          // finished league has HasDrafted set, so these two flags cover it.
          canLeaveLeague={!leagueInfo.HasDrafted && !leagueInfo.IsDrafting}
        />
      )}

      {userTeam && otherTeam && (
        <TradeModal
          visible={isTradeModalOpen}
          onClose={() => setIsTradeModalOpen(false)}
          myTeam={userTeam}
          otherTeam={otherTeam}
          startingSlots={STARTING_SLOTS}
          totalSlots={TOTAL_SLOTS}
          handleTradeProposal={handleTradeProposal}
        />
      )}

      <JoinLeagueModal
        visible={isJoinModalOpen}
        leagueInfo={leagueInfo}
        onClose={() => setIsJoinModalOpen(false)}
        onUpdateSuccess={fetchLeagueData}
      />

      {leagueInfo.isAdmin && (
        <LeagueSettingsModal
          visible={leagueInfo.isAdmin && isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          leagueId={leagueInfo.LeagueId}
          onUpdateSuccess={fetchLeagueData}
        />
      )}

      {/* Winner Popup */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={showWinnerPopup}
        onRequestClose={() => setShowWinnerPopup(false)}>
        <View className="flex-1 justify-center items-center bg-black/80 px-6">
          <View className="bg-neutral-900 border-2 border-red-600 rounded-[2.5rem] p-8 w-full items-center shadow-2xl">
            {/* Trophy Icon or Graphic */}
            <View className="bg-red-600/20 p-4 rounded-full mb-4">
              <Text className="text-4xl">🏆</Text>
            </View>

            <Text className="text-neutral-500 text-[10px] font-black uppercase tracking-[0.2em] mb-1">
              League Champion
            </Text>

            <Text className="text-white text-4xl font-black italic uppercase tracking-tighter text-center mb-1">
              {leagueInfo?.WinnerName}
            </Text>

            <Text className="text-neutral-500 text-xl uppercase tracking-widest mb-6 text-center italic">
              {formatCommaCurrency(
                [...teams]
                  .sort((a, b) => {
                    const scoreA = (a.Picks || []).reduce(
                      (sum, p) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum),
                      0,
                    );
                    const scoreB = (b.Picks || []).reduce(
                      (sum, p) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum),
                      0,
                    );
                    return scoreB - scoreA;
                  })[0]
                  ?.Picks?.reduce((sum, p) => (p.OrderDrafted <= STARTING_SLOTS ? sum + (p.BoxOffice || 0) : sum), 0) ||
                0,
              )}
            </Text>

            <View className="h-[1px] w-full bg-neutral-800 mb-6" />

            <TouchableOpacity
              onPress={() => setShowWinnerPopup(false)}
              className="bg-red-600 py-4 px-10 rounded-2xl shadow-lg shadow-red-900/40 mb-6">
              <Text className="text-white font-black uppercase italic tracking-tight">View League Details</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                router.push(`/profile/${leagueInfo?.WinnerId}`);
                setShowWinnerPopup(false);
              }}
              className="text-neutral-600 text-[10px] font-bold">
              <Text className="text-neutral-600 text-[10px] font-bold italic border-b border-neutral-600">
                Visit {leagueInfo?.WinnerName}&apos;s Profile
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// --- Helpers ---

// const RuleItem = ({ icon, label, value }: any) => (
//   <View className="w-1/2 flex-row items-center p-2">
//     {icon}
//     <View className="ml-2">
//       <Text className="text-[8px] uppercase font-bold text-neutral-500">{label}</Text>
//       <Text className="text-white font-black italic text-xs uppercase">{value}</Text>
//     </View>
//   </View>
// );

const TabBtn = ({ active, label, icon, onPress }: any) => (
  <TouchableOpacity
    onPress={onPress}
    className={`flex-1 flex-row items-center justify-center py-3 rounded-xl ${active ? "bg-red-600" : ""}`}>
    {icon}
    <Text className={`ml-1 text-[9px] font-black uppercase italic ${active ? "text-white" : "text-neutral-500"}`}>
      {label}
    </Text>
  </TouchableOpacity>
);

const ReleaseOrderView = ({
  releaseSchedule,
  leagueInfo,
  parentRef,
}: {
  releaseSchedule: any[];
  leagueInfo: LeagueData;
  parentRef: any;
}) => {
  const movies = releaseSchedule;
  const itemLayouts = useRef<{ [key: string]: number }>({});
  const containerY = useRef(0);

  const jumpToToday = () => {
    const today = new Date();
    const upcomingMovie = movies.find((m) => new Date(m.ReleaseDate) >= today);
    const targetMovie = upcomingMovie || movies[movies.length - 1];
    if (targetMovie) {
      const y = containerY.current + (itemLayouts.current[targetMovie.MovieId] || 0);
      parentRef.current?.scrollToOffset({ offset: y - 300, animated: true });
    }
  };

  return (
    <View onLayout={(e) => (containerY.current = e.nativeEvent.layout.y)}>
      <TouchableOpacity
        onPress={jumpToToday}
        activeOpacity={0.9}
        className="bg-red-600 px-5 py-3 rounded-full flex-row items-center self-center mb-6">
        <Calendar size={14} color="white" />
        <Text className="text-white font-black uppercase italic text-[11px] ml-2">Jump to Today</Text>
        <ChevronDown size={14} color="white" className="ml-1" />
      </TouchableOpacity>
      {movies.map((movie) => {
        const isReleased = new Date(movie.ReleaseDate) <= new Date();
        const delayed = new Date(movie.ReleaseDate) > new Date(leagueInfo.EndDate);
        return (
          <View
            key={movie.MovieId}
            onLayout={(e) => (itemLayouts.current[movie.MovieId] = e.nativeEvent.layout.y)}
            className={`flex-row items-center bg-neutral-900/40 border rounded-[2rem] p-4 mb-4 ${isReleased ? "border-green-800 opacity-30" : delayed ? "opacity-30" : "border-red-600/30"}`}>
            <View className="w-14 h-20 bg-black rounded-xl overflow-hidden">
              <Image source={{ uri: `https://image.tmdb.org/t/p/w200${movie.PosterUrl}` }} className="w-full h-full" />
            </View>
            <View className="flex-1 mx-4">
              <Text className="text-white font-black uppercase italic text-sm" numberOfLines={1}>
                {movie.Title}
              </Text>
              <Text className="text-neutral-500 text-[12px] uppercase">
                {movie.OwnedBy?.Owner} • {movie.OwnedBy?.TeamName}
              </Text>
              <Text className="text-neutral-500 text-[12px] mt-2 italic">
                {new Date(movie.ReleaseDate).toLocaleDateString()}
              </Text>
            </View>
            <View className="items-end pr-2">
              <Text className="font-mono font-black text-white">{formatCurrency(movie.BoxOffice || 0)}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
};

const LeaderboardView = ({ leaderboard }: { leaderboard: any[] }) => {
  return (
    <View>
      {leaderboard.map((player, index) => {
        const isFirst = index === 0;
        return (
          <View
            key={player.TeamId}
            className={`rounded-[2rem] py-6 pr-6 pl-4 mb-4 border-2 ${isFirst ? "bg-red-600 border-red-500" : "bg-neutral-900/40 border-neutral-800"}`}>
            <TouchableOpacity
              onPress={() => router.push(`/profile/${player.OwnerUserId}`)}
              className="flex-row justify-between items-center gap-4">
              <Text className="text-xl font-black text-white opacity-40 uppercase italic" numberOfLines={2}>
                #{index + 1}
              </Text>
              <View className="flex-1">
                <Text
                  className={`text-[10px] uppercase font-bold tracking-tight ${isFirst ? "text-white/70" : "text-neutral-500"}`}
                  numberOfLines={1}>
                  {player.OwnerName || "N/A"}
                </Text>
                <Text className="text-xl font-black text-white uppercase italic" numberOfLines={2}>
                  {player.TeamName}
                </Text>
                <Text
                  className={`text-[10px] uppercase font-bold tracking-tight ${isFirst ? "text-white/70" : "text-neutral-500"}`}
                  numberOfLines={1}>
                  MVP: {player.TopMovie || "N/A"}
                </Text>
              </View>
              <View className="shrink-0 items-end">
                <Text className="text-2xl font-mono font-black text-white">{formatCurrency(player.TotalRevenue)}</Text>
                <Text
                  className={`text-[10px] font-bold uppercase tracking-tighter ${isFirst ? "text-white/50" : "text-neutral-600"}`}>
                  Active Movies: {player.ReleasedCount}
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
};

const TradesHistoryView = ({ history }: { history: any[] }) => {
  if (history.length === 0) {
    return (
      <View className="py-20 items-center">
        <ArrowRightLeft size={48} color="#262626" />
        <Text className="text-neutral-500 font-black italic uppercase mt-4">No trades yet in this arena</Text>
      </View>
    );
  }

  return (
    <View>
      {history.map((trade) => {
        const getStatusDetails = (status: string) => {
          switch (status) {
            case "Accepted":
              return { label: "Deal Closed", color: "text-green-500", bg: "bg-green-600/20 border-green-600/50" };
            case "Declined":
              return { label: "Trade Refused", color: "text-red-500", bg: "bg-red-600/20 border-red-600/50" };
            case "Rescinded":
              return { label: "Offer Rescinded", color: "text-amber-500", bg: "bg-amber-600/20 border-amber-600/50" };
            default:
              return { label: "Unknown", color: "text-neutral-500", bg: "bg-neutral-800" };
          }
        };

        const status = getStatusDetails(trade.Status);
        return (
          <View
            key={trade.ProposalId + "tradehistory" + status}
            className="bg-neutral-900/40 border border-neutral-800 rounded-[2rem] p-6 mb-4">
            {/* Status Badge */}
            <View className="flex-row justify-between items-center mb-4">
              <View className={`px-3 py-1 rounded-full border ${status.bg}`}>
                <Text className={`text-[10px] font-black uppercase italic ${status.color}`}>{status.label}</Text>
              </View>
              <Text className="text-neutral-600 font-mono text-[10px]">
                {new Date(trade.ProcessedAt).toLocaleDateString()}
              </Text>
            </View>

            {/* Trade Content */}
            <View className="flex-row items-center justify-between">
              <View className="flex-1">
                <Text className="text-neutral-500 text-[8px] font-black uppercase tracking-widest mb-1">
                  {trade.ProposingTeamName}
                </Text>
                <Text className="text-white font-black italic uppercase text-sm" numberOfLines={1}>
                  {trade.OfferedMovieTitle}
                </Text>
                {trade.Incentive > 0 && (
                  <Text className="text-green-500 font-mono text-[10px] mt-1">
                    +${trade.Incentive.toLocaleString()}
                  </Text>
                )}
              </View>

              <View className="mx-4">
                <ArrowRightLeft size={16} color="#dc2626" />
              </View>

              <View className="flex-1 items-end">
                <Text className="text-neutral-500 text-[8px] font-black uppercase tracking-widest mb-1">
                  {trade.TargetTeamName}
                </Text>
                <Text className="text-white font-black italic uppercase text-sm" numberOfLines={1}>
                  {trade.RequestedMovieTitle}
                </Text>
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
};

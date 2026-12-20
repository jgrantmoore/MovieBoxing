export interface MoviePick {
    MovieId: number;
    Title: string;
    PosterUrl: string | null;
    OrderDrafted: number;
    InternationalReleaseDate: string;
    ReleaseDate: string;
    BoxOffice?: number; // Optional because not all movies have grossed yet
    IsStarting?: boolean;
}

export interface Team {
    TeamId: number;
    TeamName: string;
    LeagueId: number;
    LeagueName: string;
    StartingNumber: number;
    BenchNumber: number;
    Picks: MoviePick[];
    IsActive: boolean;
    StartDate: string;
    EndDate: string;

    /**
     * Standings, from /teams/my-teams (UI-001). Scored by MB-011's rule on the
     * server - starters only, frozen figures once a league has ended - so the
     * total shown here, the leaderboard and the crowned winner cannot
     * disagree. The client used to sum these picks itself and got it wrong.
     *
     * Optional because an older API will not send them; the page then shows
     * the total as zero and no standing, rather than inventing either.
     */
    /** Position in the league, 1-based. Tied teams share a position. */
    Rank?: number | null;
    /** How many teams share this position, including this one. */
    TiedCount?: number | null;
    /** Teams in the league. */
    TeamCount?: number | null;
    /** This team's score. */
    TotalRevenue?: number | null;
    /** The leading team's score, for the gap. */
    LeaderRevenue?: number | null;
}

export interface TopPerformer {
    Title: string;
    BoxOffice: number;
    InternationalReleaseDate: string;
    PosterUrl: string | null;
    MovieId: number;
    OrderDrafted: number;
    TeamName: string;
    LeagueName: string;
}

export interface LeagueTeam {
    TeamId: number;
    TeamName: string;
    OwnerUserId: number;
    Owner: string;
    DraftOrder: number;
    Picks: MoviePick[];
}

export interface LeagueData {
    LeagueId: number;
    LeagueName: string;
    StartDate: string;
    EndDate: string;
    HasDrafted: boolean;
    IsDrafting: boolean;
    isPrivate: boolean;
    AdminName: string;
    Rules: LeagueRules;
    Teams: LeagueTeam[];
    Joined: boolean;
    isAdmin: boolean;
    WinnerId: number,
    WinnerName: string
}

export interface LeagueRules {
    Starting: number;
    Bench: number;
    FreeAgents: boolean;
}